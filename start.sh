#!/usr/bin/env bash
# Gremlins full-stack launcher (FastAPI backend + Vite frontends).
# Requires Bash 4.4+ for inherit_errexit and wait -n.
set -Eeuo pipefail
shopt -s inherit_errexit 2>/dev/null || true

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly BACKEND_DIR="${SCRIPT_DIR}/backend"
readonly FRONTEND_V2_DIR="${SCRIPT_DIR}/frontend-v2"
readonly FRONTEND_V1_DIR="${SCRIPT_DIR}/frontend"

readonly BACKEND_HOST="127.0.0.1"
readonly BACKEND_PORT="8000"
readonly V2_DEFAULT_PORT="5173"
readonly V1_DEFAULT_PORT="5174"

MODE="all"
PIDS=()
CLEANED_UP=0

usage() {
  cat <<'EOF'
Usage: ./start.sh [OPTIONS]

Starts the Gremlins FastAPI backend and Vite frontend dev server(s).
Press Ctrl+C to stop all services cleanly.

Options:
  --all       Start backend (:8000), new UI frontend-v2 (:5173), and partner UI frontend (:5174) [default]
  --v2        Start backend (:8000) and new UI frontend-v2 (:5173) only
  --v1        Start backend (:8000) and partner UI frontend (:5173) only
  -h, --help  Show this help message
EOF
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --all)
        MODE="all"
        ;;
      --v2)
        MODE="v2"
        ;;
      --v1)
        MODE="v1"
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        printf 'Unknown option: %s\n\n' "$1" >&2
        usage >&2
        exit 2
        ;;
    esac
    shift
  done
}

log_info() {
  printf '[gremlins] %s\n' "$1"
}

log_err() {
  printf '[gremlins] ERROR: %s\n' "$1" >&2
}

is_port_busy() {
  local port="$1"
  python3 - "$port" <<'PY' 2>/dev/null
import socket, sys
port = int(sys.argv[1])
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
    s.settimeout(0.3)
    sys.exit(0 if s.connect_ex(("127.0.0.1", port)) == 0 else 1)
PY
}

kill_tree() {
  local pid="$1"
  local child
  local children=""

  if command -v pgrep >/dev/null 2>&1; then
    children="$(pgrep -P "$pid" 2>/dev/null || true)"
  else
    children="$(ps -o pid= --ppid "$pid" 2>/dev/null || true)"
  fi

  for child in $children; do
    kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}

cleanup() {
  if (( CLEANED_UP )); then
    return
  fi
  CLEANED_UP=1

  local pid
  if (( ${#PIDS[@]} > 0 )); then
    printf '\n'
    log_info "Stopping Gremlins services..."
    for pid in "${PIDS[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        kill_tree "$pid"
      fi
    done
    for pid in "${PIDS[@]}"; do
      wait "$pid" 2>/dev/null || true
    done
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ensure_dependencies() {
  if [[ ! -x "${BACKEND_DIR}/.venv/bin/uvicorn" ]]; then
    if command -v uv >/dev/null 2>&1; then
      log_info "Setting up backend virtualenv with uv..."
      uv venv "${BACKEND_DIR}/.venv"
      uv pip install --python "${BACKEND_DIR}/.venv/bin/python" -r "${BACKEND_DIR}/requirements.txt"
    else
      log_info "Setting up backend virtualenv with python3 venv..."
      python3 -m venv "${BACKEND_DIR}/.venv"
      "${BACKEND_DIR}/.venv/bin/pip" install -r "${BACKEND_DIR}/requirements.txt"
    fi
  fi

  if [[ ! -f "${BACKEND_DIR}/.env" && -f "${BACKEND_DIR}/.env.example" ]]; then
    cp "${BACKEND_DIR}/.env.example" "${BACKEND_DIR}/.env"
    log_info "Created backend/.env from .env.example (set API keys there if not using demo mode)."
  fi

  if [[ "$MODE" == "all" || "$MODE" == "v2" ]]; then
    if [[ ! -d "${FRONTEND_V2_DIR}/node_modules" ]]; then
      log_info "Installing frontend-v2 npm dependencies..."
      (cd "${FRONTEND_V2_DIR}" && npm install)
    fi
  fi

  if [[ "$MODE" == "all" || "$MODE" == "v1" ]]; then
    if [[ ! -d "${FRONTEND_V1_DIR}/node_modules" ]]; then
      log_info "Installing frontend npm dependencies..."
      (cd "${FRONTEND_V1_DIR}" && npm install)
    fi
  fi
}

wait_for_http() {
  local url="$1"
  local label="$2"
  local max_tries="${3:-30}"
  local i

  for (( i = 1; i <= max_tries; i++ )); do
    if curl --noproxy '*' -sf "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  log_err "${label} did not become ready at ${url}"
  return 1
}

launch_bg() {
  local workdir="$1"
  shift
  (
    cd "$workdir"
    exec "$@"
  ) &
  PIDS+=("$!")
}

main() {
  parse_args "$@"

  command -v node >/dev/null 2>&1 || { log_err "node is required on PATH"; exit 1; }
  command -v npm >/dev/null 2>&1 || { log_err "npm is required on PATH"; exit 1; }
  command -v python3 >/dev/null 2>&1 || { log_err "python3 is required on PATH"; exit 1; }

  local v2_port=""
  local v1_port=""

  case "$MODE" in
    all)
      v2_port="$V2_DEFAULT_PORT"
      v1_port="$V1_DEFAULT_PORT"
      ;;
    v2)
      v2_port="$V2_DEFAULT_PORT"
      ;;
    v1)
      v1_port="$V2_DEFAULT_PORT"
      ;;
  esac

  if is_port_busy "$BACKEND_PORT"; then
    log_err "Port ${BACKEND_PORT} is already in use. Stop the existing backend before launching."
    exit 1
  fi
  if [[ -n "$v2_port" ]] && is_port_busy "$v2_port"; then
    log_err "Port ${v2_port} is already in use."
    exit 1
  fi
  if [[ -n "$v1_port" ]] && is_port_busy "$v1_port"; then
    log_err "Port ${v1_port} is already in use."
    exit 1
  fi

  ensure_dependencies

  log_info "Starting FastAPI backend on http://${BACKEND_HOST}:${BACKEND_PORT} ..."
  launch_bg "${BACKEND_DIR}" ./.venv/bin/uvicorn main:app --host "${BACKEND_HOST}" --port "${BACKEND_PORT}" --reload
  wait_for_http "http://${BACKEND_HOST}:${BACKEND_PORT}/api/health" "FastAPI backend" 30

  if [[ -n "$v2_port" ]]; then
    log_info "Starting new frontend (frontend-v2) on http://localhost:${v2_port} ..."
    launch_bg "${FRONTEND_V2_DIR}" ./node_modules/.bin/vite --port "${v2_port}" --strictPort
    wait_for_http "http://localhost:${v2_port}/" "frontend-v2" 30
  fi

  if [[ -n "$v1_port" ]]; then
    log_info "Starting partner frontend (frontend) on http://localhost:${v1_port} ..."
    launch_bg "${FRONTEND_V1_DIR}" ./node_modules/.bin/vite --port "${v1_port}" --strictPort
    wait_for_http "http://localhost:${v1_port}/" "frontend" 30
  fi

  printf '\n'
  printf '============================================================\n'
  printf '  Gremlins Project is LIVE! (Press Ctrl+C to stop all)\n'
  printf '  - Backend API:      http://%s:%s\n' "$BACKEND_HOST" "$BACKEND_PORT"
  if [[ -n "$v2_port" ]]; then
    printf '  - New Frontend:     http://localhost:%s  (frontend-v2)\n' "$v2_port"
  fi
  if [[ -n "$v1_port" ]]; then
    printf '  - Partner Frontend: http://localhost:%s  (frontend)\n' "$v1_port"
  fi
  printf '============================================================\n\n'

  # Exit cleanly if any child server terminates unexpectedly
  wait -n "${PIDS[@]}"
}

main "$@"
