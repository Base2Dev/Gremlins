"""Provider-wrapper for Gemini API with automatic Groq -> OpenRouter fallback chain."""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from typing import Any, TypeVar

import httpx
from dotenv import load_dotenv
from google import genai
from google.genai import types
from pydantic import BaseModel

from middleware.output_validator import validate_or_repair_json
from middleware.tracer import record_trace

load_dotenv()

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
DEFAULT_GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
DEFAULT_OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL", "openrouter/free")

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"
OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"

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
    provider: str = "gemini"
    fallback_used: bool = False


def _extract_usage(interaction: Any) -> dict[str, Any] | None:
    usage_obj = getattr(interaction, "usage", None)
    if usage_obj is None:
        return None
    if hasattr(usage_obj, "model_dump"):
        return usage_obj.model_dump(exclude_none=True)
    if isinstance(usage_obj, dict):
        return usage_obj
    return None


def _normalize_chat_usage(usage: dict[str, Any] | None) -> dict[str, Any] | None:
    if not usage:
        return None
    return {
        "total_input_tokens": usage.get("prompt_tokens"),
        "total_output_tokens": usage.get("completion_tokens"),
        "total_tokens": usage.get("total_tokens"),
    }


class GeminiProvider:
    """Provider wrapper prioritizing Gemini with ordered fallback to Groq and OpenRouter."""

    def __init__(
        self,
        api_key: str | None = None,
        default_model: str = DEFAULT_MODEL,
        groq_api_key: str | None = None,
        groq_model: str = DEFAULT_GROQ_MODEL,
        openrouter_api_key: str | None = None,
        openrouter_model: str = DEFAULT_OPENROUTER_MODEL,
    ) -> None:
        self.api_key = api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")
        self.default_model = default_model
        self.groq_api_key = (
            groq_api_key if groq_api_key is not None else os.getenv("GROQ_API_KEY", "")
        )
        self.groq_model = groq_model
        self.openrouter_api_key = (
            openrouter_api_key
            if openrouter_api_key is not None
            else os.getenv("OPENROUTER_API_KEY", "")
        )
        self.openrouter_model = openrouter_model
        self._client: genai.Client | None = None

    @property
    def is_configured(self) -> bool:
        """Return True when Gemini API key is available."""
        return bool(self.api_key.strip())

    def configured_fallbacks(self) -> list[dict[str, str]]:
        """Return ordered list of configured OpenAI-compatible fallback providers."""
        chain: list[dict[str, str]] = []
        if self.groq_api_key.strip():
            chain.append(
                {
                    "name": "groq",
                    "url": GROQ_CHAT_URL,
                    "api_key": self.groq_api_key.strip(),
                    "model": (os.getenv("GROQ_MODEL") or self.groq_model).strip(),
                }
            )
        if self.openrouter_api_key.strip():
            chain.append(
                {
                    "name": "openrouter",
                    "url": OPENROUTER_CHAT_URL,
                    "api_key": self.openrouter_api_key.strip(),
                    "model": (os.getenv("OPENROUTER_MODEL") or self.openrouter_model).strip(),
                }
            )
        return chain

    @property
    def is_fallback_configured(self) -> bool:
        """Return True when at least one fallback provider is configured."""
        return len(self.configured_fallbacks()) > 0

    def _get_client(self) -> genai.Client:
        if not self.is_configured:
            raise RuntimeError("GEMINI_API_KEY is not set in backend/.env")
        if self._client is None:
            # attempts=1 so 429/503 errors fail fast and immediately trigger fallback providers.
            self._client = genai.Client(
                api_key=self.api_key,
                http_options=types.HttpOptions(
                    timeout=25000,
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
        return self._client

    def _build_chat_messages(
        self,
        prompt: str,
        *,
        system_instruction: str | None = None,
        schema: dict[str, Any] | None = None,
    ) -> list[dict[str, str]]:
        sys_parts: list[str] = []
        if system_instruction:
            sys_parts.append(system_instruction)
        if schema is not None:
            sys_parts.append(
                "Respond with ONLY valid JSON (no markdown fences, no commentary) "
                f"matching this JSON Schema:\n{json.dumps(schema)}"
            )
        messages: list[dict[str, str]] = []
        if sys_parts:
            messages.append({"role": "system", "content": "\n\n".join(sys_parts)})
        messages.append({"role": "user", "content": prompt})
        return messages

    def _chat_headers(self, provider_name: str, api_key: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if provider_name == "openrouter":
            headers["X-Title"] = "Gremlin Multi-Agent Planner"
        return headers

    def _call_openai_compat_sync(
        self,
        fb: dict[str, str],
        prompt: str,
        *,
        system_instruction: str | None = None,
    ) -> LLMResponse:
        messages = self._build_chat_messages(prompt, system_instruction=system_instruction)
        started = time.perf_counter()
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(
                fb["url"],
                headers=self._chat_headers(fb["name"], fb["api_key"]),
                json={"model": fb["model"], "messages": messages},
            )
            resp.raise_for_status()
            data = resp.json()
        latency_ms = int((time.perf_counter() - started) * 1000)

        content = data["choices"][0]["message"]["content"] or ""
        return LLMResponse(
            interaction_id=data.get("id"),
            model=data.get("model", fb["model"]),
            status="completed",
            output_text=content,
            latency_ms=latency_ms,
            usage=_normalize_chat_usage(data.get("usage")),
            provider=fb["name"],
            fallback_used=True,
        )

    async def _call_openai_compat_async(
        self,
        fb: dict[str, str],
        prompt: str,
        *,
        system_instruction: str | None = None,
        schema: dict[str, Any] | None = None,
    ) -> LLMResponse:
        messages = self._build_chat_messages(
            prompt,
            system_instruction=system_instruction,
            schema=schema,
        )
        body: dict[str, Any] = {
            "model": fb["model"],
            "messages": messages,
        }
        if schema is not None and fb["name"] == "groq":
            body["response_format"] = {"type": "json_object"}

        started = time.perf_counter()
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                fb["url"],
                headers=self._chat_headers(fb["name"], fb["api_key"]),
                json=body,
            )
            if resp.status_code == 400 and "response_format" in body:
                body.pop("response_format", None)
                resp = await client.post(
                    fb["url"],
                    headers=self._chat_headers(fb["name"], fb["api_key"]),
                    json=body,
                )
            resp.raise_for_status()
            data = resp.json()
        latency_ms = int((time.perf_counter() - started) * 1000)

        content = data["choices"][0]["message"]["content"] or ""
        return LLMResponse(
            interaction_id=data.get("id"),
            model=data.get("model", fb["model"]),
            status="completed",
            output_text=content,
            latency_ms=latency_ms,
            usage=_normalize_chat_usage(data.get("usage")),
            provider=fb["name"],
            fallback_used=True,
        )

    def generate(
        self,
        prompt: str,
        *,
        model: str | None = None,
        system_instruction: str | None = None,
        previous_interaction_id: str | None = None,
    ) -> LLMResponse:
        """Synchronously send a prompt to Gemini, falling back through Groq -> OpenRouter."""
        chosen_model = (model or self.default_model).strip() or self.default_model

        try:
            client = self._get_client()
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
                provider="gemini",
                fallback_used=False,
            )
        except Exception as last_exc:
            fallbacks = self.configured_fallbacks()
            if not fallbacks:
                raise

            prev_reason = str(last_exc)[:250]
            for fb in fallbacks:
                record_trace(
                    stage="llm_fallback",
                    actor=f"Fallback -> {fb['name']}",
                    status="fallback",
                    details={
                        "fallback_provider": fb["name"],
                        "fallback_model": fb["model"],
                        "reason": prev_reason,
                    },
                )
                try:
                    return self._call_openai_compat_sync(
                        fb, prompt, system_instruction=system_instruction
                    )
                except Exception as fb_exc:
                    prev_reason = f"{fb['name']} failed: {str(fb_exc)[:200]}"
                    last_exc = fb_exc

            raise last_exc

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
        """Asynchronously call Gemini with JSON schema, falling back through Groq -> OpenRouter."""
        chosen_model = (model or self.default_model).strip() or self.default_model
        json_schema = schema_cls.model_json_schema()

        try:
            client = self._get_client()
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
                    "provider": "gemini",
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
                provider="gemini",
                fallback_used=False,
            )
        except Exception as last_exc:
            fallbacks = self.configured_fallbacks()
            if not fallbacks:
                raise

            prev_reason = str(last_exc)[:250]
            for fb in fallbacks:
                record_trace(
                    stage="llm_fallback",
                    actor=actor,
                    status="fallback",
                    details={
                        "fallback_provider": fb["name"],
                        "fallback_model": fb["model"],
                        "reason": prev_reason,
                    },
                )
                try:
                    fb_resp = await self._call_openai_compat_async(
                        fb,
                        prompt,
                        system_instruction=system_instruction,
                        schema=json_schema,
                    )

                    async def _repair_fb(validation_err: str, _fb=fb, _raw=fb_resp.output_text) -> str:
                        repair_prompt = (
                            f"Fix the following JSON so it strictly matches the JSON schema.\n"
                            f"Validation error: {validation_err}\n\n"
                            f"Invalid JSON:\n{_raw}"
                        )
                        repaired = await self._call_openai_compat_async(
                            _fb,
                            repair_prompt,
                            system_instruction="Return ONLY valid JSON.",
                            schema=json_schema,
                        )
                        return repaired.output_text

                    parsed = await validate_or_repair_json(
                        fb_resp.output_text,
                        schema_cls,
                        actor=f"{actor} ({fb['name']} Fallback)",
                        repair_fn=_repair_fb,
                    )

                    record_trace(
                        stage=stage,
                        actor=actor,
                        status="fallback",
                        latency_ms=fb_resp.latency_ms,
                        details={
                            "provider": fb["name"],
                            "model": fb_resp.model,
                            "interaction_id": fb_resp.interaction_id,
                            "usage": fb_resp.usage,
                            "schema": schema_cls.__name__,
                        },
                    )
                    return parsed, fb_resp
                except Exception as fb_exc:
                    prev_reason = f"{fb['name']} failed: {str(fb_exc)[:200]}"
                    last_exc = fb_exc

            raise last_exc
