# Gremlin — AI-Powered Multi-Agent Goal Planning & Decision Support

Gremlin turns short or vague user goals into evaluated, ranked multi-option plans and trackable roadmaps using a dynamic team of specialist AI agents ("Gremlins"), a full validation & audit middleware pipeline, and a User-Defined Gremlin Maker.

## Architecture

### Backend (`backend/`)
- **FastAPI Server (`main.py`)**: REST API with lifespan DB initialization and default Gremlin seeding.
- **Middleware (`middleware/`)**:
  - `RequestContextMiddleware` (`http.py`): Correlation IDs (`X-Request-ID`), latency headers (`X-Process-Time-Ms`), and persistent audit tracing.
  - `RateLimitMiddleware` (`http.py`): Per-IP sliding-window rate limiting on LLM routes.
  - Guardrails (`guardrails.py`): Validates Gremlin names, roles, traits, focus criteria, prompt-injection/scope safety, role overlap, and active team size caps (`MAX_ACTIVE_GREMLINS`).
  - Output Validator (`output_validator.py`): Strict Pydantic JSON validation with fence stripping and automatic repair retries.
- **Gremlins & Orchestration (`gremlins/`)**:
  - `defaults.py`: Seeds the 6 default specialist Gremlins (*Wallet*, *Timekeeper*, *Possibility*, *Risk*, *Resource*, *Strategist*).
  - `identifier.py`: Local Ollama Gremlin Identifier check with automatic Gemini API structured JSON fallback.
  - `runner.py` & `coordinator.py`: Main Gremlin context discovery (3–5 quick-pick questions, inferred needs, editable assumptions), concurrent specialist execution via `asyncio.gather`, 3-plan synthesis, and dependency-aware roadmap generation.
  - `mcda.py`: NumPy Weighted Scoring Model (`0–100`) + TOPSIS stability verification across 6 criteria with live weight adjustment.
- **Persistence (`database.py`, `db_models.py`)**: SQLAlchemy models for Gremlins, goal planning sessions, roadmaps, and middleware traces (SQLite by default, configurable to PostgreSQL via `DATABASE_URL`).

### Frontend (`frontend/`)
- React + Vite + Tailwind CSS UI (`src/App.jsx`) with three views:
  1. **Goal Planner & Team**: Goal intake, context questions & editable assumptions, dynamic Gremlin team review, parallel agent findings, interactive MCDA sliders, and trackable roadmap checkboxes.
  2. **Gremlin Maker & Library**: Create, edit, toggle, delete, live-validate, and sandbox-test custom user-defined Gremlins.
  3. **Middleware & API Inspector**: Filterable audit trail of middleware stages plus a direct Gemini API tester (`POST /api/ask`).

## Local Setup

### 1. Backend
```bash
cd backend
cp .env.example .env
# Add your GEMINI_API_KEY (and optional GROQ_API_KEY / OPENROUTER_API_KEY fallbacks) in backend/.env
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/uvicorn main:app --reload --port 8000
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

### Tests
```bash
cd backend
.venv/bin/pytest -v
```
