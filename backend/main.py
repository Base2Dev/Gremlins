"""FastAPI backend for Gremlin — multi-agent middleware, Gremlin Maker, and Gemini API."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import inspect, text

from database import Base, SessionLocal, engine
from gremlins.defaults import seed_default_gremlins
from gremlins.location import reverse_geocode
from llm_client import DEFAULT_GROQ_MODEL, DEFAULT_MODEL, GeminiProvider
from middleware.http import RateLimitMiddleware, RequestContextMiddleware, register_exception_handlers
from middleware.tracer import get_request_traces
from routers.gremlins import router as gremlins_router
from routers.sessions import router as sessions_router
from routers.traces import router as traces_router


def _ensure_sqlite_columns() -> None:
    """Add new JSON columns safely if an older SQLite database already exists."""
    inspector = inspect(engine)
    if "goal_sessions" in inspector.get_table_names():
        cols = {c["name"] for c in inspector.get_columns("goal_sessions")}
        if "specificity_assessment" not in cols:
            with engine.begin() as conn:
                conn.execute(
                    text("ALTER TABLE goal_sessions ADD COLUMN specificity_assessment JSON DEFAULT '{}'")
                )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize database tables and seed default Gremlins on startup."""
    Base.metadata.create_all(bind=engine)
    _ensure_sqlite_columns()
    db = SessionLocal()
    try:
        seed_default_gremlins(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="Gremlin API",
    description="Multi-Agent Goal Planning, Middleware Pipeline, and User-Defined Gremlin Maker.",
    version="0.2.0",
    lifespan=lifespan,
)

# Middleware stack (outermost added last: CORS -> RequestContext -> RateLimit)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(RequestContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "X-Process-Time-Ms"],
)
register_exception_handlers(app)

app.include_router(gremlins_router)
app.include_router(sessions_router)
app.include_router(traces_router)

provider = GeminiProvider()


class PromptRequest(BaseModel):
    """Direct payload for testing raw Gemini API connectivity."""

    prompt: str = Field(..., min_length=1, max_length=8000)
    system_instruction: str | None = Field(default=None, max_length=2000)
    previous_interaction_id: str | None = Field(default=None)
    model: str | None = Field(default=None)


class HealthResponse(BaseModel):
    status: str
    api_key_configured: bool
    default_model: str
    fallback_configured: bool = False
    fallback_model: str | None = None
    fallback_providers: list[str] = Field(default_factory=list)
    demo_mode: bool = False


class PromptTraceResponse(BaseModel):
    request_sent: dict[str, Any]
    response_received: dict[str, Any]
    traces: list[dict[str, Any]] = Field(default_factory=list)


@app.get("/api/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    """Return backend health and configured primary/fallback LLM providers."""
    fallbacks = provider.configured_fallbacks()
    return HealthResponse(
        status="ok",
        api_key_configured=provider.is_configured,
        default_model=DEFAULT_MODEL,
        fallback_configured=bool(fallbacks),
        fallback_model=fallbacks[0]["model"] if fallbacks else None,
        fallback_providers=[fb["name"] for fb in fallbacks],
        demo_mode=provider.is_demo_mode,
    )


@app.get("/api/location/reverse")
async def reverse_location_lookup(lat: float, lon: float) -> dict[str, Any]:
    """Resolve browser coordinates into a human-readable neighborhood/city via free OpenStreetMap."""
    result = await reverse_geocode(lat, lon)
    if result is None:
        raise HTTPException(
            status_code=503,
            detail="Could not look up that location right now. Please type your city or neighborhood.",
        )
    return {"location": result}


@app.post("/api/ask", response_model=PromptTraceResponse)
def ask_gemini(payload: PromptRequest) -> PromptTraceResponse:
    """Forward a direct prompt to the Gemini API and return request/response diagnostics."""
    requested_at = datetime.now(timezone.utc).isoformat()
    chosen_model = payload.model or DEFAULT_MODEL

    try:
        result = provider.generate(
            payload.prompt,
            model=chosen_model,
            system_instruction=payload.system_instruction,
            previous_interaction_id=payload.previous_interaction_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Gemini API error: {exc}") from exc

    received_at = datetime.now(timezone.utc).isoformat()

    return PromptTraceResponse(
        request_sent={
            "endpoint": "POST /api/ask -> Gemini Interactions API",
            "model": result.model,
            "prompt": payload.prompt,
            "system_instruction": payload.system_instruction,
            "previous_interaction_id": payload.previous_interaction_id,
            "sent_at": requested_at,
        },
        response_received={
            "provider": result.provider,
            "fallback_used": result.fallback_used,
            "model": result.model,
            "interaction_id": result.interaction_id,
            "status": result.status,
            "output_text": result.output_text,
            "latency_ms": result.latency_ms,
            "usage": result.usage,
            "received_at": received_at,
        },
        traces=get_request_traces(),
    )
