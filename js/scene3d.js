import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const arrToVec3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function computeFaceFrameThree(face) {
  const lm = face.landmarks || {};
  const c = lm.center?.threejs ? arrToVec3(lm.center.threejs) : new THREE.Vector3(0, 1, 0.2);
  const upWorld = new THREE.Vector3(0, 1, 0);

  let refPt = c;
  if (lm.eye_viewer_left?.threejs && lm.eye_viewer_right?.threejs) {
    refPt = arrToVec3(lm.eye_viewer_left.threejs)
      .add(arrToVec3(lm.eye_viewer_right.threejs))
      .multiplyScalar(0.5);
  }
  const radRef = new THREE.Vector3(refPt.x, 0, refPt.z).normalize();
  if (radRef.lengthSq() < 1e-6) radRef.set(0, 0, 1);

  let F;
  if (lm.eye_viewer_left?.threejs && lm.eye_viewer_right?.threejs) {
    const rRaw = arrToVec3(lm.eye_viewer_right.threejs).sub(arrToVec3(lm.eye_viewer_left.threejs));
    const fEyes = new THREE.Vector3().crossVectors(upWorld, rRaw).normalize();
    if (fEyes.dot(radRef) < 0) fEyes.negate();
    F = fEyes.multiplyScalar(0.55).addScaledVector(radRef, 0.45).normalize();
  } else if (lm.mouth_left?.threejs && lm.mouth_right?.threejs) {
    const rRaw = arrToVec3(lm.mouth_right.threejs).sub(arrToVec3(lm.mouth_left.threejs));
    const fM = new THREE.Vector3().crossVectors(upWorld, rRaw).normalize();
    if (fM.dot(radRef) < 0) fM.negate();
    F = fM.multiplyScalar(0.55).addScaledVector(radRef, 0.45).normalize();
  } else {
    const nC = lm.center?.normal_threejs ? arrToVec3(lm.center.normal_threejs).normalize() : radRef.clone();
    F = nC.multiplyScalar(0.5).addScaledVector(radRef, 0.5).normalize();
    if (F.dot(radRef) < 0) F.copy(radRef);
  }

  const R_h = new THREE.Vector3().crossVectors(upWorld, F).normalize();
  const U_h = new THREE.Vector3().crossVectors(F, R_h).normalize();

  let R;
  let U;
  if (face.roll_deg !== null && face.roll_deg !== undefined) {
    const th = THREE.MathUtils.degToRad(Number(face.roll_deg));
    R = R_h.clone().multiplyScalar(Math.cos(th)).addScaledVector(U_h, -Math.sin(th)).normalize();
    U = R_h.clone().multiplyScalar(Math.sin(th)).addScaledVector(U_h, Math.cos(th)).normalize();
  } else {
    let rHint = null;
    if (lm.eye_viewer_left?.threejs && lm.eye_viewer_right?.threejs) {
      rHint = arrToVec3(lm.eye_viewer_right.threejs).sub(arrToVec3(lm.eye_viewer_left.threejs));
    } else if (lm.mouth_left?.threejs && lm.mouth_right?.threejs) {
      rHint = arrToVec3(lm.mouth_right.threejs).sub(arrToVec3(lm.mouth_left.threejs));
    }
    if (rHint) {
      const rProj = rHint.clone().addScaledVector(F, -rHint.dot(F));
      R = rProj.lengthSq() > 1e-8 ? rProj.normalize() : R_h.clone();
      if (R.dot(R_h) < 0) R.negate();
    } else {
      R = R_h.clone();
    }
    U = new THREE.Vector3().crossVectors(F, R).normalize();
    if (U.y < 0) {
      R.negate();
      U = new THREE.Vector3().crossVectors(F, R).normalize();
    }
  }
  return { R, U, F };
}

function makeSoftDustTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, "rgba(255, 224, 166, 0.95)");
  g.addColorStop(0.45, "rgba(226, 178, 98, 0.35)");
  g.addColorStop(1, "rgba(226, 178, 98, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class TrunkScene {
  constructor({ container, hotspotLayer, onSelectElement }) {
    this.container = container;
    this.hotspotLayer = hotspotLayer;
    this.onSelectElement = onSelectElement;
    this.isMobile = this._detectMobile();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d0f14);
    this.scene.fog = new THREE.FogExp2(0x0d0f14, 0.085);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.02, 30);
    this.defaultCamPos = new THREE.Vector3(0.12, 1.16, this.isMobile ? 2.85 : 2.55);
    this.defaultTarget = new THREE.Vector3(0.0, 1.02, 0.0);
    this.camera.position.copy(this.defaultCamPos);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.28;
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.screenSpacePanning = true;
    this.controls.target.copy(this.defaultTarget);
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 5.2;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.update();

    this.currentLightAngle = 35;
    this._setupLightingAndStage();

    this.trunkMeshes = [];
    this.modelCache = new Map(); // styleKey -> THREE.Group
    this.activeStyleKey = null;
    this.faceItems = []; // [{ face, centerVec, frame, rx, ry }]
    this.hotspotPins = []; // [{ id, el, worldPos, normal }]
    this.pinsVisible = true;
    this.selectedId = null;

    this.camAnim = null;
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this._pointerDown = null;
    this._tmpProj = new THREE.Vector3();
    this._tmpToCam = new THREE.Vector3();
    this._tmpDiff = new THREE.Vector3();
    this._tmpHitPt = new THREE.Vector3();
    this._shadowAnimFrame = 0;

    this._bindEvents();
    this.resize();
  }

  _detectMobile() {
    return window.innerWidth <= 860 || (navigator.maxTouchPoints > 0 && window.innerWidth <= 1024);
  }

  _setupLightingAndStage() {
    this.hemiLight = new THREE.HemisphereLight(0xf3eee6, 0x3a2d22, 0.36);
    this.scene.add(this.hemiLight);

    const shadowSz = this.isMobile ? 512 : 1024;
    this.keyLight = new THREE.DirectionalLight(0xfff2dd, 2.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(shadowSz, shadowSz);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 7.0;
    this.keyLight.shadow.camera.left = -0.68;
    this.keyLight.shadow.camera.right = 0.68;
    this.keyLight.shadow.camera.top = 1.3;
    this.keyLight.shadow.camera.bottom = -1.3;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.012;
    this.keyLight.target.position.set(0, 1.0, 0);
    this.scene.add(this.keyLight.target, this.keyLight);
    this._applyKeyLightAngle(this.currentLightAngle);

    this.fillLight = new THREE.DirectionalLight(0xb8d0f0, 0.45);
    this.fillLight.position.set(-2.5, 1.4, -1.8);
    this.scene.add(this.fillLight);

    // Luce morbida di servizio che valorizza il volto inquadrato (es. nicchia #04 / retro #11)
    this.faceLight = new THREE.PointLight(0xffe5c0, 0.0, 1.35, 2.0);
    this.scene.add(this.faceLight);

    // Pedana museale scura alla base Y = 0
    const plinthGeo = new THREE.CylinderGeometry(0.48, 0.55, 0.07, 48);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.86,
      metalness: 0.08,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -0.035, 0);
    plinth.receiveShadow = true;
    this.scene.add(plinth);

    const ringGeo = new THREE.RingGeometry(0.482, 0.492, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd8a85a,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.001, 0);
    this.scene.add(ring);

    // Particelle dorate ambientali leggere
    const count = this.isMobile ? 55 : 110;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.34 + Math.random() * 0.72;
      positions[i * 3] = Math.cos(ang) * rad;
      positions[i * 3 + 1] = 0.12 + Math.random() * 1.95;
      positions[i * 3 + 2] = Math.sin(ang) * rad;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const dustMat = new THREE.PointsMaterial({
      map: makeSoftDustTexture(),
      size: 0.022,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.scene.add(this.dustPoints);
  }

  _applyKeyLightAngle(deg) {
    const rad = THREE.MathUtils.degToRad(deg);
    const r = 3.2;
    this.keyLight.position.set(r * Math.sin(rad), 2.15, r * Math.cos(rad));
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.container);
    window.addEventListener("resize", () => this.resize());

    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      if (e.button === 0) {
        this._pointerDown = { x: e.clientX, y: e.clientY };
        this.camAnim = null;
      }
    });

    dom.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || this._pointerDown !== null) return;
      const match = this._raycastElementsAnalytic(e.clientX, e.clientY);
      dom.style.cursor = match ? "pointer" : "grab";
    });

    dom.addEventListener("pointerup", (e) => {
      if (e.button !== 0 || !this._pointerDown) {
        this._pointerDown = null;
        return;
      }
      const moved = Math.hypot(e.clientX - this._pointerDown.x, e.clientY - this._pointerDown.y);
      this._pointerDown = null;
      const tapThresh = e.pointerType === "touch" ? 12 : 6;
      if (moved >= tapThresh) return;

      const matched = this._raycastElementsAnalytic(e.clientX, e.clientY);
      if (matched) {
        this.onSelectElement?.(matched.face.id);
      }
    });
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.isMobile = this._detectMobile();
    this.defaultCamPos.z = this.isMobile ? 2.85 : 2.55;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _activateRoot(styleKey, root) {
    for (const [k, cached] of this.modelCache.entries()) {
      cached.visible = k === styleKey;
    }
    root.visible = true;
    this.activeStyleKey = styleKey;
    this.modelRoot = root;
    this.trunkMeshes = [];
    root.traverse((obj) => {
      if (obj.isMesh) {
        this.trunkMeshes.push(obj);
      }
    });
    this.renderer.shadowMap.needsUpdate = true;
    return root;
  }

  async setStyleModel(styleKey, url, onProgress) {
    if (this.modelCache.has(styleKey)) {
      const cached = this.modelCache.get(styleKey);
      return this._activateRoot(styleKey, cached);
    }

    const loader = new GLTFLoader();
    return new Promise((resolve, reject) => {
      loader.load(
        url,
        (gltf) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
              if (obj.material && obj.material.aoMap) {
                obj.material.aoMapIntensity = 0.9;
              }
            }
          });
          this.modelCache.set(styleKey, root);
          this.scene.add(root);
          resolve(this._activateRoot(styleKey, root));
        },
        (xhr) => {
          if (xhr.total > 0) {
            onProgress?.(clamp(xhr.loaded / xhr.total, 0, 1));
          }
        },
        (err) => reject(err)
      );
    });
  }

  async loadModel(url, onProgress, styleKey = "carved") {
    return this.setStyleModel(styleKey, url, onProgress);
  }

  registerCatalog(catalogFaces, colorById = {}) {
    this.faceItems = [];
    this.hotspotLayer.innerHTML = "";
    this.hotspotPins = [];

    for (const face of catalogFaces) {
      if (!face?.landmarks?.center?.threejs) continue;
      const centerVec = arrToVec3(face.landmarks.center.threejs);
      const frame = computeFaceFrameThree(face);
      const isProp = face.element_type === "prop_bell" || face.element_type === "prop_symbol";
      const rx = face.face_rx ?? face.face_radius ?? (isProp ? 0.055 : 0.09);
      const ry = face.face_ry ?? face.face_radius ?? (isProp ? 0.065 : 0.12);
      this.faceItems.push({ face, centerVec, frame, rx, ry, isProp });

      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "hotspot-pin";
      const color = colorById[face.id] || (isProp ? "#67d4f2" : "#d8a85a");
      pin.style.setProperty("--pin-color", color);
      pin.innerHTML = `<span class="pin-dot"></span><span>${face.label || face.id}</span>`;
      pin.addEventListener("pointerdown", (e) => e.stopPropagation());
      pin.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onSelectElement?.(face.id);
      });
      this.hotspotLayer.appendChild(pin);

      const pinYOffset = isProp ? ry * 0.9 : ry * 0.78;
      this.hotspotPins.push({
        id: face.id,
        el: pin,
        worldPos: centerVec.clone().addScaledVector(frame.F, 0.042).addScaledVector(frame.U, pinYOffset),
        normal: frame.F.clone(),
        lastX: NaN,
        lastY: NaN,
        hidden: false,
      });
    }
  }

  setPinsVisible(flag) {
    this.pinsVisible = Boolean(flag);
    this.hotspotLayer.classList.toggle("hidden", !this.pinsVisible);
  }

  setSelectedPin(faceId) {
    this.selectedId = faceId;
    for (const p of this.hotspotPins) {
      p.el.classList.toggle("active", p.id === faceId);
    }
  }

  focusElement(faceId, durationMs = 700) {
    const item = this.faceItems.find((it) => it.face.id === faceId);
    if (!item) return;
    this.setSelectedPin(faceId);

    const camMeta = item.face.camera;
    let toPos;
    let toTarget;
    if (camMeta?.threejs_pos && camMeta?.threejs_target) {
      toPos = arrToVec3(camMeta.threejs_pos);
      toTarget = arrToVec3(camMeta.threejs_target);
    } else {
      toTarget = item.centerVec.clone();
      toPos = item.centerVec.clone().addScaledVector(item.frame.F, 0.62);
    }

    const toLight = camMeta?.light_angle ?? this.currentLightAngle;
    const toExposure = camMeta?.exposure ?? 1.15;

    this._shadowAnimFrame = 0;
    this.camAnim = {
      startMs: performance.now(),
      duration: durationMs,
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      fromLight: this.currentLightAngle,
      toLight,
      fromExposure: this.renderer.toneMappingExposure,
      toExposure,
      fromFaceLightPos: this.faceLight.position.clone(),
      toFaceLightPos: item.centerVec.clone().addScaledVector(item.frame.F, 0.48).addScaledVector(item.frame.U, 0.12),
      fromFaceLightInt: this.faceLight.intensity,
      toFaceLightInt: item.isProp ? 0.25 : 0.42,
    };
  }

  resetCamera(durationMs = 650) {
    this.setSelectedPin(null);
    this._shadowAnimFrame = 0;
    this.camAnim = {
      startMs: performance.now(),
      duration: durationMs,
      fromPos: this.camera.position.clone(),
      toPos: this.defaultCamPos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: this.defaultTarget.clone(),
      fromLight: this.currentLightAngle,
      toLight: 35,
      fromExposure: this.renderer.toneMappingExposure,
      toExposure: 1.15,
      fromFaceLightPos: this.faceLight.position.clone(),
      toFaceLightPos: new THREE.Vector3(0, 1.2, 0.8),
      fromFaceLightInt: this.faceLight.intensity,
      toFaceLightInt: 0.0,
    };
  }

  _raycastElementsAnalytic(clientX, clientY) {
    if (this.faceItems.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const rayOrig = this.raycaster.ray.origin;
    const rayDir = this.raycaster.ray.direction;

    let best = null;
    let bestDist = Infinity;

    for (const item of this.faceItems) {
      const denom = rayDir.dot(item.frame.F);
      if (denom >= -0.08) continue;

      this._tmpDiff.copy(item.centerVec).sub(rayOrig);
      const t = this._tmpDiff.dot(item.frame.F) / denom;
      if (t <= 0.05 || t >= bestDist) continue;

      this._tmpHitPt.copy(rayOrig).addScaledVector(rayDir, t).sub(item.centerVec);
      const u = this._tmpHitPt.dot(item.frame.R);
      const v = this._tmpHitPt.dot(item.frame.U);
      const dEll = Math.hypot(
        u / Math.max(item.rx * 1.25, 0.035),
        v / Math.max(item.ry * 1.25, 0.035)
      );
      if (dEll <= 1.2) {
        bestDist = t;
        best = item;
      }
    }
    return best;
  }

  _updateHotspots() {
    if (!this.pinsVisible || this.hotspotPins.length === 0) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const proj = this._tmpProj;
    const toCam = this._tmpToCam;
    const yMin = this.isMobile ? 44 : 56;
    const yMax = this.isMobile ? h - 42 : h - 54;

    const hidePin = (p) => {
      if (!p.hidden) {
        p.hidden = true;
        p.el.classList.add("hidden-pin");
      }
    };

    for (const p of this.hotspotPins) {
      toCam.copy(this.camera.position).sub(p.worldPos).normalize();
      if (toCam.dot(p.normal) < 0.08) {
        hidePin(p);
        continue;
      }
      proj.copy(p.worldPos).project(this.camera);
      if (proj.z < -1 || proj.z > 1) {
        hidePin(p);
        continue;
      }
      const x = (proj.x * 0.5 + 0.5) * w;
      const y = (-proj.y * 0.5 + 0.5) * h;
      if (x < 18 || x > w - 18 || y < yMin || y > yMax) {
        hidePin(p);
        continue;
      }
      if (p.hidden) {
        p.hidden = false;
        p.el.classList.remove("hidden-pin");
      }
      if (Number.isNaN(p.lastX) || Math.abs(x - p.lastX) >= 0.4 || Math.abs(y - p.lastY) >= 0.4) {
        p.lastX = x;
        p.lastY = y;
        p.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    }
  }

  render(nowMs, dtSec) {
    if (this.camAnim) {
      const a = this.camAnim;
      const t = Math.min(1, (nowMs - a.startMs) / a.duration);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      this.camera.position.lerpVectors(a.fromPos, a.toPos, ease);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, ease);

      const deltaAng = ((a.toLight - a.fromLight + 540) % 360) - 180;
      this.currentLightAngle = (a.fromLight + deltaAng * ease + 360) % 360;
      this._applyKeyLightAngle(this.currentLightAngle);

      this.renderer.toneMappingExposure = a.fromExposure + (a.toExposure - a.fromExposure) * ease;
      this.faceLight.position.lerpVectors(a.fromFaceLightPos, a.toFaceLightPos, ease);
      this.faceLight.intensity = a.fromFaceLightInt + (a.toFaceLightInt - a.fromFaceLightInt) * ease;

      this._shadowAnimFrame += 1;
      if (this._shadowAnimFrame % 3 === 0 || t >= 1) {
        this.renderer.shadowMap.needsUpdate = true;
      }

      if (t >= 1) this.camAnim = null;
    }

    if (this.dustPoints) {
      this.dustPoints.rotation.y += dtSec * 0.035;
    }

    this.controls.update();
    this._updateHotspots();
    this.renderer.render(this.scene, this.camera);
  }
}
