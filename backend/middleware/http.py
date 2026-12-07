"""HTTP request context, rate limiting, and uniform exception middleware."""

from __future__ import annotations

import os
import time
import uuid
from collections import defaultdict, deque

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from middleware.tracer import (
    clear_request_traces,
    init_request_traces,
    record_trace,
    request_id_var,
    session_id_var,
)

RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "40"))

_LLM_TRIGGER_PREFIXES = (
    "/api/ask",
    "/api/sessions",
)


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Attach correlation ID, timing header, and HTTP middleware audit trace."""

    async def dispatch(self, request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        token_req = request_id_var.set(req_id)
        token_sess = session_id_var.set(None)
        init_request_traces()

        started = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            status_code = response.status_code
            response.headers["X-Request-ID"] = req_id
            response.headers["X-Process-Time-Ms"] = str(elapsed_ms)
            return response
        finally:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            path = request.url.path
            if path.startswith("/api/") and not path.startswith("/api/traces"):
                record_trace(
                    stage="http_middleware",
                    actor=f"{request.method} {path}",
                    status="ok" if status_code < 400 else "error",
                    latency_ms=elapsed_ms,
                    details={
                        "method": request.method,
                        "path": path,
                        "status_code": status_code,
                    },
                )
            clear_request_traces()
            session_id_var.reset(token_sess)
            request_id_var.reset(token_req)


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Sliding-window per-IP rate limiter for LLM-invoking API routes."""

    def __init__(self, app, max_per_minute: int = RATE_LIMIT_PER_MIN) -> None:
        super().__init__(app)
        self.max_per_minute = max_per_minute
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        is_llm_post = request.method == "POST" and (
            path == "/api/ask"
            or path.endswith("/intake")
            or path.endswith("/questions")
            or path.endswith("/analyze")
            or path.endswith("/roadmap")
            or path.endswith("/test")
        )
        if not is_llm_post:
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        bucket = self._hits[client_ip]
        while bucket and now - bucket[0] > 60.0:
            bucket.popleft()

        if len(bucket) >= self.max_per_minute:
            req_id = request_id_var.get()
            record_trace(
                stage="rate_limit",
                actor="RateLimitMiddleware",
                status="blocked",
                details={"client_ip": client_ip, "path": path, "limit": self.max_per_minute},
            )
            return JSONResponse(
                status_code=429,
                content={
                    "detail": f"Rate limit exceeded ({self.max_per_minute} LLM requests/min).",
                    "error": {
                        "code": "rate_limit_exceeded",
                        "message": f"Rate limit exceeded ({self.max_per_minute} LLM requests/min).",
                        "request_id": req_id,
                    },
                },
            )

        bucket.append(now)
        return await call_next(request)


def register_exception_handlers(app: FastAPI) -> None:
    """Register uniform JSON error handlers including request correlation IDs."""

    @app.exception_handler(HTTPException)
    async def http_exc_handler(request: Request, exc: HTTPException) -> JSONResponse:
        req_id = request_id_var.get()
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.detail,
                "error": {
                    "code": f"http_{exc.status_code}",
                    "message": exc.detail,
                    "request_id": req_id,
                },
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exc_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        req_id = request_id_var.get()
        return JSONResponse(
            status_code=422,
            content={
                "detail": "Request validation failed.",
                "error": {
                    "code": "validation_error",
                    "message": "Request validation failed.",
                    "details": exc.errors(),
                    "request_id": req_id,
                },
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exc_handler(request: Request, exc: Exception) -> JSONResponse:
        req_id = request_id_var.get()
        record_trace(
            stage="http_middleware",
            actor=f"{request.method} {request.url.path}",
            status="error",
            details={"exception": type(exc).__name__, "message": str(exc)[:300]},
        )
        return JSONResponse(
            status_code=500,
            content={
                "detail": f"Internal server error: {exc}",
                "error": {
                    "code": "internal_error",
                    "message": str(exc),
                    "request_id": req_id,
                },
            },
        )
