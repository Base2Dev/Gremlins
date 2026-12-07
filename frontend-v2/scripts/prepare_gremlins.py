"""Offline open-source asset pipeline: converts 1920x1080 Gremlin MP4 loops
into 480x480 alpha-transparent VP9 WebM cutouts + WebP posters for frontend-v2.

Usage:
  # 1. Run pilot check on challenging frames (resource, possibility, hatching, wallet)
  python prepare_gremlins.py --pilot

  # 2. Convert all 9 Gremlin loops to frontend-v2/public/gremlins/
  python prepare_gremlins.py --fps 20 --size 480
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageFilter

DEFAULT_SOURCE_DIR = Path(
    "/home/ahmad/.gemini/antigravity/brain/5f9b8f8f-81b9-4ec4-8a3b-aa4de0b7614e/.user_uploaded"
)
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent.parent / "public" / "gremlins"
MODEL_CACHE_DIR = Path.home() / ".u2net"

GREMLIN_SOURCES: dict[str, str] = {
    "coordinator": "media_1796576495497_4037176e.mp4",
    "wallet": "media_1796576495559_925b3d2c.mp4",
    "timekeeper": "media_1796576495511_7eb61916.mp4",
    "possibility": "media_1796576495534_f8609982.mp4",
    "risk": "media_1796576495425_4d00615e.mp4",
    "resource": "media_1796576495446_ec88ed9f.mp4",
    "strategist": "media_1796576495454_36819882.mp4",
    "custom": "media_1796576495470_fbd51914.mp4",
    "hatching": "media_1796576495485_0dd91831.mp4",
}

MODEL_CONFIGS = {
    "u2net": {
        "filename": "u2net.onnx",
        "url": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
        "input_size": 320,
        "mean": np.array([0.485, 0.456, 0.406], dtype=np.float32),
        "std": np.array([0.229, 0.224, 0.225], dtype=np.float32),
    },
    "isnet-anime": {
        "filename": "isnet-anime.onnx",
        "url": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx",
        "input_size": 1024,
        "mean": np.array([0.5, 0.5, 0.5], dtype=np.float32),
        "std": np.array([1.0, 1.0, 1.0], dtype=np.float32),
    },
}


def ensure_model(model_name: str, num_threads: int = 0) -> tuple[ort.InferenceSession, dict]:
    cfg = MODEL_CONFIGS[model_name]
    MODEL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    model_path = MODEL_CACHE_DIR / cfg["filename"]
    if not model_path.exists():
        print(f"Downloading open-source {model_name} weights to {model_path}...")
        urllib.request.urlretrieve(cfg["url"], model_path)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = num_threads if num_threads > 0 else max(1, (os.cpu_count() or 4))
    session = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
    return session, cfg


def infer_alpha(rgb_img: Image.Image, session: ort.InferenceSession, cfg: dict) -> np.ndarray:
    """Run ONNX salient-object matting and return float32 alpha mask in [0, 1] at rgb_img size."""
    sz = cfg["input_size"]
    resized = rgb_img.resize((sz, sz), Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    arr = (arr - cfg["mean"]) / cfg["std"]
    chw = np.transpose(arr, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: chw})
    pred = np.squeeze(outputs[0]).astype(np.float32)
    pmin, pmax = float(pred.min()), float(pred.max())
    if pmax > pmin:
        pred = (pred - pmin) / (pmax - pmin)
    else:
        pred = np.zeros_like(pred)

    mask_img = Image.fromarray((pred * 255.0).astype(np.uint8), mode="L")
    mask_resized = mask_img.resize(rgb_img.size, Image.Resampling.BICUBIC)
    return np.asarray(mask_resized, dtype=np.float32) / 255.0


def remove_small_specks(
    alpha: np.ndarray,
    min_area_ratio: float = 0.004,
    largest_only: bool = False,
) -> np.ndarray:
    """Zero out tiny disconnected alpha islands (or keep only the main character component) via 4x grid BFS."""
    h, w = alpha.shape
    ds_h, ds_w = max(32, h // 4), max(32, w // 4)
    small = np.asarray(
        Image.fromarray(np.clip(alpha * 255.0, 0, 255).astype(np.uint8), mode="L").resize(
            (ds_w, ds_h), Image.Resampling.BILINEAR
        ),
        dtype=np.float32,
    ) / 255.0
    binary = small > 0.10
    min_pixels = max(4, int(ds_h * ds_w * min_area_ratio))
    visited = np.zeros((ds_h, ds_w), dtype=bool)
    components: list[list[tuple[int, int]]] = []

    ys, xs = np.where(binary)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        stack = [(y0, x0)]
        visited[y0, x0] = True
        comp = []
        while stack:
            y, x = stack.pop()
            comp.append((y, x))
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < ds_h and 0 <= nx < ds_w and binary[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    stack.append((ny, nx))
        if len(comp) >= min_pixels:
            components.append(comp)

    keep_small = np.zeros((ds_h, ds_w), dtype=np.uint8)
    if components:
        chosen = [max(components, key=len)] if largest_only else components
        for comp in chosen:
            for cy, cx in comp:
                keep_small[cy, cx] = 255

    keep = (
        np.asarray(
            Image.fromarray(keep_small, mode="L").resize((w, h), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )
        > 48.0
    )
    return np.where(keep, alpha, 0.0)


def _dilate_edge_rgb(rgb: np.ndarray, solid_mask: np.ndarray, steps: int = 5) -> np.ndarray:
    """Bleed crisp foreground/outline colors into fringe & transparent pixels to stop YUV 4:2:0 halos."""
    out = rgb.copy()
    filled = solid_mask.copy()
    h, w = filled.shape
    for _ in range(steps):
        acc = np.zeros_like(out)
        cnt = np.zeros((h, w), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sy0, sy1 = max(0, -dy), min(h, h - dy)
            sx0, sx1 = max(0, -dx), min(w, w - dx)
            ty0, ty1 = max(0, dy), min(h, h + dy)
            tx0, tx1 = max(0, dx), min(w, w + dx)
            m = filled[sy0:sy1, sx0:sx1].astype(np.float32)
            acc[ty0:ty1, tx0:tx1] += out[sy0:sy1, sx0:sx1] * m[:, :, None]
            cnt[ty0:ty1, tx0:tx1] += m
        new_px = (~filled) & (cnt > 0)
        if not np.any(new_px):
            break
        out[new_px] = acc[new_px] / cnt[new_px][:, None]
        filled[new_px] = True
    return out


def decontaminate_and_refine(
    rgb_u8: np.ndarray,
    alpha: np.ndarray,
    largest_only: bool = False,
) -> np.ndarray:
    """Produce smooth anti-aliased alpha edges and bleed foreground colors to eliminate pixelation/halos."""
    h, w, _ = rgb_u8.shape
    pad = max(8, min(h, w) // 24)
    corners = np.concatenate(
        [
            rgb_u8[:pad, :pad].reshape(-1, 3),
            rgb_u8[:pad, -pad:].reshape(-1, 3),
            rgb_u8[-pad:, :pad].reshape(-1, 3),
            rgb_u8[-pad:, -pad:].reshape(-1, 3),
        ],
        axis=0,
    )
    bg_rgb = np.median(corners, axis=0).astype(np.float32)

    a = np.clip((alpha - 0.05) / 0.88, 0.0, 1.0)
    a = remove_small_specks(a, min_area_ratio=0.004, largest_only=largest_only)

    # Anti-aliased Gaussian feather along the contour only (keeps interior opaque & noise zeroed)
    a_u8 = np.clip(a * 255.0, 0, 255).astype(np.uint8)
    a_blur = np.asarray(
        Image.fromarray(a_u8, mode="L").filter(ImageFilter.GaussianBlur(radius=0.85)),
        dtype=np.float32,
    ) / 255.0
    a = np.where((a > 0.01) & (a < 0.99), a_blur, a)
    a = np.where(a < 0.015, 0.0, a)
    a = np.where(a > 0.985, 1.0, a)

    rgb_f = rgb_u8.astype(np.float32)
    semi = (a > 0.015) & (a < 0.85)
    out_rgb = rgb_f.copy()
    if np.any(semi):
        a_semi = a[semi][:, None]
        fg = (rgb_f[semi] - (1.0 - a_semi) * bg_rgb[None, :]) / np.maximum(a_semi, 0.28)
        out_rgb[semi] = np.clip(fg, 0.0, 255.0)

    # Bleed solid outline RGB outward 5px across fringe + alpha=0 pixels to prevent YUV chroma halos
    bled = _dilate_edge_rgb(out_rgb, a >= 0.72, steps=5)
    replace_fringe = a < 0.72
    out_rgb[replace_fringe] = bled[replace_fringe]

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(a * 255.0, 0, 255).astype(np.uint8)
    return rgba


def run_pilot(source_dir: Path, model_names: list[str], size: int) -> None:
    pilot_dir = Path("/home/ahmad/.gemini/antigravity/brain/5f9b8f8f-81b9-4ec4-8a3b-aa4de0b7614e/scratch/pilot")
    pilot_dir.mkdir(parents=True, exist_ok=True)
    targets = ["risk", "timekeeper", "strategist", "custom", "coordinator", "possibility"]
    cream_bg = np.array([250, 244, 232], dtype=np.float32)  # #FAF4E8

    for model_name in model_names:
        session, cfg = ensure_model(model_name)
        for slug in targets:
            mp4 = source_dir / GREMLIN_SOURCES[slug]
            raw_png = pilot_dir / f"{slug}_raw_v2.png"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-v", "error", "-ss", "0.5", "-i", str(mp4),
                    "-vf", f"crop=1240:1080:340:0,pad=1240:1240:0:80:color=#8e7c4e,scale={size}:{size}:flags=lanczos",
                    "-frames:v", "1", str(raw_png),
                ],
                check=True,
            )
            rgb_img = Image.open(raw_png).convert("RGB")
            t0 = time.perf_counter()
            alpha = infer_alpha(rgb_img, session, cfg)
            dt_ms = int((time.perf_counter() - t0) * 1000)

            rgba = decontaminate_and_refine(np.asarray(rgb_img), alpha)
            out_rgba = pilot_dir / f"{slug}_{model_name}_rgba.png"
            Image.fromarray(rgba, mode="RGBA").save(out_rgba)

            # Composite preview over #FAF4E8 warm cream background
            a = rgba[..., 3:4].astype(np.float32) / 255.0
            comp = np.clip(rgba[..., :3].astype(np.float32) * a + cream_bg * (1.0 - a), 0, 255).astype(np.uint8)
            out_comp = pilot_dir / f"{slug}_{model_name}_on_cream.png"
            Image.fromarray(comp, mode="RGB").save(out_comp)
            print(f"[pilot] {model_name} | {slug}: {dt_ms} ms -> {out_comp.name}")


def process_clip(
    slug: str,
    mp4_path: Path,
    output_dir: Path,
    session: ort.InferenceSession,
    cfg: dict,
    size: int,
    fps: int,
) -> dict:
    t_start = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix=f"gremlin_{slug}_") as tmp:
        tmp_path = Path(tmp)
        raw_dir = tmp_path / "raw"
        out_dir = tmp_path / "rgba"
        raw_dir.mkdir()
        out_dir.mkdir()

        # 1. Extract wide-enough square crop (preserves baton/wand tips) & scale
        if slug == "possibility":
            # Exclude the detached signpost on the far left of the frame
            vf = f"crop=620:1080:672:0,pad=1240:1240:310:80:color=#967a4e,fps={fps},scale={size}:{size}:flags=lanczos"
        else:
            vf = f"crop=1240:1080:340:0,pad=1240:1240:0:80:color=#8e7c4e,fps={fps},scale={size}:{size}:flags=lanczos"
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error", "-i", str(mp4_path),
                "-vf", vf,
                str(raw_dir / "frame_%04d.png"),
            ],
            check=True,
        )

        frame_paths = sorted(raw_dir.glob("frame_*.png"))
        rgbs: list[np.ndarray] = []
        alphas: list[np.ndarray] = []

        # 2. Infer alpha mask per frame
        for fp in frame_paths:
            rgb_img = Image.open(fp).convert("RGB")
            rgbs.append(np.asarray(rgb_img, dtype=np.uint8))
            alphas.append(infer_alpha(rgb_img, session, cfg))

        # 3. Temporal smoothing across cyclic loop (0.2 prev + 0.6 curr + 0.2 next)
        n = len(alphas)
        largest_only = slug == "possibility"
        for i in range(n):
            a_prev = alphas[(i - 1) % n]
            a_curr = alphas[i]
            a_next = alphas[(i + 1) % n]
            a_smooth = 0.2 * a_prev + 0.6 * a_curr + 0.2 * a_next
            rgba = decontaminate_and_refine(rgbs[i], a_smooth, largest_only=largest_only)
            out_img = Image.fromarray(rgba, mode="RGBA")
            out_img.save(out_dir / f"frame_{i + 1:04d}.png")
            if i == 0:
                poster_path = output_dir / f"{slug}-poster.webp"
                out_img.save(poster_path, format="WEBP", quality=94, method=6)

        # 4. Encode crisp high-bitrate transparent VP9 WebM
        webm_path = output_dir / f"{slug}.webm"
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-framerate", str(fps),
                "-i", str(out_dir / "frame_%04d.png"),
                "-c:v", "libvpx-vp9",
                "-pix_fmt", "yuva420p",
                "-b:v", "0",
                "-crf", "18",
                "-deadline", "good",
                "-cpu-used", "2",
                "-auto-alt-ref", "0",
                str(webm_path),
            ],
            check=True,
        )

    elapsed = round(time.perf_counter() - t_start, 2)
    webm_kb = round(webm_path.stat().st_size / 1024, 1)
    poster_kb = round(poster_path.stat().st_size / 1024, 1)
    print(f"[done] {slug}: {n} frames @ {fps}fps -> {webm_path.name} ({webm_kb} KB), poster ({poster_kb} KB) in {elapsed}s")
    return {
        "slug": slug,
        "video": f"/gremlins/{slug}.webm",
        "poster": f"/gremlins/{slug}-poster.webp",
        "frames": n,
        "fps": fps,
        "size": size,
        "webm_kb": webm_kb,
        "poster_kb": poster_kb,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert Gremlin MP4 loops to transparent VP9 WebM sprites.")
    parser.add_argument("--source-dir", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--model", choices=list(MODEL_CONFIGS.keys()), default="isnet-anime")
    parser.add_argument("--size", type=int, default=560)
    parser.add_argument("--fps", type=int, default=16)
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument("--pilot", action="store_true", help="Run pilot frame test only")
    parser.add_argument("--pilot-models", nargs="+", default=["u2net"], choices=list(MODEL_CONFIGS.keys()))
    parser.add_argument("--only", nargs="+", choices=list(GREMLIN_SOURCES.keys()), help="Convert only selected slugs")
    args = parser.parse_args()

    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg must be installed and on PATH.")

    if args.pilot:
        run_pilot(args.source_dir, args.pilot_models, args.size)
        return

    args.output_dir.mkdir(parents=True, exist_ok=True)
    session, cfg = ensure_model(args.model, args.threads)
    manifest_path = args.output_dir / "manifest.json"
    manifest: dict[str, dict] = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    targets = args.only if args.only else list(GREMLIN_SOURCES.keys())
    for slug in targets:
        filename = GREMLIN_SOURCES[slug]
        mp4_path = args.source_dir / filename
        if not mp4_path.exists():
            raise FileNotFoundError(f"Missing source video for {slug}: {mp4_path}")
        manifest[slug] = process_clip(slug, mp4_path, args.output_dir, session, cfg, args.size, args.fps)

    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Wrote manifest to {manifest_path}")


if __name__ == "__main__":
    main()
