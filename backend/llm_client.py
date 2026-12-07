"""Provider-wrapper for Gemini API with automatic Groq -> OpenRouter fallback chain."""

from __future__ import annotations

import asyncio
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

_PLACEHOLDER_PREFIXES = ("your_", "replace_", "sample_", "placeholder", "<")
_PLACEHOLDER_EXACT = {"", "changeme", "none", "null", "xxx", "todo"}


def _is_real_key(value: str | None) -> bool:
    """Return True only when an API key looks populated rather than a sample placeholder."""
    cleaned = (value or "").strip()
    lowered = cleaned.lower()
    if lowered in _PLACEHOLDER_EXACT:
        return False
    if lowered.startswith(_PLACEHOLDER_PREFIXES) or lowered.endswith("_here"):
        return False
    return True


def _is_demo_mode_enabled() -> bool:
    return os.getenv("GREMLIN_DEMO_MODE", "false").strip().lower() in {"1", "true", "yes", "on"}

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


def _compact_schema(obj: Any) -> Any:
    """Strip verbose descriptions/titles from JSON schema to slash fallback tokens & prevent example leakage."""
    if isinstance(obj, dict):
        return {
            k: _compact_schema(v)
            for k, v in obj.items()
            if k not in ("description", "title")
        }
    if isinstance(obj, list):
        return [_compact_schema(item) for item in obj]
    return obj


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
        fallback_order: str | None = None,
        demo_mode: bool | None = None,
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
        self.fallback_order = fallback_order
        self._demo_mode = demo_mode
        self._client: genai.Client | None = None
        self._async_http: httpx.AsyncClient | None = None
        self._gemini_sem = asyncio.Semaphore(3)
        self._gemini_cooldown_until: float = 0.0

    @property
    def is_demo_mode(self) -> bool:
        """Return True when offline demo simulation mode is explicitly enabled."""
        if self._demo_mode is not None:
            return self._demo_mode
        return _is_demo_mode_enabled()

    @property
    def is_configured(self) -> bool:
        """Return True when Gemini API key is populated (not blank or sample placeholder)."""
        return _is_real_key(self.api_key)

    def configured_fallbacks(self) -> list[dict[str, str]]:
        """Return ordered list of configured OpenAI-compatible fallback providers."""
        available: dict[str, dict[str, str]] = {}
        if _is_real_key(self.groq_api_key):
            available["groq"] = {
                "name": "groq",
                "url": GROQ_CHAT_URL,
                "api_key": self.groq_api_key.strip(),
                "model": (os.getenv("GROQ_MODEL") or self.groq_model).strip(),
            }
        if _is_real_key(self.openrouter_api_key):
            available["openrouter"] = {
                "name": "openrouter",
                "url": OPENROUTER_CHAT_URL,
                "api_key": self.openrouter_api_key.strip(),
                "model": (os.getenv("OPENROUTER_MODEL") or self.openrouter_model).strip(),
            }

        raw_order = (
            self.fallback_order
            if self.fallback_order is not None
            else os.getenv("LLM_FALLBACK_ORDER", "groq,openrouter")
        )
        order = [part.strip().lower() for part in raw_order.split(",") if part.strip()]
        for default_name in ("groq", "openrouter"):
            if default_name not in order:
                order.append(default_name)

        return [available[name] for name in order if name in available]

    @property
    def is_fallback_configured(self) -> bool:
        """Return True when at least one fallback provider is configured."""
        return len(self.configured_fallbacks()) > 0

    def _get_client(self) -> genai.Client:
        if not self.is_configured:
            raise RuntimeError("GEMINI_API_KEY is not set in backend/.env")
        if self._client is None:
            # attempts=1 so errors fail fast; 10.5s satisfies Google's >=10s deadline minimum.
            self._client = genai.Client(
                api_key=self.api_key,
                http_options=types.HttpOptions(
                    timeout=10500,
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
        return self._client

    def _get_async_http(self) -> httpx.AsyncClient:
        if self._async_http is None or self._async_http.is_closed:
            self._async_http = httpx.AsyncClient(
                timeout=httpx.Timeout(connect=4.0, read=12.0, write=8.0, pool=4.0)
            )
        return self._async_http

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
            compact = _compact_schema(schema)
            sys_parts.append(
                "Respond with ONLY valid JSON (no markdown fences, no <think> tags, no commentary) "
                f"matching this JSON Schema:\n{json.dumps(compact, separators=(',', ':'))}"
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
        max_tokens: int | None = None,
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
        if max_tokens is not None:
            body["max_tokens"] = max_tokens
        if fb["name"] == "groq" and "gpt-oss" in fb["model"]:
            body["reasoning_effort"] = "low"
        if schema is not None and fb["name"] == "groq":
            body["response_format"] = {"type": "json_object"}

        started = time.perf_counter()
        client = self._get_async_http()

        async def _do_post() -> dict[str, Any]:
            resp = await client.post(
                fb["url"],
                headers=self._chat_headers(fb["name"], fb["api_key"]),
                json=body,
            )
            if resp.status_code == 400 and ("response_format" in body or "reasoning_effort" in body):
                body.pop("response_format", None)
                body.pop("reasoning_effort", None)
                resp = await client.post(
                    fb["url"],
                    headers=self._chat_headers(fb["name"], fb["api_key"]),
                    json=body,
                )
            resp.raise_for_status()
            return resp.json()

        # Hard wall-clock cap prevents slow token-streaming free models from stalling 100s+.
        data = await asyncio.wait_for(_do_post(), timeout=8.0)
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
            started = time.perf_counter()
            if previous_interaction_id:
                kwargs: dict[str, Any] = {
                    "model": chosen_model,
                    "input": prompt,
                    "previous_interaction_id": previous_interaction_id,
                }
                if system_instruction:
                    kwargs["system_instruction"] = system_instruction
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

            cfg = types.GenerateContentConfig(
                system_instruction=system_instruction,
            ) if system_instruction else None
            resp = client.models.generate_content(
                model=chosen_model,
                contents=prompt,
                config=cfg,
            )
            latency_ms = int((time.perf_counter() - started) * 1000)
            usage_meta = getattr(resp, "usage_metadata", None)
            usage = (
                {
                    "total_input_tokens": getattr(usage_meta, "prompt_token_count", None),
                    "total_output_tokens": getattr(usage_meta, "candidates_token_count", None),
                    "total_tokens": getattr(usage_meta, "total_token_count", None),
                }
                if usage_meta
                else None
            )
            return LLMResponse(
                interaction_id=None,
                model=chosen_model,
                status="completed",
                output_text=getattr(resp, "text", None) or "",
                latency_ms=latency_ms,
                usage=usage,
                provider="gemini",
                fallback_used=False,
            )
        except Exception as last_exc:
            fallbacks = self.configured_fallbacks()
            if not fallbacks:
                if self.is_demo_mode:
                    return LLMResponse(
                        interaction_id="demo-sync",
                        model="demo-simulator",
                        status="completed",
                        output_text="Offline demo mode response: Gremlin backend is running.",
                        latency_ms=5,
                        usage={"total_tokens": 0},
                        provider="demo_simulator",
                        fallback_used=True,
                    )
                if not self.is_configured:
                    raise RuntimeError(
                        "No valid LLM API key is configured. Fill GEMINI_API_KEY (and optional "
                        "OPENROUTER_API_KEY / GROQ_API_KEY fallbacks) in backend/.env, or set "
                        "GREMLIN_DEMO_MODE=true for offline testing."
                    ) from last_exc
                raise

            prev_reason = str(last_exc)[:250]
            expanded_fallbacks: list[dict[str, str]] = []
            for fb in fallbacks:
                expanded_fallbacks.append(fb)
                if fb["name"] == "groq":
                    for alt_groq in ("openai/gpt-oss-120b", "qwen/qwen3.8-27b"):
                        if fb["model"] != alt_groq:
                            expanded_fallbacks.append({**fb, "model": alt_groq})

            for fb in expanded_fallbacks:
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
        max_tokens: int | None = None,
    ) -> tuple[T, LLMResponse]:
        """Asynchronously call Gemini with JSON schema, falling back through configured fallbacks."""
        chosen_model = (model or self.default_model).strip() or self.default_model
        json_schema = schema_cls.model_json_schema()

        try:
            if time.monotonic() < self._gemini_cooldown_until and self.configured_fallbacks():
                raise RuntimeError("Gemini temporary 503 cooldown active; routing directly to fallback.")
            client = self._get_client()
            gen_cfg = types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=schema_cls,
                system_instruction=system_instruction or None,
                max_output_tokens=max_tokens,
            )

            started = time.perf_counter()
            active_model = chosen_model
            async with self._gemini_sem:
                try:
                    resp = await asyncio.wait_for(
                        client.aio.models.generate_content(
                            model=active_model,
                            contents=prompt,
                            config=gen_cfg,
                        ),
                        timeout=10.5,
                    )
                except Exception as first_err:
                    err_s = str(first_err)
                    is_transient = (
                        isinstance(first_err, TimeoutError)
                        or "503" in err_s
                        or "504" in err_s
                        or "UNAVAILABLE" in err_s
                    )
                    if is_transient and active_model != "gemini-3.5-flash":
                        active_model = "gemini-3.5-flash"
                        try:
                            resp = await asyncio.wait_for(
                                client.aio.models.generate_content(
                                    model=active_model,
                                    contents=prompt,
                                    config=gen_cfg,
                                ),
                                timeout=10.5,
                            )
                        except Exception as second_err:
                            sec_s = str(second_err)
                            if (
                                isinstance(second_err, TimeoutError)
                                or "503" in sec_s
                                or "504" in sec_s
                                or "UNAVAILABLE" in sec_s
                            ):
                                self._gemini_cooldown_until = time.monotonic() + 45.0
                            raise
                    else:
                        if is_transient:
                            self._gemini_cooldown_until = time.monotonic() + 45.0
                        raise
            chosen_model = active_model
            latency_ms = int((time.perf_counter() - started) * 1000)
            usage_meta = getattr(resp, "usage_metadata", None)
            usage = (
                {
                    "total_input_tokens": getattr(usage_meta, "prompt_token_count", None),
                    "total_output_tokens": getattr(usage_meta, "candidates_token_count", None),
                    "total_tokens": getattr(usage_meta, "total_token_count", None),
                }
                if usage_meta
                else None
            )
            raw_text = getattr(resp, "text", None) or ""

            async def _repair(validation_err: str) -> str:
                repair_prompt = (
                    f"Fix the following JSON so it strictly matches the required schema.\n"
                    f"Keep the exact topic and facts from the task context below.\n"
                    f"Task context:\n{prompt[:1200]}\n\n"
                    f"Validation error: {validation_err}\n\n"
                    f"Invalid JSON:\n{raw_text}"
                )
                repaired = await asyncio.wait_for(
                    client.aio.models.generate_content(
                        model=chosen_model,
                        contents=repair_prompt,
                        config=types.GenerateContentConfig(
                            response_mime_type="application/json",
                            response_schema=schema_cls,
                            max_output_tokens=max_tokens,
                        ),
                    ),
                    timeout=10.0,
                )
                return getattr(repaired, "text", None) or ""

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
                    "usage": usage,
                    "schema": schema_cls.__name__,
                },
            )

            return parsed, LLMResponse(
                interaction_id=None,
                model=chosen_model,
                status="completed",
                output_text=raw_text,
                latency_ms=latency_ms,
                usage=usage,
                provider="gemini",
                fallback_used=False,
            )
        except Exception as last_exc:
            fallbacks = self.configured_fallbacks()
            if not fallbacks:
                if self.is_demo_mode:
                    from gremlins.demo_simulator import simulate_structured_output

                    parsed, raw_json = simulate_structured_output(prompt, schema_cls, actor=actor)
                    record_trace(
                        stage=stage,
                        actor=actor,
                        status="fallback",
                        latency_ms=4,
                        details={
                            "provider": "demo_simulator",
                            "model": "offline-demo",
                            "schema": schema_cls.__name__,
                        },
                    )
                    return parsed, LLMResponse(
                        interaction_id="demo-async",
                        model="offline-demo",
                        status="completed",
                        output_text=raw_json,
                        latency_ms=4,
                        usage={"total_tokens": 0},
                        provider="demo_simulator",
                        fallback_used=True,
                    )
                if not self.is_configured:
                    raise RuntimeError(
                        "No valid LLM API key is configured. Fill GEMINI_API_KEY (and optional "
                        "OPENROUTER_API_KEY / GROQ_API_KEY fallbacks) in backend/.env, or set "
                        "GREMLIN_DEMO_MODE=true for offline testing."
                    ) from last_exc
                raise

            prev_reason = str(last_exc)[:250]
            expanded_fallbacks: list[dict[str, str]] = []
            for fb in fallbacks:
                expanded_fallbacks.append(fb)
                if fb["name"] == "groq":
                    for alt_groq in ("openai/gpt-oss-120b", "qwen/qwen3.8-27b"):
                        if fb["model"] != alt_groq:
                            expanded_fallbacks.append({**fb, "model": alt_groq})

            for fb in expanded_fallbacks:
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
                    fb_kwargs: dict[str, Any] = {
                        "system_instruction": system_instruction,
                        "schema": json_schema,
                    }
                    if max_tokens is not None:
                        fb_kwargs["max_tokens"] = max_tokens
                    fb_resp = await self._call_openai_compat_async(
                        fb,
                        prompt,
                        **fb_kwargs,
                    )

                    async def _repair_fb(validation_err: str, _fb=fb, _raw=fb_resp.output_text) -> str:
                        repair_prompt = (
                            f"Fix the following JSON so it strictly matches the JSON schema.\n"
                            f"Preserve the exact topic and details from the task context; NEVER invent unrelated topics.\n"
                            f"Task context:\n{prompt[:1200]}\n\n"
                            f"Validation error: {validation_err}\n\n"
                            f"Invalid JSON:\n{_raw}"
                        )
                        rep_kwargs: dict[str, Any] = {
                            "system_instruction": "Return ONLY valid JSON matching the task context.",
                            "schema": json_schema,
                        }
                        if max_tokens is not None:
                            rep_kwargs["max_tokens"] = max_tokens
                        repaired = await self._call_openai_compat_async(
                            _fb,
                            repair_prompt,
                            **rep_kwargs,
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
