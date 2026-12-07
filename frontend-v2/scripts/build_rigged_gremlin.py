#!/usr/bin/env python3
"""
Builds an articulated, clean-seam 3D Base Gremlin GLB from the raw 1.98M-tri sculpt:
1. Cleans UV chart gutters + shifts washed-out olive skin to vibrant emerald green.
2. Separates the left and right arms cleanly from the torso along the natural
   armpit crease (y: 0.21..0.55, theta: 46..85 deg around torso center), turning
   the sculpt into 3 articulated glTF nodes: Body, ArmL, and ArmR with true
   shoulder pivots and watertight green torso/shoulder surfaces.
"""
import io
import json
import struct
import sys
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dilate_gremlin_uvs import (
    load_glb,
    write_glb,
    rasterize_uv_mask,
    erode_mask,
    dilate_mask,
    build_clean_mask,
    enrich_vibrant_green,
    dilate_gutters,
)

PIVOT_R = np.array([0.305, 0.515, 0.055], dtype=np.float32)
PIVOT_L = np.array([-0.305, 0.515, 0.055], dtype=np.float32)
TORSO_ZC = -0.04


def estimate_torso_radius(pos: np.ndarray, side_sign: int) -> tuple[np.ndarray, np.ndarray]:
    """
    Fit smooth torso radius R_torso(y, theta) connecting the front torso edge
    (~38 deg) and back torso edge (~94 deg) across y=0.24..0.64 so the arm seam
    cuts cleanly along the natural crease without shoulder-pad lips or hip nubbins.
    """
    sx = pos[:, 0] * side_sign
    dz = pos[:, 2] - TORSO_ZC
    rad = np.hypot(sx, dz)
    ang = np.degrees(np.arctan2(sx, dz))  # 0=front, 90=side, 180=back

    ys = np.linspace(0.24, 0.57, 18)
    r_front = np.zeros_like(ys)
    r_back = np.zeros_like(ys)
    for i, y0 in enumerate(ys):
        band = np.abs(pos[:, 1] - y0) < 0.025
        m_f = band & (ang >= 34) & (ang <= 43)
        m_b = band & (ang >= 88) & (ang <= 97)
        r_front[i] = np.median(rad[m_f]) if np.any(m_f) else 0.295
        r_back[i] = np.median(rad[m_b]) if np.any(m_b) else 0.310

    rf_v = np.interp(pos[:, 1], ys, r_front)
    rb_v = np.interp(pos[:, 1], ys, r_back)
    t_ang = np.clip((ang - 40.0) / (90.0 - 40.0), 0.0, 1.0)
    r_torso = rf_v * (1.0 - t_ang) + rb_v * t_ang
    return r_torso, ang


def smooth_mesh_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    """Recompute area-weighted smooth vertex normals cleanly."""
    v0, v1, v2 = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    vn = np.zeros_like(pos, dtype=np.float32)
    np.add.at(vn, tris[:, 0], fn)
    np.add.at(vn, tris[:, 1], fn)
    np.add.at(vn, tris[:, 2], fn)
    lengths = np.linalg.norm(vn, axis=1, keepdims=True)
    return vn / np.maximum(lengths, 1e-6)


def extract_submesh(pos: np.ndarray, norm: np.ndarray, uv: np.ndarray, sub_tris: np.ndarray):
    """Compact vertices used by sub_tris and remap triangle indices cleanly."""
    used, inv = np.unique(sub_tris.reshape(-1), return_inverse=True)
    return (
        pos[used].copy(),
        norm[used].copy(),
        uv[used].copy(),
        inv.reshape(-1, 3).astype(np.uint32),
    )


def close_arm_boundary_loop(
    a_pos: np.ndarray,
    a_norm: np.ndarray,
    a_uv: np.ndarray,
    a_idx: np.ndarray,
    sgn: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Close the open armpit cut rim of a separated Arm submesh into a rounded,
    solid chubby limb so lifting the arm 90–140 deg never exposes an open edge
    or flat underside flange.
    """
    e0 = np.sort(a_idx[:, [0, 1]], axis=1)
    e1 = np.sort(a_idx[:, [1, 2]], axis=1)
    e2 = np.sort(a_idx[:, [2, 0]], axis=1)
    all_edges = np.concatenate([e0, e1, e2], axis=0)
    # Track original directed half-edges so winding stays outward-facing
    dir_edges = np.concatenate([a_idx[:, [0, 1]], a_idx[:, [1, 2]], a_idx[:, [2, 0]]], axis=0)

    edge_keys = all_edges[:, 0].astype(np.int64) * 10000000 + all_edges[:, 1].astype(np.int64)
    uniq_k, counts = np.unique(edge_keys, return_counts=True)
    open_keys = set(uniq_k[counts == 1].tolist())
    if not open_keys:
        return a_pos, a_norm, a_uv, a_idx

    # Build a smooth spine of inner-cap hub vertices along y so the cut closes nicely rounded
    open_mask = np.isin(edge_keys, list(open_keys))
    open_dir = dir_edges[open_mask]
    b_verts = np.unique(open_dir.reshape(-1))
    b_y = a_pos[b_verts, 1]
    y_min, y_max = float(b_y.min()), float(b_y.max())

    # Bin boundary vertices into height slices to place each spine hub cleanly inside arm centerline
    n_hubs = 12
    y_bins = np.linspace(y_min, y_max, n_hubs)
    hub_pos = np.zeros((n_hubs, 3), dtype=np.float32)
    hub_uv = np.zeros((n_hubs, 2), dtype=np.float32)
    for k, yh in enumerate(y_bins):
        near = np.abs(b_y - yh) < max(0.035, (y_max - y_min) / 6.0)
        sub_v = b_verts[near] if np.any(near) else b_verts
        p_mean = a_pos[sub_v].mean(axis=0)
        # Round the inner seam into a tight plump bicep/forearm back-cap so nothing flares out under the elbow
        a_pos[sub_v, 2] = a_pos[sub_v, 2] * 0.72 + p_mean[2] * 0.28
        a_pos[sub_v, 0] = a_pos[sub_v, 0] + sgn * 0.012
        p_mean[0] += sgn * 0.022
        p_mean[1] = yh
        hub_pos[k] = p_mean
        hub_uv[k] = a_uv[sub_v].mean(axis=0)

    # Normal pointing inward toward torso (-sgn, 0, 0)
    hub_norm = np.tile(np.array([[-sgn, 0.0, 0.0]], dtype=np.float32), (n_hubs, 1))
    base_v = len(a_pos)

    cap_tris = []
    for u, v in open_dir:
        ymid = 0.5 * (a_pos[u, 1] + a_pos[v, 1])
        h_idx = int(np.clip(round((ymid - y_min) / max(y_max - y_min, 1e-4) * (n_hubs - 1)), 0, n_hubs - 1))
        # Reverse half-edge (v -> u -> hub) so cap triangle faces outward!
        cap_tris.append([v, u, base_v + h_idx])

    new_pos = np.concatenate([a_pos, hub_pos], axis=0)
    new_norm = np.concatenate([a_norm, hub_norm], axis=0)
    new_uv = np.concatenate([a_uv, hub_uv], axis=0)
    new_idx = np.concatenate([a_idx, np.array(cap_tris, dtype=np.uint32)], axis=0)
    return new_pos, new_norm, new_uv, new_idx


def build_articulated_parts(pos: np.ndarray, norm: np.ndarray, uv: np.ndarray, tris: np.ndarray):
    """Split sculpt into watertight Body + pivoted ArmR + pivoted ArmL submeshes."""
    parts = {}

    # Identify outer arm vertices on each side
    arm_vert_masks = {}
    body_clamp_masks = {}
    r_torso_sides = {}

    for side, sgn in [("R", 1), ("L", -1)]:
        r_torso, ang = estimate_torso_radius(pos, sgn)
        r_torso_sides[side] = (r_torso, ang)
        sx = pos[:, 0] * sgn
        dz = pos[:, 2] - TORSO_ZC
        rad = np.hypot(sx, dz)

        in_y_band = (pos[:, 1] >= 0.21) & (pos[:, 1] <= 0.57)
        in_ang = (ang >= 41.0) & (ang <= 92.0)
        # Arm protrudes cleanly outside torso ellipse; lower paw (< 0.325) is detached outside sx > 0.306
        protrude = (rad > r_torso + 0.004) & in_ang & in_y_band
        detached_paw = (pos[:, 1] >= 0.205) & (pos[:, 1] <= 0.325) & (sx > 0.306) & (pos[:, 2] > -0.04)
        arm_v = protrude | detached_paw
        arm_vert_masks[side] = arm_v

        # Keep torso clamp cleanly below cheeks (<= 0.56) with soft taper across y=0.525..0.56
        body_clamp_masks[side] = in_ang & (pos[:, 1] >= 0.28) & (pos[:, 1] <= 0.56) & (rad > r_torso)

    # 1. Build ArmL and ArmR submeshes (preserving inner crease vertices slightly tucked inside torso)
    for side, sgn, pivot in [("R", 1, PIVOT_R), ("L", -1, PIVOT_L)]:
        arm_v = arm_vert_masks[side]
        # Include any triangle whose majority or >= 1 vertex lies in arm_v (excludes pure body triangles)
        t_cnt = arm_v[tris].sum(axis=1)
        arm_tris = tris[t_cnt >= 2]
        a_pos, a_norm, a_uv, a_idx = extract_submesh(pos, norm, uv, arm_tris)

        # Tuck extreme inner seam vertices slightly inward cleanly, then close the open rim into a plump arm
        r_torso_sub, ang_sub = estimate_torso_radius(a_pos, sgn)
        sx = a_pos[:, 0] * sgn
        dz = a_pos[:, 2] - TORSO_ZC
        rad = np.hypot(sx, dz)
        inner_cap = (rad < r_torso_sub + 0.014) & (a_pos[:, 1] >= 0.31)
        if np.any(inner_cap):
            target_r = r_torso_sub[inner_cap] - 0.008
            scale_r = target_r / np.maximum(rad[inner_cap], 1e-4)
            a_pos[inner_cap, 0] = (sx[inner_cap] * scale_r) * sgn
            a_pos[inner_cap, 2] = TORSO_ZC + dz[inner_cap] * scale_r

        a_pos, a_norm, a_uv, a_idx = close_arm_boundary_loop(a_pos, a_norm, a_uv, a_idx, sgn)

        # Shift into local pivot coordinates around shoulder pivot
        a_pos_local = (a_pos - pivot[None, :]).astype(np.float32)
        parts[f"Arm{side}"] = (a_pos_local, a_norm, a_uv, a_idx, pivot)

    # 2. Build watertight Body submesh:
    #    Drop detached lower paw triangles (which float outside torso below y=0.315),
    #    and project attached upper-arm vertices cleanly onto smooth torso wall R_torso(y, theta)!
    detached_all = ((pos[:, 1] < 0.325) & (np.abs(pos[:, 0]) > 0.306) & (pos[:, 2] > -0.04))
    body_tris = tris[~np.any(detached_all[tris], axis=1)]
    b_pos = pos.copy()

    for side, sgn in [("R", 1), ("L", -1)]:
        r_torso, _ = r_torso_sides[side]
        m = body_clamp_masks[side]
        if np.any(m):
            sx = b_pos[m, 0] * sgn
            dz = b_pos[m, 2] - TORSO_ZC
            rad = np.hypot(sx, dz)
            # Soft vertical taper near shoulder top (0.525..0.56) and lower hip (0.28..0.305) so no shelf ever forms
            y_m = b_pos[m, 1]
            top_fade = np.clip((0.56 - y_m) / 0.035, 0.0, 1.0)
            bot_fade = np.clip((y_m - 0.28) / 0.025, 0.0, 1.0)
            w_clamp = top_fade * bot_fade
            target_r = np.minimum(rad, r_torso[m] - 0.002)
            new_r = rad * (1.0 - w_clamp) + target_r * w_clamp
            scale_r = new_r / np.maximum(rad, 1e-4)
            b_pos[m, 0] = (sx * scale_r) * sgn
            b_pos[m, 2] = TORSO_ZC + dz * scale_r

    b_pos_c, b_norm_c, b_uv_c, b_idx_c = extract_submesh(b_pos, norm, uv, body_tris)
    # Recompute smooth normals ONLY on the newly smoothed ribcage side regions while keeping original face/belly normals untouched!
    recomp = smooth_mesh_normals(b_pos_c, b_idx_c)
    patch_zone = ((b_pos_c[:, 1] >= 0.29) & (b_pos_c[:, 1] <= 0.58) & (np.abs(b_pos_c[:, 0]) >= 0.25) & (b_pos_c[:, 2] >= -0.05))
    b_norm_c[patch_zone] = recomp[patch_zone]
    parts["Body"] = (b_pos_c, b_norm_c, b_uv_c, b_idx_c, np.array([0.0, 0.0, 0.0], dtype=np.float32))

    return parts


def pack_multi_node_glb(out_path: Path, parts: dict, mat: dict, img_bytes_list: list[bytes]):
    """Pack Body, ArmR, and ArmL nodes + single shared PBR material & 3 textures into one GLB."""
    bin_buf = bytearray()
    buffer_views = []
    accessors = []
    meshes = []
    nodes = []

    def append_data(raw: bytes, target: int | None = None) -> int:
        pad = (4 - (len(bin_buf) % 4)) % 4
        bin_buf.extend(b"\x00" * pad)
        off = len(bin_buf)
        bin_buf.extend(raw)
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        buffer_views.append(bv)
        return len(buffer_views) - 1

    # Add images first
    images = []
    textures = []
    for i, png_bytes in enumerate(img_bytes_list):
        bv_idx = append_data(png_bytes)
        images.append({"mimeType": "image/png", "bufferView": bv_idx})
        textures.append({"sampler": 0, "source": i})

    root_children = []
    for name in ["Body", "ArmL", "ArmR"]:
        p, n, u, idx, pivot = parts[name]
        bv_idx = append_data(idx.astype(np.uint32).tobytes(), target=34963)
        acc_idx = len(accessors)
        accessors.append({
            "bufferView": bv_idx, "componentType": 5125, "count": int(idx.size),
            "type": "SCALAR", "min": [0], "max": [int(idx.max())],
        })

        bv_pos = append_data(p.astype(np.float32).tobytes(), target=34962)
        acc_pos = len(accessors)
        accessors.append({
            "bufferView": bv_pos, "componentType": 5126, "count": int(len(p)),
            "type": "VEC3", "min": p.min(axis=0).tolist(), "max": p.max(axis=0).tolist(),
        })

        bv_nrm = append_data(n.astype(np.float32).tobytes(), target=34962)
        acc_nrm = len(accessors)
        accessors.append({
            "bufferView": bv_nrm, "componentType": 5126, "count": int(len(n)),
            "type": "VEC3",
        })

        bv_uv = append_data(u.astype(np.float32).tobytes(), target=34962)
        acc_uv = len(accessors)
        accessors.append({
            "bufferView": bv_uv, "componentType": 5126, "count": int(len(u)),
            "type": "VEC2",
        })

        mesh_idx = len(meshes)
        meshes.append({
            "name": name,
            "primitives": [{
                "attributes": {"POSITION": acc_pos, "NORMAL": acc_nrm, "TEXCOORD_0": acc_uv},
                "indices": acc_idx,
                "material": 0,
                "mode": 4,
            }],
        })
        node_idx = len(nodes)
        node_def = {"name": name, "mesh": mesh_idx}
        if np.any(pivot != 0):
            node_def["translation"] = pivot.tolist()
        nodes.append(node_def)
        root_children.append(node_idx)

    gltf = {
        "asset": {"version": "2.0", "generator": "gremlin-rig-builder"},
        "scene": 0,
        "scenes": [{"nodes": root_children}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": [mat],
        "textures": textures,
        "images": images,
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_buf)}],
    }
    write_glb(out_path, gltf, bytes(bin_buf))


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/home/ahmad/Desktop/Gremlins/3D/20261207195043_8c5badd1.glb")
    dst = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("/tmp/base_gremlin_rigged_staging.glb")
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
    norm = read_buf(prim["attributes"]["NORMAL"])

    print(f"Preparing clean UV textures ({tex_size}px) & articulated Body/ArmL/ArmR rig...")
    v_eye_mouth = (pos[:, 2] > 0.11) & (pos[:, 1] > 0.67) & (pos[:, 1] < 0.87) & (np.abs(pos[:, 0]) < 0.21)
    face_tri_idx = tris[np.any(v_eye_mouth[tris], axis=1)]
    uv_mask = rasterize_uv_mask(uv, tris, tex_size, edge_tol=-0.35)
    face_mask = rasterize_uv_mask(uv, face_tri_idx, tex_size, edge_tol=-0.25)

    decoded_imgs = []
    for img in gltf["images"]:
        bv = gltf["bufferViews"][img["bufferView"]]
        raw = bin_chunk[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        if im.size != (tex_size, tex_size):
            im = im.resize((tex_size, tex_size), Image.Resampling.BOX)
        decoded_imgs.append(np.array(im, dtype=np.uint8))

    clean_body, face_mask, _ = build_clean_mask(decoded_imgs[0], uv_mask, face_mask)
    face_solid = erode_mask(dilate_mask(face_mask, radius=1), radius=1)

    img_bytes_list = []
    for i, arr in enumerate(decoded_imgs):
        src_arr = enrich_vibrant_green(arr, face_solid) if i == 0 else arr
        dilated = dilate_gutters(src_arr, clean_body, iterations=56)
        dilated[face_solid] = src_arr[face_solid]
        buf = io.BytesIO()
        Image.fromarray(dilated).save(buf, format="PNG", optimize=False)
        img_bytes_list.append(buf.getvalue())

    parts = build_articulated_parts(pos, norm, uv, tris)
    for k, (p, _, _, idx, piv) in parts.items():
        print(f"  part {k}: {len(p):,} verts, {len(idx):,} tris, pivot={piv.tolist()}")

    pack_multi_node_glb(dst, parts, gltf["materials"][0], img_bytes_list)
    print(f"Wrote articulated staging GLB: {dst} ({dst.stat().st_size / (1024*1024):.2f} MB)")


if __name__ == "__main__":
    main()
