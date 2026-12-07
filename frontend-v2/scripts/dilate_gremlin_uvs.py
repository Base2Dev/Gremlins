#!/usr/bin/env python3
"""
Rasterizes strict UV triangle coverage from the raw Base Gremlin GLB, protects
front-face eye/mouth UVs, strips baked Voronoi chart-gutter dark-brown & stray
edge-bleed pixels outside the face, and dilates clean interior chart colors
outward across all 3 PBR maps (baseColor, metallicRoughness, normal).
"""
import io
import json
import struct
import sys
from pathlib import Path
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from PIL import Image


def load_glb(path: Path):
    data = path.read_bytes()
    magic, version, total_len = struct.unpack("<III", data[:12])
    if magic != 0x46546C67:
        raise ValueError(f"Not a GLB file: {path}")
    offset = 12
    gltf = None
    bin_chunk = b""
    while offset < len(data):
        clen, ctype = struct.unpack("<II", data[offset : offset + 8])
        chunk = data[offset + 8 : offset + 8 + clen]
        if ctype == 0x4E4F534A:
            gltf = json.loads(chunk.decode("utf-8"))
        elif ctype == 0x004E4942:
            bin_chunk = chunk
        offset += 8 + clen
    return gltf, bin_chunk


def write_glb(path: Path, gltf: dict, bin_bytes: bytes):
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_bytes += b" " * json_pad
    bin_pad = (4 - (len(bin_bytes) % 4)) % 4
    bin_bytes += b"\x00" * bin_pad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with path.open("wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)


def rasterize_uv_mask(uv: np.ndarray, tris: np.ndarray, res: int, edge_tol: float = 0.0) -> np.ndarray:
    """Rasterize triangle interior coverage on a res x res UV grid."""
    mask = np.zeros((res, res), dtype=bool)
    p = uv[tris] * (res - 1)  # (N, 3, 2) -> (x=col, y=row)
    p0, p1, p2 = p[:, 0], p[:, 1], p[:, 2]

    # Mark triangle centroids & vertices so sub-pixel tris stay represented
    pts = (p0 + p1 + p2) / 3.0
    cx = np.clip(np.rint(pts[:, 0]).astype(np.int32), 0, res - 1)
    cy = np.clip(np.rint(pts[:, 1]).astype(np.int32), 0, res - 1)
    mask[cy, cx] = True

    min_x = np.clip(np.floor(np.min(p[:, :, 0], axis=1)).astype(np.int32), 0, res - 1)
    max_x = np.clip(np.ceil(np.max(p[:, :, 0], axis=1)).astype(np.int32), 0, res - 1)
    min_y = np.clip(np.floor(np.min(p[:, :, 1], axis=1)).astype(np.int32), 0, res - 1)
    max_y = np.clip(np.ceil(np.max(p[:, :, 1], axis=1)).astype(np.int32), 0, res - 1)

    w_box = max_x - min_x + 1
    h_box = max_y - min_y + 1
    cap = min(int(max(w_box.max(), h_box.max())), 48)

    v0 = p1 - p0
    v1 = p2 - p1
    v2 = p0 - p2
    area = v0[:, 0] * (p2[:, 1] - p0[:, 1]) - v0[:, 1] * (p2[:, 0] - p0[:, 0])
    nonzero = np.abs(area) > 1e-6
    sign = np.where(area >= 0, 1.0, -1.0)

    for dy in range(cap):
        row_ok = nonzero & (dy < h_box)
        if not np.any(row_ok):
            continue
        py = (min_y[row_ok] + dy).astype(np.float32) + 0.5
        for dx in range(cap):
            col_ok = dx < w_box[row_ok]
            if not np.any(col_ok):
                continue
            idx_sub = np.flatnonzero(row_ok)[col_ok]
            px = (min_x[idx_sub] + dx).astype(np.float32) + 0.5
            py_sub = py[col_ok]

            s = sign[idx_sub]
            e0 = ((px - p0[idx_sub, 0]) * v0[idx_sub, 1] - (py_sub - p0[idx_sub, 1]) * v0[idx_sub, 0]) * s
            e1 = ((px - p1[idx_sub, 0]) * v1[idx_sub, 1] - (py_sub - p1[idx_sub, 1]) * v1[idx_sub, 0]) * s
            e2 = ((px - p2[idx_sub, 0]) * v2[idx_sub, 1] - (py_sub - p2[idx_sub, 1]) * v2[idx_sub, 0]) * s
            inside = (e0 >= edge_tol) & (e1 >= edge_tol) & (e2 >= edge_tol)
            if np.any(inside):
                iy = np.clip((min_y[idx_sub[inside]] + dy), 0, res - 1)
                ix = np.clip((min_x[idx_sub[inside]] + dx), 0, res - 1)
                mask[iy, ix] = True

    return mask


def erode_mask(mask: np.ndarray, radius: int) -> np.ndarray:
    k = 2 * radius + 1
    pad = np.pad(mask, radius, constant_values=False)
    return sliding_window_view(pad, (k, k)).all(axis=(2, 3))


def dilate_mask(mask: np.ndarray, radius: int) -> np.ndarray:
    k = 2 * radius + 1
    pad = np.pad(mask, radius, constant_values=False)
    return sliding_window_view(pad, (k, k)).any(axis=(2, 3))


def dilate_gutters(arr: np.ndarray, valid_mask: np.ndarray, iterations: int = 36) -> np.ndarray:
    """Propagate clean chart interior texels outward across seams & gutters."""
    out = arr.copy()
    filled = valid_mask.copy()
    h, w = filled.shape

    for _ in range(iterations):
        acc = np.zeros((h, w, out.shape[2]), dtype=np.float32)
        cnt = np.zeros((h, w), dtype=np.float32)
        for dy, dx, weight in [
            (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
            (-1, -1, 0.707), (-1, 1, 0.707), (1, -1, 0.707), (1, 1, 0.707),
        ]:
            sy0, sy1 = max(0, -dy), min(h, h - dy)
            sx0, sx1 = max(0, -dx), min(w, w - dx)
            ty0, ty1 = max(0, dy), min(h, h + dy)
            tx0, tx1 = max(0, dx), min(w, w + dx)

            n_filled = filled[sy0:sy1, sx0:sx1]
            w_mask = n_filled.astype(np.float32) * weight
            acc[ty0:ty1, tx0:tx1] += out[sy0:sy1, sx0:sx1].astype(np.float32) * w_mask[:, :, None]
            cnt[ty0:ty1, tx0:tx1] += w_mask

        can_fill = (~filled) & (cnt > 0)
        if not np.any(can_fill):
            break
        out[can_fill] = np.clip(np.rint(acc[can_fill] / cnt[can_fill][:, None]), 0, 255).astype(np.uint8)
        filled[can_fill] = True

    return out


def build_clean_mask(base_rgb: np.ndarray, uv_mask: np.ndarray, face_mask: np.ndarray) -> np.ndarray:
    """
    Erode UV island margins inward so baked dark-brown outline/gutter noise never
    contaminates dilation, while keeping eye/mouth face texels protected.
    Outside the face region, also strip residual dark-brown / bright-white gutter
    specks baked slightly inside seam margins.
    """
    interior = erode_mask(dilate_mask(uv_mask, radius=1), radius=3)
    margin_zone = ~erode_mask(dilate_mask(uv_mask, radius=1), radius=6)

    r = base_rgb[:, :, 0].astype(np.int32)
    g = base_rgb[:, :, 1].astype(np.int32)
    b = base_rgb[:, :, 2].astype(np.int32)
    lum = (r + g + b) / 3.0

    # Baked seam artifacts are reddish-brown (R > G, dark) or pure-white rim dots near chart margins
    dark_brown_seam = (r > g + 3) & (g < 120) & (r < 135) & (lum < 115)
    near_black_void = (np.maximum(np.maximum(r, g), b) < 75)
    white_rim_dot = margin_zone & (np.minimum(np.minimum(r, g), b) > 220)

    # Slight 1-px halo around stripped seam specks inside margin_zone so anti-aliased fringes heal too
    bad_body = (~face_mask) & (dark_brown_seam | near_black_void | white_rim_dot)
    bad_body_dilated = (~face_mask) & margin_zone & dilate_mask(bad_body, radius=1)

    clean_body = interior & (~bad_body) & (~bad_body_dilated)
    clean_face = face_mask & uv_mask
    return clean_body, face_mask, uv_mask


def enrich_vibrant_green(base_rgb: np.ndarray, face_solid: np.ndarray) -> np.ndarray:
    """
    Deepen and brighten the washed-out olive-sage Gremlin skin into a livelier,
    vibrant leaf-green shade while preserving cream belly contrast, pink cheek
    blush, and dark eyes/mouth inside face_solid.
    """
    arr = base_rgb.astype(np.float32)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    lum = (r + g + b) / 3.0

    # Target green skin pixels (exclude dark eyes, white catchlights, and pink blush r > g)
    is_green = np.clip((g - r + 8.0) / 26.0, 0.0, 1.0) * np.clip((g - b) / 22.0, 0.0, 1.0)
    is_dark = np.clip((lum - 80.0) / 35.0, 0.0, 1.0)
    w = is_green * is_dark

    # Stronger vibrant emerald-green shift on body vs lighter bright-mint shift on belly
    belly_blend = np.clip((lum - 172.0) / 32.0, 0.0, 1.0)
    r_mult = 0.54 * (1.0 - belly_blend) + 0.78 * belly_blend
    g_mult = 1.00 * (1.0 - belly_blend) + 1.03 * belly_blend
    b_mult = 0.48 * (1.0 - belly_blend) + 0.74 * belly_blend

    graded = np.stack([r * r_mult, g * g_mult, b * b_mult], axis=2)
    out = arr * (1.0 - w[:, :, None]) + graded * w[:, :, None]

    # Preserve crisp untouched dark pupils, eye highlights, and pink blush accents
    preserve = face_solid & ((lum < 115.0) | (np.minimum(np.minimum(r, g), b) > 205.0) | (r > g + 8.0))
    out[preserve] = arr[preserve]
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)


def main():
    if len(sys.argv) < 3:
        print("Usage: dilate_gremlin_uvs.py <input.glb> <output.glb> [tex_size]")
        sys.exit(1)

    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    tex_size = int(sys.argv[3]) if len(sys.argv) > 3 else 2048

    gltf, bin_chunk = load_glb(src)
    prim = gltf["meshes"][0]["primitives"][0]

    def read_buf(acc_idx):
        acc = gltf["accessors"][acc_idx]
        bv = gltf["bufferViews"][acc["bufferView"]]
        dt = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[acc["componentType"]]
        cols = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[acc["type"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        return np.frombuffer(bin_chunk, dtype=dt, count=acc["count"] * cols, offset=off).reshape(acc["count"], cols)

    tris = read_buf(prim["indices"]).reshape(-1, 3)
    uv = read_buf(prim["attributes"]["TEXCOORD_0"])
    pos = read_buf(prim["attributes"]["POSITION"])

    # Identify eyes & tiny mouth/nose on front face so their natural dark irises & white specular stay 100% intact
    v_eye_mouth = (
        (pos[:, 2] > 0.11)
        & (pos[:, 1] > 0.67)
        & (pos[:, 1] < 0.87)
        & (np.abs(pos[:, 0]) < 0.21)
    )
    face_tri_idx = tris[np.any(v_eye_mouth[tris], axis=1)]

    print(f"Rasterizing {len(tris):,} UV triangles ({len(face_tri_idx):,} face-protected) at {tex_size}x{tex_size}...")
    uv_mask = rasterize_uv_mask(uv, tris, tex_size, edge_tol=-0.35)
    face_mask = rasterize_uv_mask(uv, face_tri_idx, tex_size, edge_tol=-0.25)

    # Extract embedded images and downscale with BOX averaging (avoids Lanczos dark ringing across gutters)
    decoded_imgs = []
    for img in gltf["images"]:
        bv = gltf["bufferViews"][img["bufferView"]]
        raw = bin_chunk[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        if im.size != (tex_size, tex_size):
            im = im.resize((tex_size, tex_size), Image.Resampling.BOX)
        decoded_imgs.append(np.array(im, dtype=np.uint8))

    clean_body, face_mask, uv_mask = build_clean_mask(decoded_imgs[0], uv_mask, face_mask)
    face_solid = erode_mask(dilate_mask(face_mask, radius=1), radius=1)
    print(
        f"UV coverage: {uv_mask.mean():.4f} | clean body seed: {clean_body.mean():.4f} "
        f"| face restore: {face_solid.mean():.4f}"
    )

    image_bv_indices = {img["bufferView"] for img in gltf["images"]}
    new_bin = bytearray()
    for idx_bv, bv in enumerate(gltf["bufferViews"]):
        if idx_bv in image_bv_indices:
            continue
        start = bv.get("byteOffset", 0)
        chunk = bin_chunk[start : start + bv["byteLength"]]
        pad = (4 - (len(new_bin) % 4)) % 4
        new_bin.extend(b"\x00" * pad)
        bv["byteOffset"] = len(new_bin)
        new_bin.extend(chunk)

    for i, arr in enumerate(decoded_imgs):
        src_arr = enrich_vibrant_green(arr, face_solid) if i == 0 else arr
        # Dilate ONLY from clean body skin/belly/blush so dark eye pixels never bleed into gutters
        dilated = dilate_gutters(src_arr, clean_body, iterations=56)
        # Restore untouched crisp front-face eyes, highlights, and tiny mouth/nose
        dilated[face_solid] = src_arr[face_solid]
        buf = io.BytesIO()
        Image.fromarray(dilated).save(buf, format="PNG", optimize=False)
        png_bytes = buf.getvalue()

        bv_idx = gltf["images"][i]["bufferView"]
        pad = (4 - (len(new_bin) % 4)) % 4
        new_bin.extend(b"\x00" * pad)
        gltf["bufferViews"][bv_idx]["byteOffset"] = len(new_bin)
        gltf["bufferViews"][bv_idx]["byteLength"] = len(png_bytes)
        gltf["images"][i]["mimeType"] = "image/png"
        new_bin.extend(png_bytes)

    gltf["buffers"][0]["byteLength"] = len(new_bin)
    write_glb(dst, gltf, bytes(new_bin))
    print(f"Wrote cleaned staging GLB: {dst} ({dst.stat().st_size / (1024*1024):.2f} MB)")


if __name__ == "__main__":
    main()
