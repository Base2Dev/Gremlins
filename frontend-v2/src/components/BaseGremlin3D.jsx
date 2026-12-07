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
  if (anim === "grabbed" || anim === "hoverZone") {
    const rare = t % 6.2;
    const b = rare < 0.14 ? Math.sin((rare / 0.14) * Math.PI) : 0;
    return [b, b];
  }
  if (anim === "wave") {
    const w = t % 2.1;
    if (w < 0.18) {
      const b = Math.sin((w / 0.18) * Math.PI) * 0.92;
      return [b, b];
    }
    return [0.18, 0.18];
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

/**
 * Real-time Three.js 3D Base Gremlin companion.
 *
 * Loads the 3-node articulated /gremlins/base-gremlin.glb (Body, ArmL, ArmR):
 * - Left & right arms attach to real Three.js shoulder pivot groups
 *   (+/-0.305, 0.515, 0.055) for clean solid waving, pointing, and holding
 *   without vertex stretching.
 * - Body mesh de-quantizes into calibrated world Gremlin meters inside the
 *   shader for blinking/snooze/dizzy eyelids, chest breathing, outer ear perks,
 *   and suspended foot kicks.
 */
export default function BaseGremlin3D({
  animation = "idle",
  size = 136,
  velocityX = 0,
  velocityY = 0,
  lookAt = { x: 0, y: 0 },
  explainSide = 0, // -1 (look left) | 0 | +1 (look right)
  className = "",
}) {
  const containerRef = useRef(null);
  const stateRef = useRef({
    animation,
    velocityX,
    velocityY,
    lookAt,
    explainSide,
    enteredAt: performance.now(),
    droppedAt: 0,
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
      if (animation === "dropped") s.droppedAt = performance.now();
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
    s.velocityY = velocityY;
    s.lookAt = lookAt;
    s.explainSide = explainSide;
  }, [animation, velocityX, velocityY, lookAt, explainSide]);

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

    // Real 3D shoulder pivot groups for rigid ArmL / ArmR articulation
    const shoulderL = new THREE.Group();
    shoulderL.position.set(-0.305, 0.515, 0.055);
    const shoulderR = new THREE.Group();
    shoulderR.position.set(0.305, 0.515, 0.055);
    rootGroup.add(shoulderL);
    rootGroup.add(shoulderR);

    const bodyUniforms = {
      uMeshOffset: { value: new THREE.Vector3(0.00024, 0.53467, -0.05763) },
      uMeshScale: { value: new THREE.Vector3(0.53461, 0.53461, 0.53461) },
      uBreath: { value: 0 },
      uBlinkL: { value: 0 },
      uBlinkR: { value: 0 },
      uEarL: { value: 0 },
      uEarR: { value: 0 },
      uLegL: { value: 0 },
      uLegR: { value: 0 },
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

    const configureBodyMaterial = (baseMat) => {
      // Clone material for Body so ArmL/ArmR keep clean untransformed shader without eyelid/breath overlap
      const mat = baseMat.clone();
      styleSharedMaterial(mat);
      styleSharedMaterial(baseMat);
      mat.customProgramCacheKey = () => "gremlin-body-v3";

      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, bodyUniforms);

        shader.vertexShader =
          `
          uniform vec3 uMeshOffset;
          uniform vec3 uMeshScale;
          uniform float uBreath;
          uniform float uEarL;
          uniform float uEarR;
          uniform float uLegL;
          uniform float uLegR;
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
          vec3 gnPos = position * uMeshScale + uMeshOffset;
          float nEarBand = smoothstep(0.70, 0.76, gnPos.y) * (1.0 - smoothstep(0.90, 0.96, gnPos.y));
          float nEarL = smoothstep(-0.285, -0.33, gnPos.x) * nEarBand;
          float nEarR = smoothstep(0.285, 0.33, gnPos.x) * nEarBand;
          float nLegL = smoothstep(-0.03, -0.09, gnPos.x) * (1.0 - smoothstep(0.13, 0.19, gnPos.y));
          float nLegR = smoothstep(0.03, 0.09, gnPos.x) * (1.0 - smoothstep(0.13, 0.19, gnPos.y));

          objectNormal.xy = rot2dBody(objectNormal.xy, -uEarL * nEarL + uEarR * nEarR);
          objectNormal.yz = rot2dBody(objectNormal.yz, uLegL * nLegL + uLegR * nLegR);
          `
        );

        shader.vertexShader = shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
          #include <begin_vertex>
          vec3 gPos = position * uMeshScale + uMeshOffset;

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

          // 3. Lower feet kick while suspended
          float wLegL = smoothstep(-0.03, -0.09, gPos.x) * (1.0 - smoothstep(0.13, 0.19, gPos.y));
          float wLegR = smoothstep(0.03, 0.09, gPos.x) * (1.0 - smoothstep(0.13, 0.19, gPos.y));
          if (wLegL > 0.001 && abs(uLegL) > 0.001) {
            vec2 p = gPos.yz - vec2(0.18, 0.0);
            gPos.yz = vec2(0.18, 0.0) + rot2dBody(p, uLegL * wLegL);
          }
          if (wLegR > 0.001 && abs(uLegR) > 0.001) {
            vec2 p = gPos.yz - vec2(0.18, 0.0);
            gPos.yz = vec2(0.18, 0.0) + rot2dBody(p, uLegR * wLegR);
          }

          vGremlinPos = gPos;
          transformed = (gPos - uMeshOffset) / max(uMeshScale, vec3(0.0001));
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

            const bodyMesh = model.getObjectByName("Body");
            const armLMesh = model.getObjectByName("ArmL");
            const armRMesh = model.getObjectByName("ArmR");

            model.traverse((obj) => {
              if (obj.isMesh && obj.material) {
                if (obj === bodyMesh || !bodyMesh) {
                  bodyUniforms.uMeshOffset.value.copy(obj.position);
                  bodyUniforms.uMeshScale.value.copy(obj.scale);
                  obj.material = configureBodyMaterial(obj.material);
                } else {
                  styleSharedMaterial(obj.material);
                }
              }
            });

            rootGroup.add(model);
            if (armLMesh) shoulderL.attach(armLMesh);
            if (armRMesh) shoulderR.attach(armRMesh);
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
      armLY: { val: 0, vel: 0 },
      armLZ: { val: 0, vel: 0 },
      armRX: { val: 0, vel: 0 },
      armRY: { val: 0, vel: 0 },
      armRZ: { val: 0, vel: 0 },
      legL: { val: 0, vel: 0 },
      legR: { val: 0, vel: 0 },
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
      let tArmLX = 0, tArmLY = 0, tArmLZ = -0.02 * breathPhase;
      let tArmRX = 0, tArmRY = 0, tArmRZ = 0.02 * breathPhase;
      let tLegL = 0;
      let tLegR = 0;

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

      if (anim === "entering") {
        const age = (now - s.enteredAt) * 0.001;
        tScale = 1;
        tPosY = age < 0.42 ? Math.sin((age / 0.42) * Math.PI) * 0.08 : 0.01;
        tEarL = 0.16;
        tEarR = 0.16;
        tArmRX = -0.26;
        tArmRY = 0.18;
        tArmRZ = 1.85 + Math.sin(t * 10.0) * 0.35;
        posStiff = 280;
        posDamp = 20;
      } else if (anim === "grabbed") {
        const leanZ = THREE.MathUtils.clamp(-s.velocityX * 0.028, -0.46, 0.46);
        const pitchX = THREE.MathUtils.clamp(s.velocityY * 0.016, -0.24, 0.24);
        const idleSway = Math.sin(t * 2.8) * 0.09;
        tPosY = 0.11 + Math.sin(t * 2.8) * 0.016;
        tScale = 1.04;
        tRotZ = leanZ + idleSway;
        tRotX = 0.10 + pitchX + Math.cos(t * 2.2) * 0.04;
        tRotY = leanZ * 0.5 + Math.sin(t * 1.9) * 0.09;
        tEarL = -0.15;
        tEarR = -0.15;
        tArmLX = -0.32;
        tArmRX = -0.32;
        tArmLZ = -0.46 - Math.sin(t * 5.4) * 0.14;
        tArmRZ = 0.46 + Math.sin(t * 5.4) * 0.14;
        tLegL = Math.sin(t * 7.8) * 0.24;
        tLegR = -Math.sin(t * 7.8) * 0.24;
        tBreath = breathPhase * 0.6;
        posStiff = 340;
        posDamp = 30;
        rotStiff = 280;
        rotDamp = 22;
      } else if (anim === "concussed") {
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
      } else if (anim === "hoverZone") {
        tPosY = 0.085 + Math.abs(Math.sin(t * 5.6)) * 0.022;
        tScale = 1.04;
        tRotX = 0.19;
        tRotY = Math.sin(t * 4.0) * 0.08;
        tRotZ = 0;
        tEarL = 0.2 + Math.sin(t * 10.0) * 0.06;
        tEarR = 0.2 + Math.cos(t * 10.0) * 0.06;
        tArmLX = -0.32;
        tArmRX = -0.32;
        tArmLZ = -0.42;
        tArmRZ = 0.42;
        rotStiff = 260;
        rotDamp = 24;
      } else if (anim === "dropped") {
        const age = (now - s.droppedAt) * 0.001;
        const bounce = age < 0.26 ? Math.sin((age / 0.26) * Math.PI) * 0.024 : 0;
        tPosY = bounce;
        tScale = 1;
        tRotX = age < 0.24 ? Math.sin((age / 0.24) * Math.PI) * 0.11 : 0;
        tRotZ = 0;
        tEarL = 0.12 * Math.exp(-age * 6.0);
        tEarR = 0.12 * Math.exp(-age * 6.0);
        posStiff = 360;
        posDamp = 30;
        rotStiff = 280;
        rotDamp = 26;
      } else if (anim === "explaining") {
        // Distinct animated teaching pose with pointing gesture toward highlighted card
        const dir = s.explainSide === 0 ? -1 : s.explainSide;
        tRotY = dir * 0.42 + Math.sin(t * 2.6) * 0.05;
        tRotX = 0.06 + Math.sin(t * 5.4) * 0.075;
        tRotZ = dir * -0.055 + Math.sin(t * 3.1) * 0.025;
        tPosY = Math.max(0, Math.sin(t * 5.4) * 0.016);
        tEarL = 0.14 + Math.sin(t * 5.4) * 0.06;
        tEarR = 0.14 + Math.cos(t * 5.4) * 0.06;
        if (dir < 0) {
          tArmLX = -0.45;
          tArmLY = -0.15;
          tArmLZ = -1.08 - Math.sin(t * 6.2) * 0.24;
          tArmRX = -0.12;
          tArmRZ = 0.12;
        } else {
          tArmRX = -0.45;
          tArmRY = 0.15;
          tArmRZ = 1.08 + Math.sin(t * 6.2) * 0.24;
          tArmLX = -0.12;
          tArmLZ = -0.12;
        }
      } else if (anim === "tourHop") {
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
      } else if (anim === "wave" || anim === "happy") {
        // Real 3D right arm lifted high beside cheek and waving briskly
        tPosY = 0.008 + Math.sin(t * 4.2) * 0.008;
        tRotZ = -0.06 + Math.sin(t * 4.2) * 0.03;
        tRotY = -0.16 + Math.sin(t * 2.6) * 0.06;
        tRotX = -0.04;
        tEarL = 0.12 + Math.sin(t * 8.5) * 0.06;
        tEarR = 0.12 - Math.sin(t * 8.5) * 0.06;
        tArmRX = -0.26;
        tArmRY = 0.18;
        tArmRZ = 1.92 + Math.sin(t * 8.8) * 0.36;
        tArmLZ = -0.06;
      } else if (anim === "sleeping") {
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
      stepSpring(springs.armLY, tArmLY, 260, 20, dt);
      stepSpring(springs.armLZ, tArmLZ, 260, 19, dt);
      stepSpring(springs.armRX, tArmRX, 260, 20, dt);
      stepSpring(springs.armRY, tArmRY, 260, 20, dt);
      stepSpring(springs.armRZ, tArmRZ, 260, 19, dt);
      stepSpring(springs.legL, tLegL, 260, 20, dt);
      stepSpring(springs.legR, tLegR, 260, 20, dt);

      rootGroup.position.y = springs.posY.val;
      rootGroup.rotation.set(springs.rotX.val, springs.rotY.val, springs.rotZ.val);
      rootGroup.scale.setScalar(springs.scale.val);

      shoulderL.rotation.set(springs.armLX.val, springs.armLY.val, springs.armLZ.val);
      shoulderR.rotation.set(springs.armRX.val, springs.armRY.val, springs.armRZ.val);

      const airFactor = THREE.MathUtils.clamp(1 - springs.posY.val * 3.5, 0.45, 1);
      shadowDisc.scale.setScalar(airFactor * springs.scale.val);
      shadowMat.opacity = airFactor * 0.9;

      const [blinkL, blinkR] = computeBlinks(t, anim);
      bodyUniforms.uBreath.value = tBreath;
      bodyUniforms.uBlinkL.value = blinkL;
      bodyUniforms.uBlinkR.value = blinkR;
      bodyUniforms.uEarL.value = springs.earL.val;
      bodyUniforms.uEarR.value = springs.earR.val;
      bodyUniforms.uLegL.value = springs.legL.val;
      bodyUniforms.uLegR.value = springs.legR.val;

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
