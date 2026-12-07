#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="/home/ahmad/Desktop/Gremlins/3D/20261207195043_8c5badd1.glb"
OUT="/home/ahmad/Desktop/Gremlins/frontend-v2/public/gremlins/base-gremlin.glb"
STAGING="/tmp/base_gremlin_rigged_staging.glb"
PY="/home/ahmad/.gemini/antigravity/brain/5f9b8f8f-81b9-4ec4-8a3b-aa4de0b7614e/scratch/matting-venv/bin/python"

trap 'rm -f "$STAGING"' EXIT

"$PY" "$SCRIPT_DIR/build_rigged_gremlin.py" "$SRC" "$STAGING" 2048

npx -y @gltf-transform/cli@4.1.0 optimize "$STAGING" "$OUT" \
  --compress meshopt \
  --flatten false \
  --join false \
  --instance false \
  --weld true \
  --simplify true \
  --simplify-lock-border true \
  --simplify-ratio 0.05 \
  --simplify-error 0.002 \
  --texture-compress webp \
  --texture-size 2048
