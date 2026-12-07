"""Structured JSON output validation and repair middleware."""

from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from middleware.tracer import record_trace

T = TypeVar("T", bound=BaseModel)


class OutputValidationError(RuntimeError):
    """Raised when an LLM output fails schema validation even after repair."""


def _strip_code_fences(raw_text: str) -> str:
    text = (raw_text or "").strip()
    # Strip reasoning blocks emitted by free thinking models before JSON output.
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S | re.I).strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, flags=re.S | re.I)
    if match:
        return match.group(1).strip()
    return text


def _extract_json_substring(text: str) -> str:
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


async def validate_or_repair_json(
    raw_text: str,
    schema_cls: type[T],
    *,
    actor: str,
    repair_fn: Callable[[str], Awaitable[str]] | None = None,
) -> T:
    """Validate raw JSON text against a Pydantic schema, attempting one repair pass if needed."""
    cleaned = _strip_code_fences(raw_text)
    try:
        parsed = schema_cls.model_validate_json(cleaned)
        return parsed
    except (ValidationError, json.JSONDecodeError, ValueError) as first_err:
        # Try extracting outermost JSON object before spending an LLM repair call.
        extracted = _extract_json_substring(cleaned)
        if extracted != cleaned:
            try:
                parsed = schema_cls.model_validate_json(extracted)
                record_trace(
                    stage="output_validation",
                    actor=actor,
                    status="repaired",
                    details={"method": "json_substring_extract", "schema": schema_cls.__name__},
                )
                return parsed
            except (ValidationError, json.JSONDecodeError, ValueError):
                pass

        if repair_fn is not None:
            repaired_raw = await repair_fn(str(first_err))
            repaired_clean = _extract_json_substring(_strip_code_fences(repaired_raw))
            try:
                parsed = schema_cls.model_validate_json(repaired_clean)
                record_trace(
                    stage="output_validation",
                    actor=actor,
                    status="repaired",
                    details={"method": "llm_repair_retry", "schema": schema_cls.__name__},
                )
                return parsed
            except (ValidationError, json.JSONDecodeError, ValueError) as second_err:
                record_trace(
                    stage="output_validation",
                    actor=actor,
                    status="error",
                    details={"schema": schema_cls.__name__, "error": str(second_err)[:400]},
                )
                raise OutputValidationError(
                    f"{actor} produced invalid {schema_cls.__name__}: {second_err}"
                ) from second_err

        record_trace(
            stage="output_validation",
            actor=actor,
            status="error",
            details={"schema": schema_cls.__name__, "error": str(first_err)[:400]},
        )
        raise OutputValidationError(
            f"{actor} produced invalid {schema_cls.__name__}: {first_err}"
        ) from first_err
