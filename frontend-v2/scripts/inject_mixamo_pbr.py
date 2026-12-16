#!/usr/bin/env python3
"""
Injects the UV-gutter-dilated, vibrant-emerald 2048px PBR textures (baseColor,
metallicRoughness, normal) from the master Gremlin sculpt GLB into the exported
Mixamo-rigged GLB while keeping its 22-bone skeleton and animation clips intact.
"""
import io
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


def extract_cleaned_pbr_textures(master_glb: Path, tex_size: int = 2048):
    gltf, bin_chunk = load_glb(master_glb)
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

    png_bytes_list = []
    for i, arr in enumerate(decoded_imgs):
        src_arr = enrich_vibrant_green(arr, face_solid) if i == 0 else arr
        dilated = dilate_gutters(src_arr, clean_body, iterations=56)
        dilated[face_solid] = src_arr[face_solid]
        buf = io.BytesIO()
        Image.fromarray(dilated).save(buf, format="PNG", optimize=False)
        png_bytes_list.append(buf.getvalue())

    return gltf["materials"][0], png_bytes_list


def main():
    master_glb = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/home/ahmad/Desktop/Gremlins/3D/20261207195043_8c5badd1.glb")
    mixamo_glb = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("/tmp/mixamo_untextured.glb")
    out_glb = Path(sys.argv[3]) if len(sys.argv) > 3 else Path("/tmp/mixamo_textured_staging.glb")
    tex_size = int(sys.argv[4]) if len(sys.argv) > 4 else 2048

    print(f"Preparing vibrant emerald PBR textures ({tex_size}px)...")
    master_mat, png_bytes_list = extract_cleaned_pbr_textures(master_glb, tex_size)

    gltf, bin_chunk = load_glb(mixamo_glb)
    new_bin = bytearray(bin_chunk)

    gltf["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    gltf["images"] = []
    gltf["textures"] = []

    for i, png_bytes in enumerate(png_bytes_list):
        pad = (4 - (len(new_bin) % 4)) % 4
        new_bin.extend(b"\x00" * pad)
        off = len(new_bin)
        new_bin.extend(png_bytes)
        bv_idx = len(gltf["bufferViews"])
        gltf["bufferViews"].append({
            "buffer": 0,
            "byteOffset": off,
            "byteLength": len(png_bytes),
        })
        gltf["images"].append({"mimeType": "image/png", "bufferView": bv_idx})
        gltf["textures"].append({"sampler": 0, "source": i})

    # Apply the exact master PBR material referencing texture indices 0, 1, 2
    gltf["materials"] = [master_mat]
    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            prim["material"] = 0

    gltf["buffers"][0]["byteLength"] = len(new_bin)
    write_glb(out_glb, gltf, bytes(new_bin))
    print(f"Wrote textured Mixamo staging GLB: {out_glb} ({out_glb.stat().st_size / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    main()
