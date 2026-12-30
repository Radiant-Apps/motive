export const playgroundStyles: string = `@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  .pg-page {
    container: playground / inline-size;
    padding-block: 12px;
    font-variant-numeric: tabular-nums lining-nums;
    color: var(--ms-ink);
    overflow-wrap: anywhere;
  }
  motive-playground-editor {
    display: flex; flex-direction: column; gap: 10px;
    height: max(560px, calc(100dvh - var(--ms-header) - 24px));
  }
  .pg-switch { display: none; }
  .pg-title, .pg-tools, .pg-title label, .pg-head, .pg-head strong, .pg-inspect, .pg-events, .pg-clock, .pg-events form, .pg-trace li {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  }
  .pg-title { flex-wrap: nowrap; gap: 8px; }
  .pg-title input { width: 136px; }
  .pg-title input::placeholder { color: var(--ms-ink-muted); opacity: 1; }
  .pg-page[data-polarity="dark"] .pg-title input::placeholder { color: oklch(.81 .014 260); }
  .pg-title label, .pg-title a, .pg-ready, .pg-tools > span, .pg-checks, .pg-events label, .pg-trace span,
  .pg-preview, .pg-diagnostics p, .pg-simulation p, .pg-host p {
    color: var(--ms-ink-muted);
  }
  .pg-title label, .pg-title a { font: 550 14px/1.5 var(--ms-font); }
  .pg-title label { flex: 1; overflow: hidden; }
  .pg-title a { color: var(--ms-accent); margin-inline-start: auto; min-block-size: 32px; display: inline-flex; align-items: center; }
  .pg-page :is(.pg-title,.pg-tools,.pg-simulation,.pg-diagnostics,.pg-host) :is(button,input,select) {
    min-height: 34px; min-width: 32px; max-width: 100%; border-radius: var(--ms-inner);
    font-size: 13px; font-weight: 550; line-height: 1.4;
  }
  .pg-title :is(input,select), .pg-events :is(input,select,textarea) {
    color: var(--ms-ink); background: var(--ms-surface-raised);
    padding: 5px 9px; border: 1px solid var(--ms-border); border-radius: var(--ms-key);
  }
  .pg-page .pg-title select { font-size: 14px; width: 100%; text-overflow: ellipsis; }
  .pg-page :is(button,select,a,[tabindex],input):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .pg-summary { font-size: 13px; line-height: 1.45; width: 100%; }
  .pg-actions { display: flex; align-items: center; gap: 8px; }
  .pg-tools { gap: 6px; }
  .pg-tools button, .pg-simulation > .pg-head button, .pg-host button { gap: 6px; padding: 6px 10px; color: var(--ms-ink); border: 1px solid var(--ms-hairline); background: var(--ms-surface); }
  .pg-page .pg-tools [data-pg-action="run"] {
    color: var(--ms-on-accent); background: var(--ms-accent); margin-inline-end: 5px; padding-inline: 14px;
  }
  .pg-page .pg-tools [data-pg-action="run"]:hover:enabled { box-shadow: inset 0 0 0 2px var(--ms-ink); }
  .pg-notice { font-size: 13px; color: var(--ms-ink-muted); }
  .pg-error { color: var(--ms-error); background: var(--ms-error-soft); padding: 10px 14px; margin-block-end: 12px; border-radius: var(--ms-inner); }
  .pg-workspace {
    flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(360px, 1fr);
    grid-template-areas: "code simulation" "code diagnostics"; gap: 10px;
    grid-template-rows: minmax(0,1fr) auto;
  }
  .pg-workspace:has(> .pg-checks-panel) {
    grid-template-areas: "code simulation" "code checks" "code diagnostics"; grid-template-rows: minmax(0,1fr) auto auto;
  }
  .pg-workspace > section {
    min-height: 0; overflow: auto;
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius); background: var(--ms-surface);
    box-shadow: var(--ms-shadow); font: 400 14px/1.55 var(--ms-font);
  }
  .pg-source { grid-area: code; display: grid; grid-template-rows: auto minmax(0, 1fr); }
  .pg-head { min-height: 46px; padding: 7px 14px; gap: 5px 10px; }
  .pg-head h2, .pg-host h2 { font-size: 16px; letter-spacing: -.02em; font-weight: 630; }
  .pg-head strong { font: 550 13px/1.5 var(--ms-mono); }
  .pg-ts { background: var(--ms-accent); color: var(--ms-on-accent); padding: 2px 3px; font-size: 11px; border-radius: 3px; }
  .pg-ready, .pg-checks { margin-inline-start: auto; font: 500 11px/1.5 var(--ms-mono); }
  .pg-ready[data-ready="true"] { color: var(--ms-ok); }
  .pg-code {
    position: relative; isolation: isolate;
    background: var(--ms-code-bg); border-block-start: 1px solid var(--ms-hairline);
    overflow: hidden; border-radius: 0 0 var(--ms-radius) var(--ms-radius);
  }
  .pg-code > pre { height: 100%; padding: 14px 20px; overflow: auto; font-size: 13px; line-height: 21px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .pg-code > [data-pg-mount] { position: absolute; inset: 0; visibility: hidden; overflow-wrap: normal; }
  .pg-code[data-ready="true"] > [data-pg-mount] { visibility: visible; }
  .pg-code[data-ready="true"] > pre { display: none; }
  .pg-diagnostics { grid-area: diagnostics; max-height: 22dvh; }
  .pg-checks-panel { grid-area: checks; max-height: 36dvh; }
  :is(.pg-diagnostics,.pg-checks-panel) .pg-head { min-height: 36px; padding-block: 4px; }
  .pg-checks-panel article { display: grid; gap: 7px; padding: 10px 14px 12px; border-block-start: 1px solid var(--ms-hairline); font-size: 13px; }
  .pg-checks-panel header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
  .pg-checks-panel header :is(code,span) { font: 500 12px/1.5 var(--ms-mono); color: var(--ms-ink-muted); }
  .pg-checks-panel header span { margin-inline-start: auto; }
  .pg-verdict { font-weight: 640; display: inline-flex; align-items: center; gap: 7px; color: var(--ms-ok); }
  .pg-verdict::before { content: ""; flex: none; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  :is([data-status="Violated"],[data-status="Failed"]) > header > .pg-verdict { color: var(--ms-error); }
  [data-status="Partial"] > header > .pg-verdict { color: var(--ms-warn); }
  .pg-witness { display: flex; align-items: end; gap: 8px 14px; }
  .pg-witness ol { flex: 1; min-width: 0; list-style: none; margin: 0; padding: 0; counter-reset: step; display: flex; flex-wrap: wrap; gap: 6px 12px; max-height: 108px; overflow: auto; }
  .pg-witness li { display: inline-flex; align-items: baseline; gap: 6px; }
  .pg-witness li::before { counter-increment: step; content: counter(step); font: 500 12px var(--ms-mono); color: var(--ms-ink-muted); }
  .pg-witness li code { background: var(--ms-well); padding: 2px 6px; border-radius: var(--ms-key); font-size: 12px; }
  .pg-witness li[data-again] code { box-shadow: inset 0 0 0 1px var(--ms-error); }
  .pg-witness li span { font-size: 12px; color: var(--ms-error); }
  .pg-page .pg-witness button {
    /* Interpolating the inverted hover pair passes through unreadable midtones. */
    transition: none;
    flex: none; min-height: 32px; padding: 5px 11px; border-radius: var(--ms-inner); font-size: 13px; font-weight: 550;
    color: var(--ms-accent); background: var(--ms-accent-subtle); border: 1px solid var(--ms-accent);
  }
  .pg-page .pg-witness button:hover:enabled { color: var(--ms-on-accent); background: var(--ms-accent); }
  .pg-page .pg-witness button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-color: var(--ms-border); cursor: default; }
  .pg-checks-panel[data-stale] :is(.pg-verdict,p,li,li span) { color: var(--ms-ink-muted); }
  .pg-diagnostics :is(p,ol) { padding: 10px 14px 12px; border-block-start: 1px solid var(--ms-hairline); font-size: 13px; }
  .pg-diagnostics ol, .pg-trace ol { list-style: none; margin: 0; max-height: 270px; overflow: auto; }
  .pg-diagnostics li + li, .pg-trace li + li { border-block-start: 1px solid var(--ms-hairline); }
  .pg-page .pg-diagnostics button {
    width: 100%; text-align: start; display: grid; justify-content: stretch; gap: 3px;
    padding: 6px; color: var(--ms-ink); white-space: pre-wrap; font-weight: 450;
  }
  .pg-diagnostics button span:first-child { font: 550 12px/1.5 var(--ms-mono); color: var(--ms-accent); }
  .pg-diagnostics button[data-severity="error"] span:first-child { color: var(--ms-error); }
  .pg-diagnostics button[data-severity="warning"] span:first-child { color: var(--ms-warn); }
  .pg-count { background: var(--ms-well); padding: 1px 6px; border-radius: var(--ms-key); font: 550 12px/1.4 var(--ms-mono); }
  .pg-simulation, .pg-host { grid-area: simulation; }
  .pg-host { padding: 20px; display: grid; gap: 14px; align-content: start; }
  .pg-companion pre { white-space: pre-wrap; padding: 12px; background: var(--ms-code-bg); }
  .pg-companion details { margin-block-start: 8px; }
  .pg-host h2 { line-height: 1.35; }
  .pg-host p { line-height: 1.6; }
  .pg-running { font-size: 12px; color: var(--ms-ok); font-weight: 560; display: inline-flex; align-items: center; gap: 6px; }
  .pg-running::before { content: ""; background: currentColor; width: 6px; height: 6px; border-radius: 50%; }
  .pg-running:is([data-status="Invalid"],[data-status="Error"]) { color: var(--ms-error); }
  .pg-simulation .pg-head { padding-block: 5px; }
  .pg-simulation [data-pg-action="expand"] { margin-inline-start: auto; }
  .pg-simulation > div + div { border-block-start: 1px solid var(--ms-hairline); }
  .pg-topology, .pg-preview {
    background-color: var(--ms-canvas);
    background-image: radial-gradient(var(--ms-hairline) .8px, transparent 1px);
    background-size: 16px 16px;
  }
  .pg-preview { padding: 24px 18px; min-height: 196px; display: grid; align-content: center; justify-items: center; gap: 12px; }
  .pg-preview div { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
  .pg-preview code { padding: 5px 10px; background: var(--ms-surface); border: 1px solid var(--ms-border); border-radius: var(--ms-inner); color: var(--ms-ink); }
  .pg-simulation { display: flex; flex-direction: column; }
  .pg-simulation > * { flex: none; min-inline-size: 0; }
  .pg-simulation :is(.pg-runtime, .pg-time, .pg-inspect, .pg-events, .pg-clock, .pg-work, form, label, textarea, dd, code) {
    min-inline-size: 0; overflow-wrap: anywhere;
  }
  .pg-page .pg-runtime code { white-space: normal; }
  .pg-page .pg-simulation :is(.pg-runtime code, .pg-clock, .pg-clock input, .pg-clock button, .pg-time, .pg-branches) {
    font-variant-numeric: tabular-nums lining-nums;
  }
  .pg-page .pg-history summary { min-block-size: 34px; }
  .pg-simulation .pg-history pre { overflow-wrap: anywhere; }
  .pg-page .pg-simulation button { white-space: normal; overflow-wrap: anywhere; }
  .pg-simulation .pg-topology { flex: 1 0 auto; display: grid; grid-template-rows: minmax(245px,1fr) auto; }
  .pg-stage { min-height: 245px; contain: size layout; }
  .pg-work { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; width: 100%; }
  .pg-work code { font-size: 12px; color: var(--ms-ink-muted); }
  .pg-events .pg-work form { width: 100%; flex-wrap: nowrap; }
  .pg-events .pg-work textarea { flex: 1; min-height: 34px; max-height: 110px; resize: vertical; field-sizing: content; line-height: 1.5; }
  .pg-events .pg-work button { min-width: 88px; }
  .pg-page [data-pg-outcome^="reject"] button { color: var(--ms-error); border-color: var(--ms-border); background: var(--ms-surface); }
  .pg-inspect, .pg-events, .pg-trace { padding: 10px 14px; }
  .pg-inspect { font-size: 13px; background: var(--ms-surface); border-block-start: 1px solid var(--ms-hairline); gap: 5px 9px; }
  .pg-inspect span { color: var(--ms-ink-muted); }
  .pg-inspect strong { color: var(--ms-accent); font: 600 13px var(--ms-mono); }
  .pg-inspect code { font-size: 12px; background: var(--ms-well); padding: 2px 5px; border-radius: var(--ms-key); }
  .pg-simulation h3 { font-size: 14px; min-width: 100%; font-weight: 610; letter-spacing: -.01em; }
  .pg-events { align-items: end; }
  .pg-events form { align-items: end; width: fit-content; max-width: 100%; }
  .pg-events form:has(label) { flex: 1 1 100%; }
  .pg-events label { display: grid; gap: 3px; flex: 1 1 130px; font-size: 13px; }
  .pg-events :is(input,select,textarea) { font: 400 13px var(--ms-mono); width: 100%; }
  .pg-page .pg-events button { font-family: var(--ms-mono); background: var(--ms-accent-subtle); color: var(--ms-accent); border: 1px solid var(--ms-accent); }
  .pg-page .pg-events button:hover:enabled { color: var(--ms-on-accent); background: var(--ms-accent); }
  .pg-clock { justify-content: space-between; width: 100%; }
  .pg-stepping { padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
  .pg-stepping strong { font-weight: 600; }
  .pg-quick { display: grid; width: 100%; gap: 5px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .pg-page .pg-quick button { padding-inline: 3px; font-size: 12px; }
  .pg-page .pg-stepping [data-pg-action="advance"] { width: 100%; }
  .pg-clock code, .pg-trace li { font-size: 13px; }
  .pg-trace h3 { margin-block-end: 6px; }
  .pg-trace ol { padding: 0; max-height: 112px; }
  .pg-trace li { padding-block: 8px; }
  .pg-trace li > span:first-child { font: 500 12px var(--ms-mono); }
  .pg-trace li:first-child strong { color: var(--ms-accent); }
  .pg-trace li strong { font-weight: 560; }
  .pg-page :is(.pg-tools,.pg-simulation) button:disabled { cursor: default; opacity: .75; }
  @media (forced-colors: active) {
    .pg-page .pg-tools [data-pg-action="run"], .pg-page .pg-runtime button[data-pg-runtime] {
      color: ButtonText; background: ButtonFace; border-color: ButtonText;
    }
    .pg-page .pg-tools [data-pg-action="run"] { border-width: 2px; }
    /* Keep the system pair together, without the browser's text backplate over the fill. */
    .pg-page .pg-switch button[aria-pressed="true"],
    .pg-page .pg-runtime button[data-pg-runtime][aria-pressed="true"] {
      forced-color-adjust: none; color: HighlightText; background: Highlight; border-color: Highlight; transition: none;
      text-decoration: underline 2px; text-underline-offset: .2em;
    }
    .pg-ts { color: CanvasText; background: Canvas; border: 1px solid CanvasText; }
  }
  @container playground (min-width: 809px) {
    .pg-workspace[data-expanded="true"][data-expanded] { grid-template-areas: "simulation simulation" "simulation simulation"; }
    .pg-workspace[data-expanded="true"] :is(.pg-source,.pg-diagnostics,.pg-checks-panel) { display: none; }
    .pg-page .pg-workspace[data-expanded="true"] > section.pg-simulation {
      display: grid; grid-template-columns: minmax(0,1fr) minmax(275px,30%);
      grid-template-rows: auto auto auto auto 1fr;
    }
    .pg-workspace[data-expanded="true"] .pg-head { grid-column: 1/-1; }
    .pg-page .pg-workspace[data-expanded="true"] .pg-simulation > :is(.pg-topology, .pg-preview) { grid-column: 1; grid-row: 2/-1; border-inline-end: 1px solid var(--ms-hairline); }
    .pg-workspace[data-expanded="true"] .pg-events { align-content: start; }
  }
  @container playground (max-width: 1050px) {
    .pg-tools :is([data-pg-action="copy"],[data-pg-action="download"]) span { display: none; }
  }
  /* Monaco adds this key on touch screens. Without a surface of its own it reads as noise over the code. */
  @container playground (max-width: 808px) {
    motive-playground-editor, .pg-workspace { gap: 6px; }
    .pg-page .pg-simulation > .pg-head { position: static; }
    .pg-page .pg-simulation { scroll-padding-block-start: 0; }
    .pg-simulation .pg-topology { grid-template-rows: minmax(220px, 1fr) auto; }
    .pg-stage { min-height: 220px; }
    .pg-page .pg-history { padding-inline: 10px; }
    .pg-title { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 5px 7px; }
    .pg-actions { grid-column: 1 / -1; flex-wrap: wrap; gap: 5px 8px; }
    .pg-tools { gap: 4px; }
    .pg-tools button, .pg-title a { flex: none; }
    .pg-title a { font-size: 13px; }
    .pg-title .pg-tools button, .pg-page .pg-tools [data-pg-action="run"] { padding-inline: 7px; margin: 0; gap: 4px; }
    .pg-switch { display: flex; gap: 3px; padding: 1px; border-radius: var(--ms-inner); background: var(--ms-well); border: 1px solid var(--ms-hairline); }
    .pg-switch button { flex: 1; min-height: 33px; color: var(--ms-ink-muted); }
    .pg-switch button[aria-pressed="true"] { background: var(--ms-surface-raised); color: var(--ms-accent); border-color: var(--ms-border); }
    .pg-workspace { grid-template-columns: minmax(0, 1fr); grid-template-areas: "code" "diagnostics"; }
    .pg-workspace:has(> .pg-checks-panel) { grid-template-areas: "code" "checks" "diagnostics"; }
    .pg-workspace[data-pane="simulator"][data-pane] { grid-template-areas: "simulation"; grid-template-rows: minmax(0,1fr); }
    .pg-workspace[data-pane="code"] :is(.pg-simulation,.pg-host),
    .pg-workspace[data-pane="simulator"] :is(.pg-source,.pg-diagnostics,.pg-checks-panel) { display: none; }
    .pg-head { min-height: 37px; padding: 4px 10px; gap: 4px 7px; }
    .pg-head h2 { font-size: 14px; }
    .pg-ready, .pg-checks { font-size: 10px; }
    .pg-head strong { font-size: 12px; }
    .pg-simulation [data-pg-action="expand"] { display: none; }
    .pg-simulation .pg-head button { margin-inline-start: auto; font-size: 12px; padding-inline: 4px; }
    .pg-inspect, .pg-events, .pg-trace { padding: 10px; }
    .pg-code > pre { padding-inline: 10px; }
    .pg-diagnostics :is(p,ol), .pg-checks-panel article { padding: 8px 10px; }
    .pg-checks-panel { max-height: 40dvh; }
  }
  @container playground (350px < width <= 370px) {
    .pg-title .pg-tools [data-pg-action="restore"] svg { display: none; }
  }
  @container playground (max-width: 350px) {
    .pg-page .pg-facts div { grid-template-columns: minmax(0, 1fr); gap: 1px; }
    .pg-page .pg-time strong { flex-basis: 100%; }
    .pg-title .pg-tools [data-pg-action="restore"] span { display: none; }
  }
}
/* Hide Monaco's unlabeled iOS floating keyboard widget; tapping the editor opens the keyboard directly. */
.pg-page .monaco-editor.monaco-editor .iPadShowKeyboard { display: none !important; }`
