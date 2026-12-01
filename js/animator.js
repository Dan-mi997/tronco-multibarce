// Motore di animazione procedurale delle Shape Keys (Rig v2 / Rig v3 16-SK) di tronco_animated.glb

const EXPR_KEYS = ["mood_pos", "mood_neg", "brow_up", "squint", "head_nod"];
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const clampSigned = (v) => Math.max(-1, Math.min(1, Number(v) || 0));

export class TrunkAnimator {
  constructor() {
    this.meshes = [];
    this.morphNames = new Set();
    this.faceIds = [];
    this.currentWeights = new Map();
    this.idleExpressions = new Map(); // faceId -> { expression, revertAtMs, baseExpression }

    this.speakingFaceId = null;
    this.speakStartMs = 0;
    this.speakEndMs = 0;
    this.speechEnergy = 0.7;
    this.lastWordPulseMs = 0;
    this.talkExpr = null;

    this.bellStartMs = -1;
    this.activeFaceId = null;
    this._onStopCallbacks = [];
    this._audioMetricsProvider = null;
  }

  setActiveFace(faceId) {
    this.activeFaceId = faceId || null;
  }

  setAudioMetricsProvider(fn) {
    this._audioMetricsProvider = typeof fn === "function" ? fn : null;
  }

  bindRoot(root, characters = [], { preserveState = false } = {}) {
    this.meshes = [];
    this.morphNames.clear();
    if (!preserveState) {
      this.currentWeights.clear();
    }

    root.traverse((obj) => {
      if (obj.isMesh && obj.morphTargetDictionary && obj.morphTargetInfluences) {
        this.meshes.push(obj);
        for (const [name, idx] of Object.entries(obj.morphTargetDictionary)) {
          this.morphNames.add(name);
          if (preserveState && this.currentWeights.has(name)) {
            obj.morphTargetInfluences[idx] = this.currentWeights.get(name);
          } else if (!this.currentWeights.has(name)) {
            this.currentWeights.set(name, 0);
          }
        }
      }
    });

    const ids = new Set();
    for (const ch of characters) {
      ids.add(ch.id);
      if (!preserveState || !this.idleExpressions.has(ch.id)) {
        const base = this._normalizeExpr(ch.default_expression);
        this.idleExpressions.set(ch.id, {
          baseExpression: base,
          activeExpression: { ...base },
          revertAtMs: 0,
        });
      }
    }
    this.faceIds = Array.from(ids);
  }

  _normalizeExpr(expr = {}) {
    return {
      mood_pos: clamp01(expr.mood_pos),
      mood_neg: clamp01(expr.mood_neg),
      brow_up: clamp01(expr.brow_up),
      squint: clamp01(expr.squint),
      head_nod: clamp01(expr.head_nod),
    };
  }

  setExpression(faceId, expr, holdMs = 12000) {
    const slot = this.idleExpressions.get(faceId);
    if (!slot) return;
    slot.activeExpression = this._normalizeExpr(expr);
    slot.revertAtMs = holdMs > 0 ? performance.now() + holdMs : 0;
  }

  startSpeaking(faceId, text, options = {}) {
    const now = performance.now();
    this.speakingFaceId = faceId;
    this.speakStartMs = now;
    const estMs = Math.max(1500, Math.min(9500, String(text || "").length * 50));
    this.speakEndMs = options.durationMs ? now + options.durationMs : now + estMs;
    this.speechEnergy = Math.max(0.25, Math.min(1.0, Number(options.speechEnergy ?? 0.72)));

    if (options.expression) {
      this.setExpression(faceId, options.expression, 14000);
      this.talkExpr = this._normalizeExpr(options.expression);
    } else {
      const slot = this.idleExpressions.get(faceId);
      this.talkExpr = slot ? { ...slot.activeExpression } : this._normalizeExpr();
    }
  }

  pulseWord() {
    this.lastWordPulseMs = performance.now();
    if (this.speakingFaceId) {
      this.speakEndMs = Math.max(this.speakEndMs, this.lastWordPulseMs + 900);
    }
  }

  stopSpeaking() {
    if (!this.speakingFaceId) return;
    this.speakingFaceId = null;
    this.talkExpr = null;
    for (const cb of this._onStopCallbacks.splice(0)) cb();
  }

  onStopSpeaking(cb) {
    this._onStopCallbacks.push(cb);
  }

  triggerBellRing() {
    this.bellStartMs = performance.now();
  }

  _setImmediate(name, val) {
    for (const mesh of this.meshes) {
      const idx = mesh.morphTargetDictionary[name];
      if (idx !== undefined) {
        mesh.morphTargetInfluences[idx] = val;
      }
    }
  }

  update(nowMs, dtSec) {
    if (this.meshes.length === 0) return;
    const tSec = nowMs * 0.001;
    const targets = new Map();
    for (const name of this.morphNames) targets.set(name, 0);

    // 1. Respiro globale continuo del tronco
    targets.set("trunk_idle_breath", 0.35 * (0.5 + 0.5 * Math.sin(tSec * 1.1)));

    // 2. Stato idle + battito ciglia asincrono + micro-movimento testa & FACS v3:
    // limita i target attivi al volto inquadrato/parlante per tenere fluido il vertex shader WebGL
    this.faceIds.forEach((fid, idx) => {
      const isFocused = !this.activeFaceId || this.activeFaceId === fid || this.speakingFaceId === fid;
      if (!isFocused) return;

      const period = 3.5 + idx * 0.85;
      const phase = (tSec + idx * 1.37) % period;
      const blink = phase < 0.22 ? Math.sin((phase / 0.22) * Math.PI) : 0;
      if (this.activeFaceId || blink > 0.002) {
        targets.set(`${fid}_blink`, blink);
      }

      if (!this.activeFaceId && this.speakingFaceId !== fid) {
        // In vista panoramica riduce al minimo i morph attivi (solo respiro + battito ciglia sfasato)
        return;
      }

      // Micro-orientamento organico della testa in idle (valori firmati [-1, 1])
      const idlePhase = tSec * 0.42 + idx * 1.91;
      targets.set(
        `${fid}_head_turn`,
        clampSigned(0.11 * Math.sin(idlePhase) + 0.05 * Math.sin(idlePhase * 2.13))
      );
      targets.set(
        `${fid}_head_tilt`,
        clampSigned(0.09 * Math.cos(idlePhase * 0.87) + 0.04 * Math.sin(idlePhase * 1.73))
      );

      const slot = this.idleExpressions.get(fid);
      if (slot) {
        if (slot.revertAtMs > 0 && nowMs > slot.revertAtMs && this.speakingFaceId !== fid) {
          slot.activeExpression = { ...slot.baseExpression };
          slot.revertAtMs = 0;
        }
        const expr = slot.activeExpression;
        for (const k of EXPR_KEYS) {
          targets.set(`${fid}_${k}`, expr[k] || 0);
        }

        // Derivazione FACS Rig v3 dai pesi espressivi standard
        if (expr.mood_neg > 0.25 && expr.squint > 0.25) {
          targets.set(`${fid}_brow_furrow`, clamp01(0.45 * expr.mood_neg + 0.55 * expr.squint));
          targets.set(`${fid}_nose_scrunch`, clamp01(0.42 * (expr.mood_neg + expr.squint - 0.5)));
        } else if (expr.mood_neg > 0.25 && expr.squint <= 0.25) {
          targets.set(
            `${fid}_brow_inner_up`,
            clamp01(0.75 * expr.mood_neg * (1 - 0.4 * expr.brow_up))
          );
        }
        if (expr.brow_up > 0.55) {
          targets.set(`${fid}_eye_wide`, clamp01(((expr.brow_up - 0.55) / 0.45) * 0.65));
        }
      }
    });

    // 3. Animazione parlato: reattiva all'audio reale Web Audio o oscillatore multi-visema (v3)
    if (this.speakingFaceId) {
      const audioMetrics = this._audioMetricsProvider ? this._audioMetricsProvider() : null;
      if (audioMetrics?.active) {
        this.speakEndMs = Math.max(this.speakEndMs, nowMs + 350);
      }

      if (nowMs >= this.speakEndMs) {
        this.stopSpeaking();
      } else {
        const fid = this.speakingFaceId;
        const e = this.speechEnergy;
        let mouthOpen = 0;
        let mouthWide = 0;
        let mouthFunnel = 0;
        let mouthClose = 0;

        if (audioMetrics?.active) {
          const audioWide = clamp01(audioMetrics.wide || 0);
          mouthOpen = clamp01(((audioMetrics.rms - 0.015) / 0.16) * (0.75 + 0.35 * e));
          mouthWide = clamp01(mouthOpen * (0.28 + 0.65 * audioWide));
          mouthFunnel = clamp01(mouthOpen * 0.72 * (1 - audioWide));
          mouthClose = mouthOpen < 0.1 ? clamp01(((0.1 - mouthOpen) / 0.1) * 0.5) : 0;

          if (this.talkExpr) {
            const browDyn = clamp01(this.talkExpr.brow_up + 0.22 * mouthOpen);
            const nodDyn = clamp01(
              this.talkExpr.head_nod + 0.25 * mouthOpen * (0.5 + 0.5 * Math.sin(tSec * 2.4))
            );
            targets.set(`${fid}_brow_up`, browDyn);
            targets.set(`${fid}_head_nod`, nodDyn);
          }
        } else {
          const wordBoost = nowMs - this.lastWordPulseMs < 260 ? 1.15 : 1.0;
          const pause = Math.max(0, Math.min(1, Math.sin(tSec * 2.1 + 0.4) + 0.72));
          const syllA = Math.abs(Math.sin(tSec * 7.4) * 0.58 + Math.sin(tSec * 13.7) * 0.42);
          const syllE = Math.abs(Math.cos(tSec * 6.1 + 0.9) * 0.55 + Math.sin(tSec * 11.3) * 0.45);
          const syllO = Math.abs(Math.sin(tSec * 5.3 + 1.8) * 0.6 + Math.cos(tSec * 10.1) * 0.4);
          const bilabialPulse = Math.max(0, Math.sin(tSec * 8.9 + 0.7) - 0.84) / 0.16;

          mouthClose = clamp01(
            Math.max(pause < 0.28 ? ((0.28 - pause) / 0.28) * 0.55 : 0, bilabialPulse * 0.65 * pause)
          );
          const openAtten = 1 - 0.85 * mouthClose;

          mouthOpen = clamp01((0.12 + 0.84 * e * wordBoost * syllA) * pause * openAtten);
          mouthWide = clamp01(
            (0.06 + 0.68 * e * syllE * (1.0 - 0.45 * syllA)) * pause * openAtten
          );
          mouthFunnel = clamp01(
            (0.05 + 0.62 * e * syllO * (1.0 - 0.5 * syllE)) * pause * openAtten
          );

          if (this.talkExpr) {
            const browDyn = clamp01(
              this.talkExpr.brow_up + 0.18 * e * (0.5 + 0.5 * Math.sin(tSec * 2.7)) * pause
            );
            const nodDyn = clamp01(
              this.talkExpr.head_nod + 0.28 * e * (0.5 + 0.5 * Math.sin(tSec * 2.2)) * pause
            );
            targets.set(`${fid}_brow_up`, browDyn);
            targets.set(`${fid}_head_nod`, nodDyn);
          }
        }

        targets.set(`${fid}_mouth_open`, mouthOpen);
        targets.set(`${fid}_mouth_wide`, mouthWide);
        targets.set(`${fid}_mouth_funnel`, mouthFunnel);
        targets.set(`${fid}_mouth_close`, mouthClose);

        // Espressività testa su 3 assi durante il parlato (valori firmati [-1, 1])
        targets.set(
          `${fid}_head_turn`,
          clampSigned(0.32 * e * Math.sin(tSec * 1.45 + 0.6) + 0.14 * mouthOpen * Math.sin(tSec * 3.1))
        );
        targets.set(
          `${fid}_head_tilt`,
          clampSigned(0.24 * e * Math.sin(tSec * 1.15 + 1.4) + 0.1 * (mouthWide - mouthFunnel))
        );
      }
    }

    // 4. Campanella pendolare smorzata
    if (this.bellStartMs >= 0) {
      const elapsed = (nowMs - this.bellStartMs) * 0.001;
      if (elapsed > 1.9) {
        this.bellStartMs = -1;
      } else {
        const swing = Math.exp(-3.0 * elapsed) * Math.sin(24.0 * elapsed);
        targets.set("face_05_ring", swing);
      }
    }

    // Smoothing esponenziale verso tutti i target + dirty write e snap a zero
    const alphaFast = 1 - Math.exp(-20 * dtSec);
    const alphaSlow = 1 - Math.exp(-5.5 * dtSec);

    for (const name of this.morphNames) {
      const cur = this.currentWeights.get(name) || 0;
      const tgt = targets.get(name) || 0;
      const isFast =
        name.endsWith("_mouth_open") ||
        name.endsWith("_mouth_wide") ||
        name.endsWith("_mouth_funnel") ||
        name.endsWith("_mouth_close") ||
        name.endsWith("_blink") ||
        name === "face_05_ring";
      const rawNext = cur + (tgt - cur) * (isFast ? alphaFast : alphaSlow);
      const next = Math.abs(rawNext) < 0.0015 && tgt === 0 ? 0 : rawNext;
      if (Math.abs(next - cur) > 1e-5 || (next === 0 && cur !== 0)) {
        this.currentWeights.set(name, next);
        this._setImmediate(name, next);
      }
    }
  }
}
