import { playBellChime, AudioPlayer } from "./audio.js";
import { TrunkAnimator } from "./animator.js";
import { TrunkScene } from "./scene3d.js";

const EMO_LABELS_IT = {
  sad: "malinconico",
  grumpy: "brontolone",
  pessimistic: "disilluso",
  refined: "elegante",
  tired: "esausto",
  angry: "furibondo",
  rebellious: "ribelle",
  excited: "esaltato",
  pained: "sofferente",
  wise: "saggio",
  amused: "divertito",
  surprised: "sorpreso",
  neutral: "sereno",
};

const AUDIO_ALT_EXTS = [".mp3", ".ogg", ".m4a", ".wav", ".webm"];
const KEY_MODEL_STYLE = "multibarce_model_style";
const MODEL_STYLES = {
  carved: { label: "Intagliato", url: "./assets/tronco_animated.glb" },
  arcane: { label: "Arcane", url: "./assets/tronco_animated_arcane.glb" },
};

const els = {
  app: document.getElementById("app"),
  viewport: document.getElementById("canvas-container"),
  hotspotLayer: document.getElementById("hotspot-layer"),
  dock: document.getElementById("character-dock"),
  loadingOverlay: document.getElementById("loading-overlay"),
  loadingStatus: document.getElementById("loading-status"),
  loadingBar: document.getElementById("loading-bar"),
  toast: document.getElementById("toast"),

  btnPins: document.getElementById("btn-toggle-pins"),
  btnToggleStyle: document.getElementById("btn-toggle-style"),
  btnAudio: document.getElementById("btn-toggle-audio"),
  btnResetCam: document.getElementById("btn-reset-cam"),
  btnRingBell: document.getElementById("btn-ring-bell"),
  visitedLabel: document.getElementById("visited-label"),
  visitedShort: document.getElementById("visited-short"),

  charAvatar: document.getElementById("char-avatar"),
  charName: document.getElementById("char-name"),
  charIdPill: document.getElementById("char-id-pill"),
  charSubtitle: document.getElementById("char-subtitle"),
  charPosText: document.getElementById("char-position-text"),
  speakingBadge: document.getElementById("speaking-indicator"),
  speakingLabel: document.getElementById("speaking-label"),
  btnMobileSheet: document.getElementById("btn-mobile-sheet"),
  btnToggleBio: document.getElementById("btn-toggle-bio"),
  btnRestartDialogue: document.getElementById("btn-restart-dialogue"),
  bioDrawer: document.getElementById("char-bio-drawer"),
  bioText: document.getElementById("char-bio-text"),
  traitsList: document.getElementById("char-traits"),
  neighborsBox: document.getElementById("char-neighbors-box"),

  dialogueLog: document.getElementById("dialogue-log"),
  seqBar: document.getElementById("seq-bar"),
  seqStatus: document.getElementById("seq-status"),
  btnSkipLine: document.getElementById("btn-skip-line"),
  choicesBox: document.getElementById("choices-box"),
};

let dialoguesData = null;
let catalogData = null;
let charById = new Map();
let bellProp = null;
let audioManifestSet = new Set();

let scene3d = null;
let animator = new TrunkAnimator();
let audio = new AudioPlayer();

let activeFaceId = null;
let currentStyleKey = "carved";
let isSwitchingStyle = false;
let bellReactionCursor = 0;
let pinsVisible = true;
let mobileSheetMode = "split"; // "split" | "chat" | "3d"
let dialogueToken = 0;
let activeSkipResolver = null;
const visitedFaces = new Set();
const logsByFace = new Map(); // faceId -> [{ kind, author, text, emotion, color, lineObj }]
const lastNodeByFace = new Map(); // faceId -> nodeId

let toastTimer = null;
function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.classList.toggle("error", isError);
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 3000);
}

function updateStyleButtonUI(loadingPct = null) {
  if (!els.btnToggleStyle) return;
  const info = MODEL_STYLES[currentStyleKey] || MODEL_STYLES.carved;
  const isArcane = currentStyleKey === "arcane";
  els.btnToggleStyle.classList.toggle("arcane", isArcane);
  els.btnToggleStyle.disabled = Boolean(isSwitchingStyle);

  const labelEl = els.btnToggleStyle.querySelector(".btn-label");
  if (!labelEl) return;
  if (loadingPct !== null) {
    const nextKey = currentStyleKey === "carved" ? "arcane" : "carved";
    const nextLabel = MODEL_STYLES[nextKey]?.label || "Stile";
    labelEl.textContent = `${nextLabel} ${loadingPct}%...`;
  } else {
    labelEl.textContent = `Stile: ${info.label}`;
  }
}

async function switchModelStyle(nextKey) {
  if (isSwitchingStyle || !MODEL_STYLES[nextKey] || !scene3d) return;
  if (nextKey === currentStyleKey && scene3d.activeStyleKey === nextKey) return;

  isSwitchingStyle = true;
  const target = MODEL_STYLES[nextKey];
  const needsDownload = !scene3d.modelCache.has(nextKey);

  if (needsDownload) {
    updateStyleButtonUI(0);
    showToast(`Caricamento stile ${target.label} (~16 MB)...`);
  } else {
    updateStyleButtonUI();
  }

  try {
    const newRoot = await scene3d.setStyleModel(nextKey, target.url, (ratio) => {
      if (needsDownload) {
        updateStyleButtonUI(Math.min(99, Math.round(ratio * 100)));
      }
    });
    currentStyleKey = nextKey;
    localStorage.setItem(KEY_MODEL_STYLE, currentStyleKey);
    animator.bindRoot(newRoot, dialoguesData.characters, { preserveState: true });
    showToast(`Stile ${target.label} attivo!`);
  } catch (err) {
    console.error("Errore cambio stile 3D:", err);
    showToast(`Impossibile caricare lo stile ${target.label}.`, true);
  } finally {
    isSwitchingStyle = false;
    updateStyleButtonUI();
  }
}

function setMobileSheetMode(mode) {
  mobileSheetMode = mode;
  els.app.classList.toggle("mobile-chat-expanded", mode === "chat");
  els.app.classList.toggle("mobile-3d-expanded", mode === "3d");
  if (els.btnMobileSheet) {
    els.btnMobileSheet.textContent = mode === "chat" ? "▾" : mode === "3d" ? "⇕" : "▴";
    els.btnMobileSheet.title =
      mode === "chat"
        ? "Mostra più vista 3D"
        : mode === "3d"
          ? "Torna a vista bilanciata"
          : "Espandi dialoghi a schermo";
  }
  requestAnimationFrame(() => scene3d?.resize());
}

function updateAudioButtonUI() {
  els.btnAudio.classList.toggle("active", audio.enabled);
  const iconEl = els.btnAudio.querySelector(".btn-icon");
  const labelEl = els.btnAudio.querySelector(".btn-label");
  if (audio.enabled) {
    if (iconEl) iconEl.textContent = "🔊";
    if (labelEl) labelEl.textContent = "Audio: ON";
  } else {
    if (iconEl) iconEl.textContent = "🔇";
    if (labelEl) labelEl.textContent = "Audio: OFF";
  }
}

function updateVisitedBadge() {
  const total = dialoguesData?.characters?.length || 10;
  const count = visitedFaces.size;
  els.visitedLabel.textContent = `${count}/${total} volti`;
  if (els.visitedShort) els.visitedShort.textContent = `${count}/${total}`;
}

function setSpeakingUI(active, name = "") {
  els.speakingBadge.classList.toggle("hidden", !active);
  if (active && name) {
    els.speakingLabel.textContent = `${name} sta parlando...`;
  }
}

function resolveAvailableAudioPath(relPath) {
  if (!relPath) return null;
  if (audioManifestSet.has(relPath)) return relPath;
  const stem = relPath.replace(/\.[^.]+$/, "");
  for (const ext of AUDIO_ALT_EXTS) {
    const candidate = `${stem}${ext}`;
    if (audioManifestSet.has(candidate)) return candidate;
  }
  return null;
}

function cancelActiveSequence() {
  dialogueToken += 1;
  if (activeSkipResolver) {
    const fn = activeSkipResolver;
    activeSkipResolver = null;
    fn("cancelled");
  }
  animator.stopSpeaking();
  audio.stop();
  setSpeakingUI(false);
  els.seqBar.classList.add("hidden");
}

function renderDock() {
  els.dock.innerHTML = "";
  for (const ch of dialoguesData.characters) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `dock-pill${ch.id === activeFaceId ? " active" : ""}${visitedFaces.has(ch.id) ? " visited" : ""}`;
    btn.dataset.faceId = ch.id;
    btn.style.setProperty("--pill-color", ch.ui_accent_color || "#d8a85a");
    btn.innerHTML = `<span class="dock-dot"></span><span>${ch.name}</span>`;
    btn.addEventListener("click", () => {
      audio.unlockAudio();
      handleSelectElement(ch.id);
    });
    els.dock.appendChild(btn);
  }

  if (bellProp) {
    const bellBtn = document.createElement("button");
    bellBtn.type = "button";
    bellBtn.className = "dock-pill";
    bellBtn.style.setProperty("--pill-color", "#67d4f2");
    bellBtn.innerHTML = `<span class="dock-dot"></span><span>🔔 ${bellProp.name}</span>`;
    bellBtn.addEventListener("click", () => {
      audio.unlockAudio();
      handleRingBell();
    });
    els.dock.appendChild(bellBtn);
  }
}

function updateDockState() {
  els.dock.querySelectorAll(".dock-pill").forEach((pill) => {
    const fid = pill.dataset.faceId;
    pill.classList.toggle("active", fid === activeFaceId);
    if (fid) pill.classList.toggle("visited", visitedFaces.has(fid));
  });
}

function appendLogEntry(faceId, msgObj, scroll = true) {
  const list = logsByFace.get(faceId) || [];
  list.push(msgObj);
  logsByFace.set(faceId, list);
  if (faceId === activeFaceId) {
    renderDialogueLog(faceId, scroll);
  }
}

function renderWelcomeState() {
  cancelActiveSequence();
  els.dialogueLog.innerHTML = "";
  const welcome = document.createElement("div");
  welcome.className = "msg event";
  welcome.innerHTML = `
    <div class="msg-meta"><span class="msg-author">🪵 Il Tronco MultiBarce</span></div>
    <div>${dialoguesData.world_lore.trunk_concept} Clicca qualsiasi volto direttamente sul legno in 3D, scegli una personalità qui sotto oppure suona la <strong>🔔 Campanella</strong>!</div>
  `;
  els.dialogueLog.appendChild(welcome);

  els.choicesBox.innerHTML = "";
  const picks = [
    { id: "face_09", label: "✨ Inizia da Barce entusiasta (cima fronte)" },
    { id: "face_04", label: "🎩 Entra nella nicchia di Barce elegante" },
    { id: "face_07", label: "🔥 Risveglia Barce incazzato (base)" },
    { id: "face_11", label: "🧭 Chiedi un consiglio a Barce saggio (retro)" },
  ];
  for (const pk of picks) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "choice-btn jump-face";
    btn.innerHTML = `<span>${pk.label}</span><span class="choice-arrow">↪</span>`;
    btn.addEventListener("click", () => {
      audio.unlockAudio();
      handleSelectElement(pk.id);
    });
    els.choicesBox.appendChild(btn);
  }
}

function renderDialogueLog(faceId, scroll = true) {
  const list = logsByFace.get(faceId) || [];
  els.dialogueLog.innerHTML = "";

  for (const m of list) {
    const div = document.createElement("div");
    div.className = `msg ${m.kind}`;
    if (m.color) div.style.setProperty("--msg-accent", m.color);

    if (m.kind === "user") {
      div.innerHTML = `
        <div class="msg-meta"><span class="msg-author">Tu</span></div>
        <div></div>
      `;
      div.children[1].textContent = m.text;
    } else if (m.kind === "event") {
      div.textContent = m.text;
    } else {
      const emoIt = m.emotion ? EMO_LABELS_IT[m.emotion] || m.emotion : "";
      const emoHtml = emoIt ? `<span class="emo-pill">${emoIt}</span>` : "";
      const hasClip = Boolean(resolveAvailableAudioPath(m.lineObj?.audio));
      const clipStatusHtml = hasClip
        ? `<button class="btn-speak-msg" type="button" title="Riascolta la voce di Barce">🔊</button>`
        : `<span class="audio-missing-pill" title="Clip vocale di Barce non ancora caricata in audio/">🎙️ testo</span>`;

      div.innerHTML = `
        <div class="msg-meta">
          <span class="msg-author"></span>
          <span class="msg-right-tools">
            ${emoHtml}
            ${clipStatusHtml}
          </span>
        </div>
        <div></div>
      `;
      div.querySelector(".msg-author").textContent = m.author || "Barce";
      div.children[1].textContent = m.text;

      const speakBtn = div.querySelector(".btn-speak-msg");
      if (speakBtn && m.lineObj) {
        speakBtn.addEventListener("click", () => {
          const ch = charById.get(faceId);
          if (!ch) return;
          audio.unlockAudio();
          if (!audio.enabled) {
            audio.setEnabled(true);
            updateAudioButtonUI();
          }
          replaySingleLine(ch, m.lineObj);
        });
      }
    }

    els.dialogueLog.appendChild(div);
  }

  if (scroll) {
    els.dialogueLog.scrollTop = els.dialogueLog.scrollHeight;
  }
}

async function replaySingleLine(ch, lineObj) {
  const token = ++dialogueToken;
  if (activeSkipResolver) {
    const fn = activeSkipResolver;
    activeSkipResolver = null;
    fn("cancelled");
  }
  animator.stopSpeaking();
  audio.stop();

  await playLineWithLipSync(ch, lineObj, token);
}

async function playLineWithLipSync(ch, lineObj, expectedToken) {
  if (dialogueToken !== expectedToken) return "cancelled";

  animator.setExpression(ch.id, lineObj.expression, 18000);
  const availRel = resolveAvailableAudioPath(lineObj.audio);
  const fallbackMs = Math.min(5400, Math.max(1800, String(lineObj.text || "").length * 42));

  let audioPlayed = false;
  let waitDurationMs = fallbackMs;
  let resolveDone = null;
  const donePromise = new Promise((res) => {
    resolveDone = res;
  });

  const finishOnce = (reason = "ended") => {
    if (activeSkipResolver === finishOnce) {
      activeSkipResolver = null;
    }
    resolveDone?.(reason);
    resolveDone = null;
  };
  activeSkipResolver = finishOnce;

  let safetyTimer = null;

  if (audio.enabled && availRel) {
    const res = await audio.playAudioUrl(`./${availRel}`, {
      onStart: () => {
        if (dialogueToken === expectedToken) {
          setSpeakingUI(true, ch.name);
        }
      },
      onEnd: () => {
        if (dialogueToken === expectedToken) {
          animator.stopSpeaking();
          setSpeakingUI(false);
        }
        clearTimeout(safetyTimer);
        finishOnce("ended");
      },
    });

    if (dialogueToken !== expectedToken) {
      finishOnce("cancelled");
      return "cancelled";
    }

    if (res.played) {
      audioPlayed = true;
      waitDurationMs = res.durationMs;
      animator.startSpeaking(ch.id, lineObj.text, {
        expression: lineObj.expression,
        speechEnergy: lineObj.speech_energy ?? 0.72,
        durationMs: waitDurationMs,
      });
      safetyTimer = setTimeout(() => finishOnce("timeout"), waitDurationMs + 900);
    }
  }

  if (!audioPlayed) {
    setSpeakingUI(true, ch.name);
    animator.onStopSpeaking(() => {
      if (dialogueToken === expectedToken) setSpeakingUI(false);
    });
    animator.startSpeaking(ch.id, lineObj.text, {
      expression: lineObj.expression,
      speechEnergy: lineObj.speech_energy ?? 0.72,
      durationMs: fallbackMs,
    });
    safetyTimer = setTimeout(() => {
      if (dialogueToken === expectedToken) {
        animator.stopSpeaking();
        setSpeakingUI(false);
      }
      finishOnce("ended");
    }, fallbackMs);
  }

  const outcome = await donePromise;
  clearTimeout(safetyTimer);
  if (outcome === "skipped") {
    audio.stop();
    animator.stopSpeaking();
    setSpeakingUI(false);
  }
  return outcome;
}

function renderChoices(ch, choices = []) {
  els.choicesBox.innerHTML = "";
  const effective =
    choices && choices.length > 0
      ? choices
      : [{ label: "↺ Ricomincia il dialogo con " + ch.name, next: ch.dialogue.start }];

  for (const choice of effective) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isJump = Boolean(choice.jump_to_face);
    btn.className = `choice-btn${isJump ? " jump-face" : ""}`;
    btn.innerHTML = `<span></span><span class="choice-arrow">${isJump ? "↪" : "›"}</span>`;
    btn.querySelector("span").textContent = choice.label;
    btn.addEventListener("click", () => {
      audio.unlockAudio();
      appendLogEntry(ch.id, { kind: "user", text: choice.label });
      if (choice.jump_to_face) {
        handleSelectElement(choice.jump_to_face);
      } else if (choice.next) {
        playDialogueNode(ch, choice.next);
      }
    });
    els.choicesBox.appendChild(btn);
  }
}

async function playDialogueNode(ch, nodeId) {
  const node = ch?.dialogue?.nodes?.[nodeId];
  if (!node) return;

  lastNodeByFace.set(ch.id, nodeId);
  cancelActiveSequence();
  const myToken = dialogueToken;
  const lines = node.lines || [];

  els.choicesBox.innerHTML = "";

  for (let i = 0; i < lines.length; i++) {
    if (dialogueToken !== myToken) return;
    const ln = lines[i];

    els.seqBar.classList.remove("hidden");
    els.seqStatus.textContent =
      lines.length > 1 ? `Battuta ${i + 1} di ${lines.length}` : `${ch.name} sta parlando`;

    appendLogEntry(ch.id, {
      kind: "bot",
      author: ch.name,
      text: ln.text,
      emotion: ln.emotion,
      color: ch.ui_accent_color,
      lineObj: ln,
    });

    const outcome = await playLineWithLipSync(ch, ln, myToken);
    if (dialogueToken !== myToken) return;

    if (outcome === "skipped") {
      // Se l'utente salta, stampa subito eventuali battute successive del nodo e passa alle scelte
      for (let j = i + 1; j < lines.length; j++) {
        const rem = lines[j];
        appendLogEntry(ch.id, {
          kind: "bot",
          author: ch.name,
          text: rem.text,
          emotion: rem.emotion,
          color: ch.ui_accent_color,
          lineObj: rem,
        });
      }
      animator.setExpression(ch.id, lines[lines.length - 1].expression, 15000);
      break;
    }

    if (i < lines.length - 1) {
      await new Promise((res) => setTimeout(res, 360));
    }
  }

  if (dialogueToken !== myToken) return;
  els.seqBar.classList.add("hidden");
  renderChoices(ch, node.choices || []);
}

function selectFaceHeaderOnly(ch) {
  activeFaceId = ch.id;
  visitedFaces.add(ch.id);
  updateVisitedBadge();
  document.documentElement.style.setProperty("--accent", ch.ui_accent_color || "#d8a85a");

  els.charAvatar.textContent = `#${ch.id.replace("face_", "")}`;
  els.charName.textContent = ch.name;
  els.charIdPill.textContent = ch.id;
  els.charSubtitle.textContent = `${ch.short_title} · ${ch.archetype}`;
  els.charPosText.textContent = `Quota ${ch.spatial_position.y_meters.toFixed(2)} m · ${ch.spatial_position.side}`;

  els.bioText.textContent = ch.bio_and_lore;
  els.traitsList.innerHTML = (ch.traits || [])
    .map((t) => `<span class="trait-tag">${t}</span>`)
    .join("");
  const nbrs = (ch.spatial_position.neighbors || []).slice(0, 4).join(" · ");
  els.neighborsBox.innerHTML = `<strong>Vicini sul tronco:</strong> ${nbrs}`;

  updateDockState();
  scene3d.focusElement(ch.id, 720);
  animator.setActiveFace(ch.id);
  animator.setExpression(ch.id, ch.default_expression, 0);
}

function handleSelectElement(elementId, { restart = false } = {}) {
  if (elementId === "face_05" || elementId === bellProp?.id) {
    handleRingBell();
    return;
  }
  const ch = charById.get(elementId);
  if (!ch) return;

  cancelActiveSequence();
  selectFaceHeaderOnly(ch);

  const existing = logsByFace.get(ch.id);
  if (restart || !existing || existing.length === 0) {
    logsByFace.set(ch.id, []);
    renderDialogueLog(ch.id, false);
    playDialogueNode(ch, ch.dialogue.start);
  } else {
    renderDialogueLog(ch.id, true);
    const resumeId = lastNodeByFace.get(ch.id) || ch.dialogue.start;
    const baseChoices = ch.dialogue.nodes[resumeId]?.choices || ch.dialogue.nodes[ch.dialogue.start]?.choices || [];
    const hasRestart = baseChoices.some((c) => c.next === ch.dialogue.start);
    const resumeChoices = hasRestart
      ? baseChoices
      : [...baseChoices, { label: `↺ Ricomincia dialogo con ${ch.name}`, next: ch.dialogue.start }];
    renderChoices(ch, resumeChoices);
  }
}

async function handleRingBell() {
  if (!bellProp) return;
  audio.unlockAudio();
  cancelActiveSequence();
  if (audio.enabled) {
    playBellChime(bellProp.sound_profile);
  }
  animator.triggerBellRing();

  const reactions = bellProp.ring_reactions || [];
  if (reactions.length === 0) return;
  const rx = reactions[bellReactionCursor % reactions.length];
  bellReactionCursor += 1;

  const responder = charById.get(rx.responder_id);
  if (!responder) return;

  selectFaceHeaderOnly(responder);
  if (!logsByFace.has(responder.id)) {
    logsByFace.set(responder.id, []);
  }
  renderDialogueLog(responder.id, true);

  appendLogEntry(responder.id, {
    kind: "event",
    text: "🔔 Hai suonato la Campanella sul fronte del tronco...",
  });

  const rxLine = {
    id: `bell_${responder.id}`,
    text: rx.text,
    audio: rx.audio,
    emotion: rx.emotion,
    expression: rx.expression,
    speech_energy: rx.speech_energy ?? 0.85,
  };

  appendLogEntry(responder.id, {
    kind: "bot",
    author: responder.name,
    text: rx.text,
    emotion: rx.emotion,
    color: responder.ui_accent_color,
    lineObj: rxLine,
  });

  const myToken = dialogueToken;
  els.seqBar.classList.remove("hidden");
  els.seqStatus.textContent = `Reazione di ${responder.name}`;
  els.choicesBox.innerHTML = "";

  await playLineWithLipSync(responder, rxLine, myToken);
  if (dialogueToken !== myToken) return;
  els.seqBar.classList.add("hidden");

  els.choicesBox.innerHTML = "";
  const optTalk = document.createElement("button");
  optTalk.type = "button";
  optTalk.className = "choice-btn";
  optTalk.innerHTML = `<span>Continua a parlare con ${responder.name}</span><span class="choice-arrow">›</span>`;
  optTalk.addEventListener("click", () => {
    audio.unlockAudio();
    playDialogueNode(responder, responder.dialogue.start);
  });

  const optBell = document.createElement("button");
  optBell.type = "button";
  optBell.className = "choice-btn jump-face";
  optBell.innerHTML = `<span>🔔 Rispondi suonando di nuovo la Campanella</span><span class="choice-arrow">↪</span>`;
  optBell.addEventListener("click", () => handleRingBell());

  els.choicesBox.append(optTalk, optBell);
}

function bindUIEvents() {
  els.btnPins.addEventListener("click", () => {
    pinsVisible = !pinsVisible;
    els.btnPins.classList.toggle("active", pinsVisible);
    scene3d.setPinsVisible(pinsVisible);
  });

  els.btnToggleStyle?.addEventListener("click", () => {
    const nextKey = currentStyleKey === "carved" ? "arcane" : "carved";
    switchModelStyle(nextKey);
  });

  els.btnAudio.addEventListener("click", () => {
    audio.unlockAudio();
    audio.setEnabled(!audio.enabled);
    if (!audio.enabled) {
      animator.stopSpeaking();
      setSpeakingUI(false);
    }
    updateAudioButtonUI();
    showToast(audio.enabled ? "Audio di Barce attivato." : "Audio disattivato (solo testo).");
  });

  els.btnResetCam.addEventListener("click", () => {
    cancelActiveSequence();
    activeFaceId = null;
    animator.setActiveFace(null);
    updateDockState();
    scene3d.resetCamera(700);
    document.documentElement.style.setProperty("--accent", "#d8a85a");
    els.charAvatar.textContent = "🪵";
    els.charName.textContent = "Seleziona un Barce";
    els.charIdPill.textContent = "totem";
    els.charSubtitle.textContent = "Clicca un volto sul tronco o usa la barra in basso";
    els.charPosText.textContent = "Esplora il tronco a 360°";
    els.bioDrawer.classList.add("hidden");
    renderWelcomeState();
  });

  els.btnRingBell.addEventListener("click", () => handleRingBell());

  els.btnMobileSheet?.addEventListener("click", () => {
    const next = mobileSheetMode === "split" ? "chat" : mobileSheetMode === "chat" ? "3d" : "split";
    setMobileSheetMode(next);
  });

  els.btnToggleBio.addEventListener("click", () => {
    if (!activeFaceId) return;
    els.bioDrawer.classList.toggle("hidden");
  });

  els.btnRestartDialogue.addEventListener("click", () => {
    if (!activeFaceId) return;
    audio.unlockAudio();
    handleSelectElement(activeFaceId, { restart: true });
    showToast("Dialogo ricominciato.");
  });

  els.btnSkipLine.addEventListener("click", () => {
    if (activeSkipResolver) {
      const fn = activeSkipResolver;
      activeSkipResolver = null;
      fn("skipped");
    }
  });

  // Scroll orizzontale fluido con la rotella su barra personaggi
  els.dock.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        els.dock.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

async function init() {
  try {
    els.loadingStatus.textContent = "Caricamento dialoghi e catalogo 3D...";
    const [dlgRes, catRes, manRes] = await Promise.all([
      fetch("./data/dialogues.json"),
      fetch("./data/faces_catalog.json"),
      fetch("./data/audio_manifest.json").catch(() => null),
    ]);
    if (!dlgRes.ok || !catRes.ok) {
      throw new Error("Impossibile caricare i file JSON dei dialoghi o del catalogo.");
    }
    dialoguesData = await dlgRes.json();
    catalogData = await catRes.json();

    if (manRes && manRes.ok) {
      const manJson = await manRes.json();
      audioManifestSet = new Set(Array.isArray(manJson.files) ? manJson.files : []);
    }

    for (const ch of dialoguesData.characters) charById.set(ch.id, ch);
    bellProp = (dialoguesData.interactive_props || [])[0] || null;

    const storedStyle = localStorage.getItem(KEY_MODEL_STYLE);
    currentStyleKey = storedStyle && MODEL_STYLES[storedStyle] ? storedStyle : "carved";

    updateStyleButtonUI();
    updateAudioButtonUI();
    updateVisitedBadge();
    renderDock();
    renderWelcomeState();

    scene3d = new TrunkScene({
      container: els.viewport,
      hotspotLayer: els.hotspotLayer,
      onSelectElement: (id) => {
        audio.unlockAudio();
        handleSelectElement(id);
      },
    });

    const colorMap = {};
    for (const ch of dialoguesData.characters) colorMap[ch.id] = ch.ui_accent_color;
    scene3d.registerCatalog(catalogData.faces, colorMap);

    const styleInfo = MODEL_STYLES[currentStyleKey];
    els.loadingStatus.textContent = `Download modello 3D (${styleInfo.label})...`;
    const modelRoot = await scene3d.loadModel(
      styleInfo.url,
      (ratio) => {
        const pct = Math.max(8, Math.round(ratio * 100));
        els.loadingBar.style.width = `${pct}%`;
        els.loadingStatus.textContent = `Caricamento modello ${styleInfo.label} (${pct}%)...`;
      },
      currentStyleKey
    );

    animator.bindRoot(modelRoot, dialoguesData.characters);
    animator.setAudioMetricsProvider(() => audio.getLiveAudioMetrics());
    bindUIEvents();
    els.loadingOverlay.classList.add("hidden");

    let lastMs = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      lastMs = now;
      animator.update(now, dt);
      scene3d.render(now, dt);
    };
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    els.loadingStatus.textContent = `Errore avvio Web App: ${err.message}`;
  }
}

init();
