// Styles live in the isolated content-script world and are injected into the
// player's shadow root, so the host site's CSS cannot leak in (or out).
globalThis.__BUFFER_ROOM_CSS = String.raw`
:host {
  all: initial;
  display: block;
  position: absolute;
  inset: 0;
  z-index: 30;
  color-scheme: dark;
}
*, *::before, *::after { box-sizing: border-box; }
.br-app {
  --paper: #f1e7d6;
  --muted: rgba(241, 231, 214, 0.62);
  --dim: rgba(241, 231, 214, 0.4);
  --line: rgba(241, 231, 214, 0.14);
  --orange: #ff5b2c;
  --gold: #f0b23f;
  --green: #b8cf9e;
  --red: #df5c3e;
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: clamp(12px, 1.4vw, 20px);
  overflow: hidden;
  color: var(--paper);
  background:
    radial-gradient(900px 420px at 18% -10%, rgba(255, 91, 44, 0.15), transparent 62%),
    radial-gradient(700px 500px at 100% 100%, rgba(240, 178, 63, 0.07), transparent 60%),
    #110d0a;
  font-family: "Noto Sans SC", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  text-align: left;
  container-type: inline-size;
  isolation: isolate;
}
.br-app::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  opacity: 0.55;
  background-image:
    linear-gradient(rgba(241, 231, 214, 0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(241, 231, 214, 0.035) 1px, transparent 1px);
  background-size: 32px 32px;
  mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.7), transparent 76%);
}
.br-app button { font: inherit; color: inherit; }
.br-top { display: flex; align-items: center; gap: 14px; flex: 0 0 auto; min-width: 0; }
.br-brand { display: flex; align-items: center; gap: 10px; flex: 0 0 auto; }
.br-mark {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 50%;
  border: 2px solid var(--paper);
  background: linear-gradient(135deg, var(--paper) 0 48%, #110d0a 48% 52%, var(--orange) 52% 100%);
  box-shadow: inset 0 0 0 2px #110d0a;
  transform: rotate(-8deg);
}
.br-brand-copy { display: flex; flex-direction: column; line-height: 1.05; min-width: 0; }
.br-brand-copy strong { font-size: 15px; letter-spacing: 0.08em; font-weight: 800; white-space: nowrap; }
.br-brand-copy small {
  margin-top: 4px;
  font-family: "Consolas", "SFMono-Regular", monospace;
  font-size: 8px;
  letter-spacing: 0.16em;
  color: var(--muted);
  white-space: nowrap;
}
.br-title {
  flex: 1 1 auto;
  min-width: 0;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(241, 231, 214, 0.86);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.br-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--line);
  background: rgba(27, 22, 18, 0.7);
  font: 9px/1 "Consolas", monospace;
  letter-spacing: 0.14em;
  color: var(--muted);
}
.br-pill i { width: 6px; height: 6px; border-radius: 50%; background: var(--gold); box-shadow: 0 0 8px rgba(240, 178, 63, 0.8); }
.br-app[data-state="armed"] .br-pill i { background: var(--green); box-shadow: 0 0 8px rgba(184, 207, 158, 0.8); }
.br-app[data-state="degraded"] .br-pill i { background: var(--red); box-shadow: 0 0 8px rgba(223, 92, 62, 0.8); }
.br-main {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 2px;
  scrollbar-width: thin;
  scrollbar-color: rgba(241, 231, 214, 0.24) transparent;
}
.br-stage { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.br-screen {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #070605;
  border: 1px solid rgba(241, 231, 214, 0.1);
  overflow: hidden;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
}
.br-screen video { display: block; width: 100%; height: 100%; object-fit: contain; background: #070605; outline: none; }
.br-screen::after { content: ""; position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04); }
.br-gate {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  cursor: pointer;
  background: radial-gradient(ellipse at center, rgba(10, 8, 6, 0.48), rgba(10, 8, 6, 0.76));
  transition: opacity 0.28s ease, visibility 0.28s ease;
}
.br-gate[data-mode="hidden"] { opacity: 0; visibility: hidden; pointer-events: none; }
.br-gate-btn {
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: min(390px, 92%);
  padding: 12px 16px 12px 12px;
  border: 1px solid rgba(241, 231, 214, 0.42);
  border-radius: 2px;
  background: rgba(18, 14, 11, 0.84);
  color: var(--paper);
  text-align: left;
  cursor: pointer;
  backdrop-filter: blur(12px);
  box-shadow: 5px 5px 0 rgba(0, 0, 0, 0.35);
  transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease;
}
.br-gate[data-mode="waiting"] .br-gate-btn { cursor: progress; border-color: var(--line); }
.br-gate-btn:hover:not(:disabled) { border-color: var(--paper); background: rgba(28, 22, 17, 0.94); transform: translate(-1px, -1px); }
.br-gate-btn:focus-visible { outline: 2px solid var(--gold); outline-offset: 3px; }
.br-gate-btn:disabled { cursor: progress; }
.br-gate-play {
  width: 46px;
  height: 46px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  padding-left: 3px;
  background: var(--orange);
  color: #160e0a;
  font-size: 18px;
  line-height: 1;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4), 0 8px 20px rgba(255, 91, 44, 0.28);
}
.br-gate[data-mode="waiting"] .br-gate-play { background: transparent; color: var(--paper); border: 1px solid var(--line); box-shadow: none; padding-left: 0; }
.br-gate-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.br-gate-copy strong { font-size: 15px; font-weight: 700; letter-spacing: 0.03em; }
.br-gate-copy small { font-size: 11.5px; color: var(--muted); line-height: 1.5; }
.br-badges { position: absolute; top: 10px; right: 10px; z-index: 2; display: flex; gap: 5px; pointer-events: none; }
.br-badges span {
  padding: 3px 6px;
  border: 1px solid rgba(241, 231, 214, 0.2);
  background: rgba(13, 10, 8, 0.62);
  font: 8px/1.2 "Consolas", monospace;
  letter-spacing: 0.1em;
  color: rgba(241, 231, 214, 0.68);
  backdrop-filter: blur(6px);
}
.br-error {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  text-align: center;
  background: rgba(11, 8, 6, 0.92);
}
.br-error[hidden] { display: none; }
.br-error strong { font-size: 16px; }
.br-error p { margin: 0; max-width: 360px; color: var(--muted); font-size: 12px; line-height: 1.6; }
.br-error-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 4px; }
.br-btn { height: 32px; padding: 0 14px; border: 1px solid var(--line); background: transparent; color: var(--paper); font-size: 12px; cursor: pointer; }
.br-btn.primary { background: var(--orange); border-color: var(--orange); color: #160e0a; font-weight: 700; }
.br-btn:hover { filter: brightness(1.1); }
.br-btn:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
.br-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font: 10px/1.5 "Consolas", "Microsoft YaHei", monospace;
  letter-spacing: 0.02em;
  color: var(--dim);
}
.br-foot span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.br-foot span:last-child { flex: 0 0 auto; color: var(--muted); white-space: nowrap; }
.br-console {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 11px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--line);
  border-top: 2px solid var(--orange);
  background: linear-gradient(180deg, rgba(37, 29, 23, 0.98), rgba(22, 17, 14, 0.98));
}
.br-console::after {
  content: "";
  position: absolute;
  right: 0;
  bottom: 0;
  width: 46px;
  height: 46px;
  pointer-events: none;
  background: linear-gradient(135deg, transparent 49%, rgba(255, 91, 44, 0.5) 50%);
}
.br-console-head { display: flex; justify-content: space-between; align-items: center; font: 9px/1 "Consolas", monospace; letter-spacing: 0.16em; color: var(--muted); }
.br-console-state { display: inline-flex; align-items: center; gap: 6px; padding: 4px 7px; border: 1px solid var(--line); font-size: 8.5px; letter-spacing: 0.1em; color: var(--paper); }
.br-console-state i { width: 5px; height: 5px; border-radius: 50%; background: var(--gold); }
.br-app[data-state="armed"] .br-console-state i { background: var(--green); }
.br-app[data-state="degraded"] .br-console-state i { background: var(--red); }
.br-ahead-label { margin-top: 5px; font-size: 10px; letter-spacing: 0.06em; color: var(--muted); }
.br-ahead {
  font-family: "Arial Black", "Arial Narrow", Impact, "Haettenschweiler", sans-serif;
  font-size: clamp(3rem, 8cqi, 4.4rem);
  font-weight: 900;
  line-height: 0.86;
  letter-spacing: -0.045em;
  color: var(--paper);
  text-shadow: 2px 2px 0 rgba(0, 0, 0, 0.24);
  font-variant-numeric: tabular-nums;
}
.br-ahead-meta { display: flex; justify-content: space-between; gap: 8px; margin-top: 2px; font: 10px/1.4 "Consolas", "Microsoft YaHei", monospace; color: var(--muted); }
.br-track { position: relative; height: 22px; margin: 3px 0 0; border: 1px solid rgba(241, 231, 214, 0.06); background: #2a221c; }
.br-ticks { display: flex; gap: 1px; width: 100%; height: 100%; }
.br-tick { flex: 1 1 0; min-width: 0; height: 100%; background: #3b3028; transition: background 0.25s ease; }
.br-tick.is-ready { background: #e9dfcd; }
.br-tick.is-downloading { background: var(--orange); }
.br-tick.is-error { background: var(--red); }
.br-pointer { position: absolute; top: -4px; bottom: -4px; left: 0%; width: 2px; margin-left: -1px; pointer-events: none; background: var(--gold); box-shadow: 0 0 0 1px rgba(16, 12, 9, 0.7), 0 0 8px rgba(240, 178, 63, 0.35); transition: left 0.4s linear; }
.br-scale { display: flex; justify-content: space-between; margin-top: -3px; font: 9px/1 "Consolas", monospace; color: var(--dim); }
.br-legend { display: flex; flex-wrap: wrap; gap: 5px 11px; font-size: 10px; color: var(--muted); }
.br-legend span { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.br-legend i { display: inline-block; width: 7px; height: 7px; }
.br-legend .ready { background: #e9dfcd; }
.br-legend .downloading { background: var(--orange); }
.br-legend .pending { background: #3b3028; }
.br-legend .error { background: var(--red); }
.br-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; border: 1px solid var(--line); background: var(--line); }
.br-stats > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 10px 11px 9px; background: #1a1511; }
.br-stats span { font-size: 9.5px; letter-spacing: 0.05em; color: var(--muted); white-space: nowrap; }
.br-stats strong { font-family: "Arial Narrow", Arial, sans-serif; font-size: 19px; line-height: 1.05; font-weight: 700; letter-spacing: -0.01em; white-space: nowrap; font-variant-numeric: tabular-nums; }
.br-stats small { font-size: 9.5px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.br-queue { display: flex; flex-direction: column; gap: 6px; padding-top: 2px; }
.br-queue-head { display: flex; justify-content: space-between; font: 9px/1 "Consolas", monospace; letter-spacing: 0.06em; color: var(--dim); }
.br-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-height: 22px; }
.br-chip { padding: 3px 6px; border: 1px solid rgba(255, 91, 44, 0.36); background: rgba(255, 91, 44, 0.08); color: #ffb198; font: 9px/1.1 "Consolas", monospace; white-space: nowrap; }
.br-wait { font-size: 10px; color: var(--dim); }
.br-note { margin: 0; padding-top: 10px; border-top: 1px dashed rgba(241, 231, 214, 0.15); font-size: 10.5px; line-height: 1.55; color: var(--muted); }
@container (min-width: 860px) {
  .br-main { display: grid; grid-template-columns: minmax(0, 1fr) 282px; align-items: stretch; overflow: hidden; }
  .br-stage { justify-content: center; overflow: hidden; }
  .br-screen { max-height: calc(100vh - 210px); }
  .br-console { overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(241, 231, 214, 0.22) transparent; }
}
@container (max-width: 620px) {
  .br-app { padding: 10px; gap: 9px; }
  .br-title { display: none; }
  .br-brand-copy small { display: none; }
  .br-brand-copy strong { font-size: 13px; }
  .br-mark { width: 28px; height: 28px; }
  .br-pill { height: 23px; padding: 0 7px; font-size: 8px; }
  .br-console { gap: 9px; padding: 13px; }
  .br-ahead { font-size: clamp(2.8rem, 17cqi, 4rem); }
  .br-stats strong { font-size: 17px; }
  .br-gate-btn { gap: 10px; padding: 10px 12px 10px 10px; }
  .br-gate-play { width: 38px; height: 38px; font-size: 15px; }
  .br-gate-copy strong { font-size: 13px; }
  .br-gate-copy small { font-size: 10.5px; }
  .br-foot { font-size: 9px; }
  .br-foot span:last-child { display: none; }
}
@container (max-width: 380px) {
  .br-brand-copy strong { display: none; }
  .br-badges span:nth-child(2) { display: none; }
  .br-gate-btn { max-width: 96%; }
}
.br-app .br-toggle {
  flex: none; margin-left: auto; padding: 6px 10px; border: 1px solid var(--line);
  background: #211b16; color: var(--paper); font-size: 12px; cursor: pointer;
}
.br-toggle:hover, .br-toggle:focus-visible { border-color: var(--gold); }
.br-app.compact .br-console { display: none; }
.br-app.compact .br-main { display: flex; overflow: hidden; }
.br-app.compact .br-stage { flex: 1; min-height: 0; }
.br-app.compact .br-screen { flex: 1; min-height: 0; max-height: none; aspect-ratio: auto; }
.br-stats span, .br-stats small, .br-console-head, .br-console-state, .br-pill { font-size: 11px; letter-spacing: .02em; }
@container (max-width: 440px) {
  .br-brand-copy { display:none; }
  .br-top { gap: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  .br-app *, .br-app *::before, .br-app *::after { transition: none !important; animation: none !important; }
}
`;
