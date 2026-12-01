// Gestione audio Web Audio (Campanella + riproduzione clip reali di Barce con AnalyserNode)

const KEY_AUDIO_ENABLED = "multibarce_audio_enabled";

let sharedAudioCtx = null;

export function getSharedAudioContext() {
  if (typeof window === "undefined") return null;
  if (!sharedAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function playBellChime(soundProfile = null) {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const freqs = soundProfile?.partials_hz || [880, 1320, 2110, 2940];
    const gains = [0.22, 0.14, 0.08, 0.04];
    const decay = Number(soundProfile?.decay_sec || 1.4);

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const dur = Math.max(0.35, decay * Math.pow(0.7, idx));
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(gains[idx] ?? 0.04, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    });
  } catch (err) {
    console.warn("Audio Campanella non disponibile:", err);
  }
}

export class AudioPlayer {
  constructor() {
    // Attivo di default finché l'utente non lo disattiva esplicitamente
    const stored = localStorage.getItem(KEY_AUDIO_ENABLED);
    this.enabled = stored === null ? true : stored === "1";

    this.bufferCache = new Map(); // url -> AudioBuffer
    this._currentSource = null;
    this._analyser = null;
    this._timeData = null;
    this._freqData = null;
    this._activePlaying = false;
    this._playToken = 0;
  }

  unlockAudio() {
    const ctx = getSharedAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    localStorage.setItem(KEY_AUDIO_ENABLED, this.enabled ? "1" : "0");
    if (!this.enabled) {
      this.stop();
    }
  }

  stop() {
    this._playToken += 1;
    this._activePlaying = false;

    if (this._currentSource) {
      try {
        this._currentSource.onended = null;
        this._currentSource.stop();
        this._currentSource.disconnect();
      } catch {
        // source già arrestato
      }
      this._currentSource = null;
    }
    this._analyser = null;
  }

  async _loadAudioBuffer(url) {
    if (this.bufferCache.has(url)) {
      return this.bufferCache.get(url);
    }
    const ctx = getSharedAudioContext();
    if (!ctx) return null;

    const res = await fetch(url);
    if (!res.ok) return null;

    const arrayBuf = await res.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    if (this.bufferCache.size >= 120) {
      const firstKey = this.bufferCache.keys().next().value;
      if (firstKey) this.bufferCache.delete(firstKey);
    }
    this.bufferCache.set(url, audioBuf);
    return audioBuf;
  }

  async playAudioUrl(url, callbacks = {}) {
    if (!this.enabled || !url) {
      return { played: false, missing: false, durationMs: 0 };
    }
    this.stop();
    const myToken = this._playToken;
    const ctx = getSharedAudioContext();
    if (!ctx) {
      return { played: false, missing: true, durationMs: 0 };
    }
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    if (this._playToken !== myToken) {
      return { played: false, cancelled: true, durationMs: 0 };
    }

    let audioBuf = null;
    try {
      audioBuf = await this._loadAudioBuffer(url);
    } catch (err) {
      console.warn(`Impossibile decodificare audio ${url}:`, err);
      return { played: false, missing: true, durationMs: 0 };
    }

    if (!audioBuf) {
      return { played: false, missing: true, durationMs: 0 };
    }
    if (this._playToken !== myToken || !this.enabled) {
      return { played: false, cancelled: true, durationMs: 0 };
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuf;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.55;
    this._timeData = new Uint8Array(analyser.fftSize);
    this._freqData = new Uint8Array(analyser.frequencyBinCount);

    source.connect(analyser);
    analyser.connect(ctx.destination);

    this._currentSource = source;
    this._analyser = analyser;
    this._activePlaying = true;

    const durationMs = Math.max(400, Math.round(audioBuf.duration * 1000));

    source.onended = () => {
      if (this._playToken !== myToken) return;
      this._activePlaying = false;
      this._currentSource = null;
      this._analyser = null;
      callbacks.onEnd?.();
    };

    callbacks.onStart?.(durationMs);
    source.start(0);
    return { played: true, missing: false, durationMs };
  }

  getLiveAudioMetrics() {
    if (!this._activePlaying || !this._analyser || !this._timeData || !this._freqData) {
      return { active: false, rms: 0, wide: 0 };
    }
    this._analyser.getByteTimeDomainData(this._timeData);
    this._analyser.getByteFrequencyData(this._freqData);

    let sumSq = 0;
    for (let i = 0; i < this._timeData.length; i++) {
      const s = (this._timeData[i] - 128) / 128;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / this._timeData.length);

    let lowSum = 0;
    let hiSum = 0;
    for (let i = 3; i <= 15 && i < this._freqData.length; i++) lowSum += this._freqData[i];
    for (let i = 16; i <= 52 && i < this._freqData.length; i++) hiSum += this._freqData[i];
    const wide = Math.max(0, Math.min(1, (hiSum / Math.max(1, lowSum + hiSum)) * 1.45));

    return { active: true, rms, wide };
  }
}
