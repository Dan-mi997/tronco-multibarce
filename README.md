# 05 — Web App Interattiva (Dialoghi a Scelta Multipla + Voce Reale di Barce)

Applicazione web statica al 100% (`HTML + CSS + ES Modules Three.js + Web Audio`, zero server e zero API esterne) per esplorare il **Tronco MultiBarce** in 3D, ascoltare la **voce reale di Barce** registrata per ciascun volto e scegliere i rami di dialogo tra i 10 personaggi scolpiti e la Campanella.

## Struttura

- `index.html` — UI desktop e mobile (`viewport-fit=cover`, HUD compatta a icone su smartphone con contatore `#visited-badge`, pannello dialoghi con barra sequenza `Salta alle scelte ▸` e pulsanti scelta multipla)
- `css/style.css` — Tema scuro caldo da bosco/museo, `100dvh`, modalità mobile (`split`, `mobile-chat-expanded`, `mobile-3d-expanded`), pulsanti scelta tattili (`.choice-btn`, `.choice-btn.jump-face`)
- `js/main.js` — Motore dialoghi ramificati sequenziali a più battute, salti diretti tra volti vicini (`jump_to_face`), tracciamento volti visitati, reazioni Campanella e caricamento automatico delle clip presenti in `data/audio_manifest.json`
- `js/audio.js` — `AudioPlayer` Web Audio con cache `AudioBuffer`, sintonizzazione `AnalyserNode` sull'onda vocale reale di Barce per il lip-sync e campanella sintetica (`playBellChime`)
- `js/animator.js` — Motore procedurale sulle Shape Keys (Rig v3 `16-SK/volto`: respiro globale, micro-movimenti `head_turn`/`head_tilt`, FACS derivati, battito ciglia asincrono, lip-sync reattivo alla voce reale e oscillazione `face_05_ring`)
- `js/scene3d.js` — Renderer Three.js PBR (`PCFSoftShadowMap`, `RoomEnvironment` IBL, pedana museale, particelle dorate, transizioni camera + luce/esposizione, raycasting ellittico touch-friendly e segnaposti 2D)
- `assets/tronco_animated.glb` — Modello 3D riggato v3 (`15.78 MiB`, `16,541,360` byte)
- `data/dialogues.json`, `data/faces_catalog.json`, `data/audio_manifest.json` — Alberi di dialogo, geometrie volti e indice delle clip `.mp3` pronte
- `audio/face_01..11/` — Clip audio sincronizzate da `04_dialogues/audio/` tramite `scripts/09_sync_and_serve_webapp.py`
- `.nojekyll`, `avvia_webapp.bat`, `pubblica_su_github.bat` & [PUBBLICA_SITO.md](PUBBLICA_SITO.md) — Supporto GitHub Pages, avvio locale e pubblicazione online con 1 click

---

## Provare in Locale

1. **Doppio click** su `05_web_app/avvia_webapp.bat` oppure da PowerShell:
   ```powershell
   & 'C:\Users\Daniele\AppData\Local\Programs\Python\Python313\python.exe' 'G:\Il mio Drive\PROGETTI\TRONCO MULTIBARCE\scripts\09_sync_and_serve_webapp.py' --port 8780 --open
   ```
2. Apri `http://127.0.0.1:8780/`.
3. Per aggiornare dialoghi o aggiungere nuovi file `.mp3` registrati da Barce, inserisci gli audio in `04_dialogues/audio/face_XX/`, esegui `08_validate_and_export_script.py` e poi `09_sync_and_serve_webapp.py`.

---

## Sito Pubblico Online & Aggiornamenti

- **Sito Live (GitHub Pages)**: `https://dan-mi997.github.io/tronco-multibarce/`
- **Repository Pubblico**: `https://github.com/Dan-mi997/tronco-multibarce`
- Quando riscrivi le frasi in `04_dialogues/dialogues.json` o aggiungi i `.mp3` di Barce in `04_dialogues/audio/`, fai **doppio click su `05_web_app/pubblica_su_github.bat`** per aggiornare automaticamente anche il sito pubblico. Vedi anche [PUBBLICA_SITO.md](PUBBLICA_SITO.md).
