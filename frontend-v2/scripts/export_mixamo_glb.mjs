#!/usr/bin/env node
/**
 * Converts the Mixamo-rigged Gremlin FBX + Waving.fbx animation into a clean
 * binary glTF (.glb) with glTF-convention UVs (v -> 1 - v) and two clips:
 *   1. "IdleRest" — calm, upright arms-at-sides standing rest pose
 *   2. "Waving"   — full 285-frame Mixamo skeletal waving animation
 */
import fs from "node:fs";
import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

// Minimal DOM stubs required by Three.js FBXLoader / GLTFExporter in Node
globalThis.window = globalThis;
globalThis.self = globalThis;
const makeElem = (tag) => ({
  style: {},
  tagName: tag,
  addEventListener: () => {},
  removeEventListener: () => {},
});
globalThis.document = {
  createElementNS: (_ns, tag) => makeElem(tag),
  createElement: (tag) => makeElem(tag),
};
if (!globalThis.URL.createObjectURL) {
  globalThis.URL.createObjectURL = () => "blob:mock";
}
if (!globalThis.FileReader) {
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((ab) => {
        this.result = ab;
        if (this.onloadend) this.onloadend();
        if (this.onload) this.onload();
      });
    }
  };
}

function parseFBX(filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new FBXLoader().parse(ab, "");
}

function extractPoseClip(sourceClip, sampleTime, clipName) {
  const tracks = [];
  for (const track of sourceClip.tracks) {
    const stride = track.getValueSize();
    const interp = track.createInterpolant();
    const val = Array.from(interp.evaluate(sampleTime));
    const Ctor = track.constructor;
    tracks.push(
      new Ctor(
        track.name,
        new Float32Array([0, 0.1]),
        new Float32Array([...val, ...val])
      )
    );
  }
  return new THREE.AnimationClip(clipName, 0.1, tracks);
}

async function main() {
  const riggedPath =
    process.argv[2] || "/home/ahmad/Desktop/Gremlins/3D/character_mixamo_rigged.fbx";
  const wavingPath =
    process.argv[3] || "/home/ahmad/Desktop/Gremlins/3D/Waving.fbx";
  const outGlbPath = process.argv[4] || "/tmp/mixamo_untextured.glb";

  // Verify both rigged character FBX and Waving FBX parse cleanly
  const riggedScene = parseFBX(riggedPath);
  const wavingScene = parseFBX(wavingPath);

  const riggedMesh = riggedScene.getObjectByName("Character_Mesh");
  const wavingMesh = wavingScene.getObjectByName("Character_Mesh");
  if (!riggedMesh || !wavingMesh) {
    throw new Error("Character_Mesh not found in FBX files");
  }
  console.log(
    `Loaded Mixamo rig (${riggedMesh.skeleton.bones.length} bones, ${riggedMesh.geometry.attributes.position.count} verts) + Waving clip`
  );

  // Flip UV.y from FBX bottom-up (OpenGL flipY=true) to glTF top-down (flipY=false)
  const uvAttr = wavingMesh.geometry.attributes.uv;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setY(i, 1.0 - uvAttr.getY(i));
  }
  uvAttr.needsUpdate = true;

  // Replace untextured fbm material with clean single MeshStandardMaterial slot
  wavingMesh.material = new THREE.MeshStandardMaterial({
    name: "GremlinPBR",
    roughness: 1.0,
    metalness: 1.0,
  });

  const rawWave = wavingScene.animations[0];
  if (!rawWave) {
    throw new Error("No animation clip found in Waving.fbx");
  }
  const waveClip = rawWave.clone();
  waveClip.name = "Waving";

  // Extract calm symmetric arms-at-sides standing rest pose (t = 4.25s of Waving)
  const idleRestClip = extractPoseClip(waveClip, 4.25, "IdleRest");

  const exporter = new GLTFExporter();
  const glbAb = await exporter.parseAsync(wavingScene, {
    binary: true,
    animations: [idleRestClip, waveClip],
  });

  fs.writeFileSync(outGlbPath, Buffer.from(glbAb));
  console.log(
    `Exported untextured Mixamo GLB: ${outGlbPath} (${(
      glbAb.byteLength /
      (1024 * 1024)
    ).toFixed(2)} MB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
