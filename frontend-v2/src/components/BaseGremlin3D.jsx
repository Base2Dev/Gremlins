import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Step a second-order damped spring toward target in a frame-rate-independent way.
 */
function stepSpring(state, target, stiffness, damping, dt) {
  const force = (target - state.val) * stiffness - state.vel * damping;
  state.vel += force * dt;
  state.val += state.vel * dt;
}

/**
 * Compute natural left/right eyelid closures [blinkL, blinkR] (0 = open, 1 = closed).
 */
function computeBlinks(t, anim) {
  if (anim === "sleeping") {
    return [0.94, 0.94];
  }
  if (anim === "concussed") {
    const bL = 0.44 + Math.sin(t * 7.5) * 0.25;
    const bR = 0.58 - Math.sin(t * 7.5) * 0.25;
    return [bL, bR];
  }
  if (anim === "wave" || anim === "entering") {
    const w = t % 2.1;
    if (w < 0.18) {
      const b = Math.sin((w / 0.18) * Math.PI) * 0.92;
      return [b, b];
    }
    return [0, 0];
  }
  const period = 3.4;
  const cycleIdx = Math.floor(t / period);
  const phase = t % period;
  if (phase < 0.15) {
    const b = Math.sin((phase / 0.15) * Math.PI);
    return [b, b];
  }
  if (cycleIdx % 3 === 1 && phase >= 0.24 && phase < 0.38) {
    const b = Math.sin(((phase - 0.24) / 0.14) * Math.PI);
    return [b, b];
  }
  return [0, 0];
}

// Reusable scratch objects for zero-allocation per-frame model-space bone offsets
const _qModel = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _eulerTmp = new THREE.Euler(0, 0, 0, "XYZ");

/**
 * Rotate a skinned bone by Euler (rx, ry, rz) defined in upright model space
 * (where +X is viewer-right, +Y is up, +Z is forward toward camera).
 */
function applyModelSpaceEuler(model, bone, rx, ry, rz) {
  if (!bone || (Math.abs(rx) < 1e-5 && Math.abs(ry) < 1e-5 && Math.abs(rz) < 1e-5)) {
    return;
  }
  bone.parent.updateWorldMatrix(true, false);
  model.getWorldQuaternion(_qModel);
  bone.parent.getWorldQuaternion(_qParent);
  _qParent.premultiply(_qModel.invert());
  _qDelta.setFromEuler(_eulerTmp.set(rx, ry, rz));
  _qParentInv.copy(_qParent).invert();
  bone.quaternion.premultiply(_qParent).premultiply(_qDelta).premultiply(_qParentInv);
}

/**
 * Real-time Three.js 3D Base Gremlin companion.
 *
 * Supports 5 animations:
 * - "idle"      (Idle — kept as before)
 * - "wave"      (Wave — Mixamo Waving.fbx skeletal clip via THREE.AnimationMixer)
 * - "concussed" (Dizzy — kept as before)
 * - "tourHop"   (Hop — kept as before)
 * - "sleeping"  (Snooze — kept as before)
 */
export default function BaseGremlin3D({
  animation = "idle",
  size = 136,
  velocityX = 0,
  lookAt = { x: 0, y: 0 },
  className = "",
}) {
  const containerRef = useRef(null);
  const stateRef = useRef({
    animation,
    velocityX,
    lookAt,
    enteredAt: performance.now(),
    concussedAt: 0,
    lastCursorMoveAt: performance.now(),
    prevLookX: lookAt.x,
    prevLookY: lookAt.y,
    prevAnim: animation,
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const s = stateRef.current;
    if (animation !== s.prevAnim) {
      if (animation === "entering") s.enteredAt = performance.now();
      if (animation === "concussed") s.concussedAt = performance.now();
      s.prevAnim = animation;
    }
    if (Math.hypot(lookAt.x - s.prevLookX, lookAt.y - s.prevLookY) > 0.015) {
      s.lastCursorMoveAt = performance.now();
      s.prevLookX = lookAt.x;
      s.prevLookY = lookAt.y;
    }
    s.animation = animation;
    s.velocityX = velocityX;
    s.lookAt = lookAt;
  }, [animation, velocityX, lookAt]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.56, 2.55);
    camera.lookAt(0, 0.52, 0);

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(size, size);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();

    const hemi = new THREE.HemisphereLight(0xfffaf0, 0x867a64, 0.88);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6e8, 1.25);
    keyLight.position.set(2.1, 3.1, 3.0);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.46);
    fillLight.position.set(-2.3, 1.4, 1.9);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffead1, 0.65);
    rimLight.position.set(0.2, 2.2, -2.4);
    scene.add(rimLight);

    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext("2d");
    const grad = sctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, "rgba(20, 20, 19, 0.30)");
    grad.addColorStop(0.55, "rgba(20, 20, 19, 0.11)");
    grad.addColorStop(1, "rgba(20, 20, 19, 0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.65), shadowMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.set(0, 0.01, 0);
    scene.add(shadowDisc);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const bodyUniforms = {
      uBindToGremlin: { value: new THREE.Matrix4() },
      uGremlinToBind: { value: new THREE.Matrix4() },
      uBindNormalMat: { value: new THREE.Matrix3() },
      uInvBindNormalMat: { value: new THREE.Matrix3() },
      uBreath: { value: 0 },
      uBlinkL: { value: 0 },
      uBlinkR: { value: 0 },
      uEarL: { value: 0 },
      uEarR: { value: 0 },
    };

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const styleSharedMaterial = (mat) => {
      mat.envMapIntensity = 0.48;
      if (mat.normalScale) mat.normalScale.set(0.82, 0.82);
      for (const texKey of ["map", "normalMap", "roughnessMap", "metalnessMap"]) {
        const tex = mat[texKey];
        if (tex) {
          tex.anisotropy = maxAniso;
          tex.needsUpdate = true;
        }
      }
      if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    };

    const configureSkinnedMaterial = (baseMat) => {
      const mat = baseMat.clone();
      styleSharedMaterial(mat);
      mat.customProgramCacheKey = () => "gremlin-mixamo-skinned-v1";

      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, bodyUniforms);

        shader.vertexShader =
          `
          uniform mat4 uBindToGremlin;
          uniform mat4 uGremlinToBind;
          uniform mat3 uBindNormalMat;
          uniform mat3 uInvBindNormalMat;
          uniform float uBreath;
          uniform float uEarL;
          uniform float uEarR;
          varying vec3 vGremlinPos;

          vec2 rot2dBody(vec2 p, float a) {
            float c = cos(a);
            float s = sin(a);
            return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
          }
          ` + shader.vertexShader;

        shader.vertexShader = shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          `
          #include <beginnormal_vertex>
          vec3 gnPos = (uBindToGremlin * vec4(position, 1.0)).xyz;
          float nEarBand = smoothstep(0.70, 0.76, gnPos.y) * (1.0 - smoothstep(0.90, 0.96, gnPos.y));
          float nEarL = smoothstep(-0.285, -0.33, gnPos.x) * nEarBand;
          float nEarR = smoothstep(0.285, 0.33, gnPos.x) * nEarBand;
          float earAng = -uEarL * nEarL + uEarR * nEarR;
          if (abs(earAng) > 0.0005) {
            vec3 gNorm = normalize(uBindNormalMat * objectNormal);
            gNorm.xy = rot2dBody(gNorm.xy, earAng);
            objectNormal = normalize(uInvBindNormalMat * gNorm);
          }
          `
        );

        shader.vertexShader = shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
          #include <begin_vertex>
          vec3 gPos = (uBindToGremlin * vec4(position, 1.0)).xyz;
          vGremlinPos = gPos;

          // 1. Front torso breathing
          float breathMask = smoothstep(0.26, 0.36, gPos.y)
                           * (1.0 - smoothstep(0.52, 0.62, gPos.y))
                           * (1.0 - smoothstep(0.15, 0.24, abs(gPos.x)))
                           * smoothstep(0.02, 0.14, gPos.z);
          gPos.z += uBreath * 0.013 * breathMask;
          gPos.y += uBreath * 0.005 * breathMask;

          // 2. Outer pointed ears
          float yEarBand = smoothstep(0.70, 0.76, gPos.y) * (1.0 - smoothstep(0.90, 0.96, gPos.y));
          float wEarL = smoothstep(-0.285, -0.33, gPos.x) * yEarBand;
          float wEarR = smoothstep(0.285, 0.33, gPos.x) * yEarBand;
          if (wEarL > 0.001) {
            vec2 p = gPos.xy - vec2(-0.29, 0.80);
            gPos.xy = vec2(-0.29, 0.80) + rot2dBody(p, -uEarL * wEarL);
          }
          if (wEarR > 0.001) {
            vec2 p = gPos.xy - vec2(0.29, 0.80);
            gPos.xy = vec2(0.29, 0.80) + rot2dBody(p, uEarR * wEarR);
          }

          transformed = (uGremlinToBind * vec4(gPos, 1.0)).xyz;
          `
        );

        shader.fragmentShader =
          `
          uniform float uBlinkL;
          uniform float uBlinkR;
          varying vec3 vGremlinPos;

          vec2 evalEyelid(vec3 pos, vec2 center, vec2 radii, float blink) {
            if (blink <= 0.005 || pos.z < 0.145) return vec2(0.0);
            vec2 d = (pos.xy - center) / radii;
            float r2 = dot(d, d);
            if (r2 > 1.06) return vec2(0.0);
            float lidLine = mix(1.06, -1.04, clamp(blink, 0.0, 1.0)) - 0.14 * (1.0 - clamp(d.x * d.x, 0.0, 1.0));
            float lid = smoothstep(lidLine - 0.08, lidLine + 0.08, d.y) * (1.0 - smoothstep(0.92, 1.06, r2));
            // Smiling curved sleep arc when eyes close deeply (blink > 0.7), else lid-rim crease
            float sleepY = -0.34 + 0.42 * (d.x * d.x);
            float sleepArc = (1.0 - smoothstep(0.0, 0.18, abs(d.y - sleepY))) * step(r2, 0.85) * smoothstep(0.65, 0.90, blink);
            float rimCrease = (1.0 - smoothstep(0.0, 0.18, abs(d.y - lidLine))) * step(r2, 0.92) * (1.0 - smoothstep(0.65, 0.90, blink));
            return vec2(lid, max(sleepArc, rimCrease));
          }
          ` + shader.fragmentShader;

        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          `
          #include <map_fragment>
          if ((uBlinkL > 0.005 || uBlinkR > 0.005) && vGremlinPos.z >= 0.145) {
            vec2 eL = evalEyelid(vGremlinPos, vec2(-0.137, 0.792), vec2(0.071, 0.075), uBlinkL);
            vec2 eR = evalEyelid(vGremlinPos, vec2(0.125, 0.796), vec2(0.071, 0.075), uBlinkR);
            float lid = max(eL.x, eR.x);
            if (lid > 0.005) {
              float crease = max(eL.y, eR.y);
              vec3 skinLin = vec3(0.12, 0.48, 0.05);
              vec3 lashLin = vec3(0.015, 0.025, 0.010);
              vec3 lidCol = mix(skinLin, lashLin, crease * 0.90);
              diffuseColor.rgb = mix(diffuseColor.rgb, lidCol, lid);
            }
          }
          `
        );
      };
      mat.needsUpdate = true;
      return mat;
    };

    const rig = {
      model: null,
      mixer: null,
      idleAction: null,
      waveAction: null,
      waveWeight: 0,
      wasWaving: false,
      restQuats: [],
      hipsBone: null,
      hipsRestPos: new THREE.Vector3(),
      armViewerL: null,
      armViewerR: null,
    };

    const loader = new GLTFLoader();
    (async () => {
      try {
        await MeshoptDecoder.ready;
        if (disposed) return;
        loader.setMeshoptDecoder(MeshoptDecoder);
        loader.load(
          "/gremlins/base-gremlin.glb",
          (gltf) => {
            if (disposed) return;
            const model = gltf.scene;
            model.updateMatrixWorld(true);

            model.traverse((obj) => {
              if ((obj.isSkinnedMesh || obj.isMesh) && obj.material) {
                if (obj.isSkinnedMesh && obj.skeleton?.bones?.length > 0) {
                  const mBind = new THREE.Matrix4().multiplyMatrices(
                    obj.skeleton.bones[0].matrixWorld,
                    obj.skeleton.boneInverses[0]
                  );
                  bodyUniforms.uBindToGremlin.value.copy(mBind);
                  bodyUniforms.uGremlinToBind.value.copy(mBind).invert();
                  bodyUniforms.uBindNormalMat.value.getNormalMatrix(mBind);
                  bodyUniforms.uInvBindNormalMat.value
                    .copy(bodyUniforms.uBindNormalMat.value)
                    .invert();
                  obj.frustumCulled = false;
                }
                obj.material = configureSkinnedMaterial(obj.material);
              }
            });

            rig.model = model;
            rig.armViewerL = model.getObjectByName("mixamorigRightArm");
            rig.armViewerR = model.getObjectByName("mixamorigLeftArm");

            if (gltf.animations?.length > 0) {
              const mixer = new THREE.AnimationMixer(model);
              const idleClip = gltf.animations.find((a) => a.name === "IdleRest");
              const waveClip =
                gltf.animations.find((a) => a.name === "Waving") || gltf.animations[0];

              if (idleClip) {
                const ia = mixer.clipAction(idleClip);
                ia.setLoop(THREE.LoopRepeat, Infinity);
                ia.setEffectiveWeight(1);
                ia.play();
                rig.idleAction = ia;
              }
              if (waveClip) {
                const wa = mixer.clipAction(waveClip);
                wa.setLoop(THREE.LoopRepeat, Infinity);
                wa.timeScale = 1.12;
                wa.setEffectiveWeight(0);
                wa.play();
                rig.waveAction = wa;
              }
              mixer.update(0.001);
              rig.mixer = mixer;

              // Snapshot exact IdleRest bone transforms so procedural offsets never accumulate across frames
              rig.restQuats = [];
              model.traverse((obj) => {
                if (obj.isBone) {
                  rig.restQuats.push({ bone: obj, quat: obj.quaternion.clone() });
                }
              });
              rig.hipsBone = model.getObjectByName("mixamorigHips");
              if (rig.hipsBone) {
                rig.hipsRestPos.copy(rig.hipsBone.position);
              }
            }

            rootGroup.add(model);
            setLoaded(true);
          },
          undefined,
          (err) => {
            console.error("Failed to load Base Gremlin GLB:", err);
          }
        );
      } catch (err) {
        console.error("MeshoptDecoder init error:", err);
      }
    })();

    const springs = {
      posY: { val: 0, vel: 0 },
      rotX: { val: 0, vel: 0 },
      rotY: { val: 0, vel: 0 },
      rotZ: { val: 0, vel: 0 },
      scale: { val: 0.12, vel: 0 },
      earL: { val: 0, vel: 0 },
      earR: { val: 0, vel: 0 },
      armLX: { val: 0, vel: 0 },
      armLZ: { val: 0, vel: 0 },
      armRX: { val: 0, vel: 0 },
      armRZ: { val: 0, vel: 0 },
    };

    let lastNow = performance.now();

    const tick = (now) => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);

      const dt = Math.min((now - lastNow) * 0.001, 0.05);
      lastNow = now;
      const t = now * 0.001;
      const s = stateRef.current;
      const anim = s.animation;

      const breathPhase = Math.sin(t * 2.1);
      const cursorIdleSec = (now - s.lastCursorMoveAt) * 0.001;
      const autoLookWeight = THREE.MathUtils.clamp((cursorIdleSec - 1.2) * 0.6, 0, 1);
      const curiousYaw = Math.sin(t * 0.55) * 0.16 + Math.sin(t * 1.15) * 0.06;
      const curiousPitch = Math.sin(t * 0.82) * 0.06 - 0.02;

      let tPosY = (breathPhase * 0.5 + 0.5) * 0.012;
      let tRotX = THREE.MathUtils.lerp(
        THREE.MathUtils.clamp(-s.lookAt.y * 0.14, -0.16, 0.16),
        curiousPitch,
        autoLookWeight * 0.65
      );
      let tRotY = THREE.MathUtils.lerp(
        THREE.MathUtils.clamp(s.lookAt.x * 0.4, -0.46, 0.46),
        curiousYaw,
        autoLookWeight * 0.72
      );
      let tRotZ = Math.sin(t * 1.05) * 0.03;
      let tScale = 1;
      let tBreath = breathPhase;
      let tEarL = Math.sin(t * 1.6) * 0.03;
      let tEarR = Math.sin(t * 1.6 + 0.5) * 0.03;
      let tArmLX = 0, tArmLZ = -0.02 * breathPhase;
      let tArmRX = 0, tArmRZ = 0.02 * breathPhase;

      const earMoment = t % 3.8;
      if (anim === "idle" && earMoment < 0.48) {
        const w = Math.sin((earMoment / 0.48) * Math.PI * 2) * 0.14;
        tEarL += w;
        tEarR += Math.floor(t / 3.8) % 2 === 0 ? w * 0.8 : -w * 0.5;
      }
      const idleHopCycle = t % 7.5;
      if (anim === "idle" && idleHopCycle > 5.8 && idleHopCycle < 6.22) {
        const p = (idleHopCycle - 5.8) / 0.42;
        tPosY += Math.sin(p * Math.PI) * 0.034;
        tEarL += 0.11;
        tEarR += 0.11;
        tArmLZ = -0.18;
        tArmRZ = 0.18;
      }

      let posStiff = 240;
      let posDamp = 22;
      let rotStiff = 200;
      let rotDamp = 21;

      const isWaving = anim === "wave" || anim === "entering";

      if (anim === "entering") {
        const age = (now - s.enteredAt) * 0.001;
        tScale = 1;
        tPosY = age < 0.42 ? Math.sin((age / 0.42) * Math.PI) * 0.075 : 0.008;
        tRotX = 0;
        tRotY = 0;
        tRotZ = 0;
        tEarL = 0.12 + Math.sin(t * 6.5) * 0.05;
        tEarR = 0.12 - Math.sin(t * 6.5) * 0.05;
        tArmLX = 0; tArmLZ = 0;
        tArmRX = 0; tArmRZ = 0;
        posStiff = 280;
        posDamp = 20;
      } else if (anim === "wave") {
        // Driven directly by Mixamo "Waving" skeletal clip via AnimationMixer
        tPosY = 0.006;
        tRotX = 0;
        tRotY = 0;
        tRotZ = 0;
        tEarL = 0.10 + Math.sin(t * 6.5) * 0.05;
        tEarR = 0.10 - Math.sin(t * 6.5) * 0.05;
        tArmLX = 0; tArmLZ = 0;
        tArmRX = 0; tArmRZ = 0;
      } else if (anim === "concussed") {
        // Dizzy — kept as before
        const age = (now - s.concussedAt) * 0.001;
        if (age > 2.8) {
          tRotY = Math.sin(t * 24.0) * 0.34;
          tRotZ = Math.cos(t * 22.0) * 0.14;
          tEarL = Math.sin(t * 24.0) * 0.22;
          tEarR = -Math.sin(t * 24.0) * 0.22;
          tPosY = 0.015;
        } else {
          tPosY = 0.015 + Math.sin(t * 4.2) * 0.012;
          tRotZ = Math.sin(t * 4.4) * 0.26;
          tRotX = 0.10 + Math.cos(t * 4.4) * 0.16;
          tRotY = Math.sin(t * 2.6) * 0.45;
          tEarL = -0.20 + Math.sin(t * 5.2) * 0.12;
          tEarR = -0.18 - Math.sin(t * 5.2) * 0.12;
          tArmLX = -0.2;
          tArmRX = 0.1;
          tArmLZ = -0.32;
          tArmRZ = 0.28;
          tBreath = Math.sin(t * 3.6) * 1.1;
        }
        rotStiff = 170;
        rotDamp = 15;
      } else if (anim === "tourHop") {
        // Hop — kept as before
        const hop = Math.abs(Math.sin(t * 7.2));
        tPosY = hop * 0.12;
        tRotZ = THREE.MathUtils.clamp(-s.velocityX * 0.018, -0.22, 0.22);
        tRotX = 0.08 + hop * 0.05;
        tEarL = hop * 0.16;
        tEarR = hop * 0.16;
        tArmLX = -0.20;
        tArmRX = -0.20;
        tArmLZ = -(0.18 + hop * 0.45);
        tArmRZ = 0.18 + hop * 0.45;
      } else if (anim === "sleeping") {
        // Snooze — kept as before
        const snoozeBreath = Math.sin(t * 1.45);
        tBreath = snoozeBreath * 1.8;
        tPosY = -0.015 + (snoozeBreath * 0.5 + 0.5) * 0.014;
        tRotX = 0.24 + snoozeBreath * 0.045;
        tRotY = Math.sin(t * 0.65) * 0.04;
        tRotZ = 0.11;
        tEarL = -0.24;
        tEarR = -0.24;
        tArmLX = -0.08;
        tArmRX = -0.08;
        rotStiff = 120;
        rotDamp = 20;
      }

      stepSpring(springs.posY, tPosY, posStiff, posDamp, dt);
      stepSpring(springs.rotX, tRotX, rotStiff, rotDamp, dt);
      stepSpring(springs.rotY, tRotY, rotStiff, rotDamp, dt);
      stepSpring(springs.rotZ, tRotZ, rotStiff, rotDamp, dt);
      stepSpring(springs.scale, tScale, 260, 24, dt);
      stepSpring(springs.earL, tEarL, 280, 21, dt);
      stepSpring(springs.earR, tEarR, 280, 21, dt);
      stepSpring(springs.armLX, tArmLX, 260, 20, dt);
      stepSpring(springs.armLZ, tArmLZ, 260, 19, dt);
      stepSpring(springs.armRX, tArmRX, 260, 20, dt);
      stepSpring(springs.armRZ, tArmRZ, 260, 19, dt);

      // Update Mixamo skeletal AnimationMixer (crossfade IdleRest <-> Waving)
      if (rig.mixer && rig.model) {
        // Always reset bones to clean IdleRest baseline before mixer / procedural offsets
        for (let i = 0; i < rig.restQuats.length; i++) {
          const entry = rig.restQuats[i];
          entry.bone.quaternion.copy(entry.quat);
        }
        if (rig.hipsBone) {
          rig.hipsBone.position.copy(rig.hipsRestPos);
        }

        if (isWaving && !rig.wasWaving && rig.waveAction) {
          rig.waveAction.reset();
          rig.waveAction.setLoop(THREE.LoopRepeat, Infinity);
          rig.waveAction.timeScale = 1.12;
          rig.waveAction.time = 0.38;
          rig.waveAction.play();
        }
        rig.wasWaving = isWaving;

        const targetW = isWaving ? 1 : 0;
        rig.waveWeight += (targetW - rig.waveWeight) * Math.min(1, dt * 10);
        if (rig.waveWeight < 0.001 && targetW === 0) rig.waveWeight = 0;
        if (rig.waveWeight > 0.999 && targetW === 1) rig.waveWeight = 1;

        if (rig.waveWeight > 0) {
          if (rig.idleAction) rig.idleAction.setEffectiveWeight(1 - rig.waveWeight);
          if (rig.waveAction) rig.waveAction.setEffectiveWeight(rig.waveWeight);
          rig.mixer.update(Math.max(dt, 0.0001));
        }

        const procW = 1 - rig.waveWeight;
        if (procW > 0.001) {
          applyModelSpaceEuler(
            rig.model,
            rig.armViewerL,
            springs.armLX.val * procW,
            0,
            springs.armLZ.val * procW
          );
          applyModelSpaceEuler(
            rig.model,
            rig.armViewerR,
            springs.armRX.val * procW,
            0,
            springs.armRZ.val * procW
          );
        }
      }

      rootGroup.position.y = springs.posY.val;
      rootGroup.rotation.set(springs.rotX.val, springs.rotY.val, springs.rotZ.val);
      rootGroup.scale.setScalar(springs.scale.val);

      const airFactor = THREE.MathUtils.clamp(1 - springs.posY.val * 3.5, 0.45, 1);
      shadowDisc.scale.setScalar(airFactor * springs.scale.val);
      shadowMat.opacity = airFactor * 0.9;

      const [blinkL, blinkR] = computeBlinks(t, anim);
      bodyUniforms.uBreath.value = tBreath;
      bodyUniforms.uBlinkL.value = blinkL;
      bodyUniforms.uBlinkR.value = blinkR;
      bodyUniforms.uEarL.value = springs.earL.val;
      bodyUniforms.uEarR.value = springs.earR.val;

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.dispose();
      envRT.dispose();
      pmrem.dispose();
      shadowTex.dispose();
      shadowMat.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [size]);

  return (
    <div
      ref={containerRef}
      style={{ width: size, height: size }}
      className={`relative select-none ${
        loaded ? "opacity-100" : "opacity-0"
      } transition-opacity duration-300 ${className}`}
    />
  );
}
