"""Provider-wrapper for the Gemini API using the google-genai Interactions SDK."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from typing import Any, TypeVar

from dotenv import load_dotenv
from google import genai
from google.genai import types
from pydantic import BaseModel

from middleware.output_validator import validate_or_repair_json
from middleware.tracer import record_trace

load_dotenv()

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
T = TypeVar("T", bound=BaseModel)


@dataclass
class LLMResponse:
    """Structured result returned from an LLM provider call."""

    interaction_id: str | None
    model: str
    status: str | None
    output_text: str
    latency_ms: int
    usage: dict[str, Any] | None


def _extract_usage(interaction: Any) -> dict[str, Any] | None:
    usage_obj = getattr(interaction, "usage", None)
    if usage_obj is None:
        return None
    if hasattr(usage_obj, "model_dump"):
        return usage_obj.model_dump(exclude_none=True)
    if isinstance(usage_obj, dict):
        return usage_obj
    return None


class GeminiProvider:
    """Thin wrapper around the Google GenAI Interactions API (sync & async)."""

    def __init__(self, api_key: str | None = None, default_model: str = DEFAULT_MODEL) -> None:
        self.api_key = api_key or os.getenv("GEMINI_API_KEY", "")
        self.default_model = default_model
        self._client: genai.Client | None = None

    @property
    def is_configured(self) -> bool:
        """Return True when a non-empty API key is available."""
        return bool(self.api_key.strip())

    def _get_client(self) -> genai.Client:
        if not self.is_configured:
            raise RuntimeError("GEMINI_API_KEY is not set in backend/.env")
        if self._client is None:
            self._client = genai.Client(
                api_key=self.api_key,
                http_options=types.HttpOptions(
                    timeout=35000,
                    retry_options=types.HttpRetryOptions(attempts=2),
                ),
            )
        return self._client

    def generate(
        self,
        prompt: str,
        *,
        model: str | None = None,
        system_instruction: str | None = None,
        previous_interaction_id: str | None = None,
    ) -> LLMResponse:
        """Synchronously send a text prompt to Gemini Interactions API."""
        client = self._get_client()
        chosen_model = (model or self.default_model).strip() or self.default_model

        kwargs: dict[str, Any] = {
            "model": chosen_model,
            "input": prompt,
        }
        if system_instruction:
            kwargs["system_instruction"] = system_instruction
        if previous_interaction_id:
            kwargs["previous_interaction_id"] = previous_interaction_id

        started = time.perf_counter()
        interaction = client.interactions.create(**kwargs)
        latency_ms = int((time.perf_counter() - started) * 1000)

        return LLMResponse(
            interaction_id=getattr(interaction, "id", None),
            model=chosen_model,
            status=getattr(interaction, "status", None),
            output_text=interaction.output_text or "",
            latency_ms=latency_ms,
            usage=_extract_usage(interaction),
        )

    async def generate_structured(
        self,
        prompt: str,
        schema_cls: type[T],
        *,
        actor: str,
        stage: str = "agent_execution",
        model: str | None = None,
        system_instruction: str | None = None,
    ) -> tuple[T, LLMResponse]:
        """Asynchronously call Gemini with JSON schema output and validation middleware."""
        client = self._get_client()
        chosen_model = (model or self.default_model).strip() or self.default_model
        json_schema = schema_cls.model_json_schema()

        kwargs: dict[str, Any] = {
            "model": chosen_model,
            "input": prompt,
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": json_schema,
            },
        }
        if system_instruction:
            kwargs["system_instruction"] = system_instruction

        started = time.perf_counter()
        interaction = await client.aio.interactions.create(**kwargs)
        latency_ms = int((time.perf_counter() - started) * 1000)
        usage = _extract_usage(interaction)
        raw_text = interaction.output_text or ""

        async def _repair(validation_err: str) -> str:
            repair_prompt = (
                f"Fix the following JSON so it strictly matches the required schema.\n"
                f"Validation error: {validation_err}\n\n"
                f"Invalid JSON:\n{raw_text}"
            )
            repaired = await client.aio.interactions.create(
                model=chosen_model,
                input=repair_prompt,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": json_schema,
                },
            )
            return repaired.output_text or ""

        parsed = await validate_or_repair_json(
            raw_text,
            schema_cls,
            actor=actor,
            repair_fn=_repair,
        )

        record_trace(
            stage=stage,
            actor=actor,
            status="ok",
            latency_ms=latency_ms,
            details={
                "model": chosen_model,
                "interaction_id": getattr(interaction, "id", None),
                "usage": usage,
                "schema": schema_cls.__name__,
            },
        )

        return parsed, LLMResponse(
            interaction_id=getattr(interaction, "id", None),
            model=chosen_model,
            status=getattr(interaction, "status", None),
            output_text=raw_text,
            latency_ms=latency_ms,
            usage=usage,
        )
