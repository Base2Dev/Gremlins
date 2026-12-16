#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MASTER_GLB="/home/ahmad/Desktop/Gremlins/3D/20261207195043_8c5badd1.glb"
RIGGED_FBX="/home/ahmad/Desktop/Gremlins/3D/character_mixamo_rigged.fbx"
WAVING_FBX="/home/ahmad/Desktop/Gremlins/3D/Waving.fbx"
OUT="/home/ahmad/Desktop/Gremlins/frontend-v2/public/gremlins/base-gremlin.glb"

UNTEXTURED="/tmp/mixamo_untextured_$$.glb"
STAGING="/tmp/mixamo_textured_staging_$$.glb"
PY="/home/ahmad/.gemini/antigravity/brain/5f9b8f8f-81b9-4ec4-8a3b-aa4de0b7614e/scratch/matting-venv/bin/python"

trap 'rm -f "$UNTEXTURED" "$STAGING"' EXIT

cd "$FRONTEND_DIR"
node "$SCRIPT_DIR/export_mixamo_glb.mjs" "$RIGGED_FBX" "$WAVING_FBX" "$UNTEXTURED"
"$PY" "$SCRIPT_DIR/inject_mixamo_pbr.py" "$MASTER_GLB" "$UNTEXTURED" "$STAGING" 2048

npx -y @gltf-transform/cli@4.1.0 optimize "$STAGING" "$OUT" \
  --compress meshopt \
  --flatten false \
  --join false \
  --instance false \
  --weld true \
  --simplify false \
  --texture-compress webp \
  --texture-size 2048
