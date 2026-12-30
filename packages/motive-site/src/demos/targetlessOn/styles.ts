export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/targetless-on"]) {
  .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 18px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(ol,ul) { line-height: 1.62; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-prose h2 { max-inline-size: 42ch; }
  .ms-prose > :is(#beat-1,#beat-2,#self-target) { margin: 0; padding: 0; border: none; }
  #beat-1, #beat-2, #self-target, .hb, .hb-inspector, .hb button { scroll-margin-block-start: calc(var(--ms-header) + 14px); }
  .hb {
    container: heartbeats / inline-size; margin-block: 14px 26px;
    border-radius: var(--ms-radius); border: 1px solid var(--ms-border);
    box-shadow: var(--ms-shadow); background: var(--ms-surface);
    color: var(--ms-ink); font: 500 14px/1.45 var(--ms-font);
    font-variant-numeric: tabular-nums lining-nums;
    --pad: clamp(10px,1.2vw,18px);
  }
  .hb-controls, .hb-options {
    display: flex; gap: 8px; flex-wrap: wrap; align-items: center;
    padding: 9px var(--pad);
  }
  .hb-options { background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .hb-options:first-child { border-block-start: 0; border-radius: var(--ms-radius) var(--ms-radius) 0 0; }
  .hb-options strong { margin-inline-end: 8px; }
  .hb button {
    min-block-size: 36px; padding: 6px 12px; border: 1px solid var(--ms-ink-muted);
    font-weight: 600; font-size: 14px; background: var(--ms-surface); color: var(--ms-ink);
  }
  .hb-options button { font: 550 13px/1.45 var(--ms-mono); min-block-size: 32px; }
  .hb button[aria-pressed=true] {
    color: var(--ms-accent); background: var(--ms-accent-subtle);
    border-color: currentColor; box-shadow: inset 0 -2px currentColor;
  }
  [data-explorable=four-heartbeats] .hb-options button {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    color: var(--ms-ink); background: transparent; border-color: transparent; box-shadow: none;
  }
  [data-explorable=four-heartbeats] .hb-options button::before {
    content: ""; width: 12px; height: 12px; border-radius: 50%; border: 1px solid currentColor;
  }
  [data-explorable=four-heartbeats] .hb-options button[aria-pressed=true]::before {
    background: var(--ms-accent); border-color: var(--ms-accent); box-shadow: inset 0 0 0 2px var(--ms-well);
  }
  .hb [data-command=guarded] { font-variant-ligatures: none; text-wrap: pretty; }
  .hb [data-command=Heartbeat] { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  [data-explorable=ancestor-swallow] [data-command=reset], .hb-inspector a { margin-inline-start: auto; }
  .hb-now { font: 650 18px/1.4 var(--ms-mono); margin-inline: 6px auto; }
  .hb button:disabled { background: var(--ms-well); border-style: dashed; color: var(--ms-ink-muted); }
  .hb button:hover:enabled { border-color: var(--ms-accent); text-decoration: underline; }
  .hb :is(button,a):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .hb-grid {
    --legend: 144px; --rows: 7;
    display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); padding-inline-start: var(--legend);
  }
  .hb-grid[data-update] { --rows: 8; }
  .hb-lane, .hb-lane dl { display: grid; grid-template-rows: subgrid; min-inline-size: 0; }
  .hb-lane {
    grid-row: span calc(var(--rows) + 2); border-inline-start: 1px solid var(--ms-hairline);
    padding-block-start: 10px; text-align: center;
  }
  .hb-lane[data-selected] { background: var(--ms-accent-subtle); }
  .hb-lane button { margin-inline: 10px; }
  .hb-rule { font: 500 13px/1.4 var(--ms-mono); padding: 7px 8px 10px; }
  .hb-lane dl { grid-row: span var(--rows); grid-template-columns: 1.6fr 1fr; }
  .hb-lane dl > div {
    border-block-start: 1px solid var(--ms-hairline); padding: 6px 8px;
    display: grid; grid-column: 1/-1; align-items: center; position: relative;
  }
  .hb-lane dt { position: absolute; clip-path: inset(50%); color: var(--ms-ink-muted); font-size: 13px; }
  .hb-lane:first-child dt {
    inset-inline-end: 100%; width: var(--legend); text-align: start; padding-inline-start: var(--pad); clip-path: none;
  }
  .hb-lane dl :is([data-field="Last event"],[data-field=seq]) { grid-column: auto; padding-inline: 2px; }
  .hb-lane dl [data-field=seq] { display: flex; justify-content: center; gap: 5px; flex-wrap: wrap; }
  .hb-lane dl [data-field=seq] dt { position: static; clip-path: none; width: auto; padding: 0; }
  .hb-lane dd { font: 500 13px/1.45 var(--ms-mono); }
  .hb-lane [data-changed] dd { color: var(--ms-warn); font-weight: 700; }
  .hb-lane [data-changed] { background: var(--ms-warn-soft); }
  .hb-result, .hb-ref strong { font: 640 14px/1.4 var(--ms-font); }
  .hb-result small::after { content: " · "; }
  .hb small { font: 500 13px/1.4 var(--ms-font); }
  .hb [data-outcome=Refused] { color: var(--ms-warn); }
  .hb [data-outcome=Handled] { color: var(--ms-ok); }
  .hb-ref, .hb-timer { display: flex; align-items: baseline; justify-content: center; flex-wrap: wrap; gap: 2px 8px; }
  .hb-ref strong { font-size: 13px; }
  .hb-timer strong { font-size: 18px; }
  .hb-scale {
    display: block; width: 80%; height: 5px; margin-block: 3px 6px;
    background: var(--ms-surface); outline: 1px solid currentColor; border-radius: 3px; color: var(--ms-accent);
  }
  [data-changed] .hb-scale { color: var(--ms-warn); }
  .hb-scale span { display: block; height: 100%; background: currentColor; border-radius: inherit; }
  .hb-inspector, .hb-walk { border-block-start: 1px solid var(--ms-border); }
  .hb-inspector a { display: inline-flex; align-items: center; min-height: 32px; }
  .ms-lesson-prose .ms-prose .hb :is(figure,.ms-code-frame) { margin: 0; max-inline-size: none; }
  .hb .ms-code-frame { border: 0; border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .hb .ms-code-scroll { padding-block: 8px; }
  .hb .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .hb .ms-code-line[data-highlight] .ms-source { text-wrap: balance; }
  .hb-walk { display: grid; grid-template-columns: 1fr auto 1fr 1fr; gap: 10px; align-items: center; padding: var(--pad); }
  .hb-walk > div {
    display: grid; gap: 4px; align-content: center; text-align: center; padding: 10px 4px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-inner); align-self: stretch;
  }
  .hb-walk > [data-winner] { border: 2px solid; background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .hb-walk .hb-total { display: flex; justify-content: center; gap: 4px 10px; align-items: baseline; flex-wrap: wrap; border: 0; }
  .hb-seq { font: 550 13px/1.5 var(--ms-mono); word-spacing: .15em; }
  .hb .ms-source :is([data-token=fn],[data-token=type],[data-token=string]) {
    display: inline-block; max-inline-size: 100%; text-indent: 0;
  }
  @container heartbeats (width < 920px) {
    .hb-grid { --legend: 124px; }
    .hb-lane dt, .hb-lane dd, .hb-rule { font-size: 12px; }
    .hb-parent { display: block; }
    .hb-lane dl { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .hb-result small { display: block; }
    .hb-result small::after { content: ""; }
    .hb-lane button { padding-inline: 4px; }
    .hb-ref { flex-direction: column; align-items: center; }
  }
  @container heartbeats (width < 750px) {
    .hb-grid { --legend: 0px; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .hb-lane:nth-child(odd) { border-inline-start: 0; }
    .hb-lane:nth-child(n+3) { border-block-start: 2px solid var(--ms-border); }
    .hb-lane:first-child dt { position: absolute; clip-path: inset(50%); }
    .hb-lane dl > div { display: flex; justify-content: center; flex-wrap: wrap; gap: 1px 5px; padding: 2px 4px; }
    .hb-lane dl [data-field]:is([data-field="Active child"],[data-field=Exits],[data-field=Enters],[data-field=heartbeats],[data-field="Connected entries"]) dt {
      position: static; clip-path: none; width: auto; padding: 0;
    }
    .hb-parent, .hb-result small:not(.hb-done) { position: absolute; clip-path: inset(50%); width: 1px; }
    .hb-lane { padding-block-start: 6px; }
    .hb-lane [data-field="Keepalive ref"] { padding-block: 4px; }
    .hb-ref { gap: 0; }
    .hb-lane button { min-block-size: 30px; padding-block: 3px; }
    .hb-rule { padding: 6px; }
    .hb-controls, .hb-options { gap: 6px; padding: 8px; }
    .hb-controls button, .hb-options button { flex: 1 1 auto; padding: 6px; font-size: 13px; }
    .hb-options button { font-size: 12px; white-space: normal; }
    .hb-now { margin: 0 3px; font-size: 15px; }
    [data-explorable=ancestor-swallow] .hb-controls { display: grid; grid-template-columns: 1fr 1.25fr; }
    [data-explorable=ancestor-swallow] [data-command=reset] { margin: 0; }
    [data-explorable=ancestor-swallow] .hb-options { display: grid; grid-template-columns: auto auto 1fr; }
    .hb [data-command=guarded] { grid-column: 1/-1; }
    .hb-inspector a { margin-inline: auto; }
    .hb-walk { grid-template-columns: 1fr auto 1fr; gap: 5px; font-size: 13px; }
    .hb-total { grid-column: 1/-1; }
  }
  @container heartbeats (width < 495px) {
    .hb-lane dl [data-field=seq] { gap: 3px; }
    .hb-grid:has(.hb-done) { --rows: 8; }
    .hb-grid[data-update]:has(.hb-done) { --rows: 9; }
    .hb-grid:has(.hb-done) .hb-lane dl > div { grid-column: 1/-1; }
    .hb-lane:nth-child(n+3) dl :is([data-field=Exits],[data-field=Enters]) { flex-direction: column; }
    .hb-lane :is([data-field=Exits],[data-field=Enters]) dd { word-spacing: -.25em; }
    [data-explorable=four-heartbeats] .hb-options {
      display: grid; grid-template-columns: auto 1fr; text-align: center;
    }
    [data-explorable=four-heartbeats] .hb-options button { justify-content: start; padding-inline: 4px; gap: 5px; }
    .hb-inspector .hb-controls { display: grid; grid-template-columns: 1fr auto; }
    .hb-inspector a { grid-column: 1/-1; }
    .hb-options strong { margin: 0; font-size: 13px; }
    .hb-lane button { margin-inline: 6px; font-size: 13px; }
    .hb-result small { display: block; font-size: 12px; }
    .hb-ref span { font-size: 11.5px; }
    .hb-timer strong { font-size: 16px; }
    .hb-scale { margin-block: 2px 5px; }
    .hb-rule { padding: 6px 8px; overflow-wrap: normal; }
    .hb [data-command=StartStream] { flex-basis: 40%; }
  }
  @container heartbeats (width < 310px) {
    .hb-controls button { font-size: 12px; padding: 3px 4px; min-block-size: 30px; }
    .hb-controls, .hb-options { padding: 6px; gap: 4px; }
    .hb-options button { min-block-size: 30px; padding-block: 3px; }
    .hb-rule { font-size: 11.5px; }
    [data-explorable=four-heartbeats] .hb-controls button { padding-inline: 2px; }
    .hb-now { margin-inline: 4px; font-size: 14px; }
    .hb-options strong { font-size: 12px; }
    [data-explorable=four-heartbeats] .hb-options button { padding-inline: 0; gap: 3px; font-size: 11.5px; }
    [data-explorable=four-heartbeats] .hb-options button::before { width: 10px; height: 10px; }
    .hb-inspector strong { font-size: 13px; }
    [data-explorable=ancestor-swallow] .hb-controls button { padding-inline: 2px; }
    .hb-walk .hb-total { column-gap: 8px; }
    .hb-lane dd { font-size: 11.5px; }
    .hb-lane dl [data-field=seq] dt { font-size: 11.5px; }
    .hb-result { font-size: 13px; }
    .hb-lane [data-field="Keepalive ref"] { padding-block: 2px; }
    .hb-lane dl > div { padding-inline: 2px; }
    .hb-timer small { font-size: 12px; }
  }
  @media (forced-colors: active) {
    .ms-prose a, .ms-pagination a { color: LinkText; background: Canvas; text-decoration: underline; }
    .hb button[aria-pressed=true] {
      forced-color-adjust: none; color: CanvasText; background: Canvas; border-color: CanvasText;
      text-decoration: underline; text-underline-offset: 3px;
    }
    [data-explorable=four-heartbeats] .hb-options button[aria-pressed=true]::before {
      background: CanvasText; border-color: CanvasText; box-shadow: none;
    }
    :scope .ms-doc-section a[aria-current=page], .hb [data-command=Heartbeat] {
      forced-color-adjust: none; color: HighlightText; background: Highlight; border-color: CanvasText; text-decoration: underline;
    }
    .hb button:disabled { forced-color-adjust: none; color: CanvasText; background: Canvas; border: 1px dashed CanvasText; }
    .hb button:focus-visible { outline: 2px solid CanvasText; }
    .hb-walk > [data-winner] { forced-color-adjust: none; color: CanvasText; background: Canvas; border: 3px double CanvasText; }
    .hb [data-changed], .hb .ms-code-line[data-highlight] { outline: 2px solid CanvasText; outline-offset: -2px; }
    .hb-scale { forced-color-adjust: none; background: Canvas; outline-color: CanvasText; }
    .hb-scale span { forced-color-adjust: none; background: CanvasText; }
  }
 }
}`
