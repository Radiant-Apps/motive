import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `
@scope ([data-lesson="understand/macrosteps-and-atomic-publication"]) {
  .ms-lesson-article { max-inline-size: 68rem; }
  .ms-prose { container: publication / inline-size; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ol,ul) { max-inline-size: 70ch; line-height: 1.62; text-wrap: pretty; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { max-inline-size: 40ch; text-wrap: balance; line-height: 1.22; }
  .ms-prose li + li { margin-block-start: .7em; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: none; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-prose .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-prose :is(p,li) .ms-inline-code[data-short-code] { display: inline-block; max-inline-size: 100%; }
  ${hubSourceFold}
  .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; line-height: 1.5; overflow-wrap: anywhere; vertical-align: top; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll th:first-child { width: 20%; }
  #diagnostics th:first-child { width: 32%; }
  #diagnostics th:nth-child(2) { width: 21%; }
  #diagnostics .ms-inline-code { overflow-wrap: normal; word-break: normal; }
  #diagnostics td:first-child .ms-inline-code { display: inline-block; max-inline-size: 100%; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }
  .ms-prose :is([id],.cw-instrument,summary,button,a,[tabindex]) { scroll-margin-top: calc(var(--ms-header) + 24px); }

  .cw-instrument {
    --pad: clamp(14px,2cqi,22px); --rule: 1px solid var(--ms-border);
    --bad: #a02e2e; --good: #00664f; --signal: var(--good);
    margin-block: 24px; background: var(--ms-surface); color: var(--ms-ink);
    border: var(--rule); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums; overflow: clip;
  }
  :scope[data-polarity=dark] .cw-instrument { --bad: #ffaaa1; --good: #79e2c2; }
  .cw-instrument * { min-inline-size: 0; overflow-wrap: anywhere; }
  .cw-instrument:is([data-command-state=Rush],[data-command-state=Empty]) { --signal: var(--bad); }
  .cw-instrument[data-command-state=Reset] { --signal: var(--ms-ink-muted); }
  .cw-instrument :is(h3,h4) { margin: 0; color: var(--ms-ink); text-wrap: balance; font: 650 16px/1.35 var(--ms-font); }
  .cw-instrument h3 { font-size: 19px; }
  .cw-instrument code { display: block; font: 500 13px/1.55 var(--ms-mono); white-space: pre-wrap; }
  .cw-heading,.cw-bar,.cw-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .cw-heading,.cw-bar,.cw-note { padding: var(--pad); }
  .cw-instrument .cw-heading { justify-content: space-between; padding-block-end: 0; }
  .cw-forks { padding: 8px var(--pad) 0; color: var(--ms-ink-muted); }
  .cw-bar + .cw-bar { padding-block-start: 0; }
  .cw-instrument button {
    background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted); color: var(--ms-ink);
    border-radius: var(--ms-inner); padding: 8px 12px; min-block-size: 40px; font: 580 13px/1.4 var(--ms-font); cursor: pointer;
  }
  .cw-instrument button:disabled { cursor: default; color: var(--ms-ink-muted); background: var(--ms-well); border-color: var(--ms-border); }
  .cw-instrument button:enabled:hover { border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .cw-instrument button[aria-pressed=true] { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); box-shadow: inset 0 -3px currentColor; }
  [data-explorable=order-retry] button:enabled:is([data-command=Confirm],[data-command=Retry]) {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .cw-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .cw-status { display: flex; align-items: center; color: var(--signal); text-align: center; }
  .cw-status::before,.cw-status::after { content: ""; flex: 1; border-block-start: 3px double currentColor; }
  .cw-status strong { border: 1px solid; border-radius: 20px; padding: 4px 14px; font-size: 13px; }
  .cw-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .cw-pane { padding: var(--pad); }
  .cw-pane + .cw-pane { border-inline-start: 3px double var(--signal); }
  [data-explorable=order-retry] .cw-grid { border-block-start: var(--rule); }
  .cw-caption { color: var(--ms-ink-muted); font-size: 13px; margin-block: 3px 8px; }
  .cw-phase,.cw-snapshot { margin-block-start: 12px; border-block-start: var(--rule); padding-block-start: 12px; }
  .cw-phase > strong { margin-inline-end: 8px; }
  .cw-phase > strong,.cw-head { display: inline-flex; margin-block-end: 6px; }
  .cw-phase > span { font-size: 13px; font-weight: 600; }
  .cw-bad,.cw-fault { color: var(--bad); }
  .cw-ok,[data-command-state=Confirm] .cw-phase strong { color: var(--good); }
  .cw-discarded code { text-decoration: line-through color-mix(in srgb,var(--bad) 65%,transparent) 1px; }
  .cw-fault { margin-block-start: 8px; padding: 6px 10px; border-inline-start: 3px solid; background: color-mix(in srgb,var(--bad) 7%,var(--ms-surface)); font-size: 13px; }
  .cw-fault code { font-weight: 650; }
  .cw-head { gap: 14px; }
  .cw-head strong { font: 600 26px/1.25 var(--ms-mono); color: var(--good); }
  .cw-identity { margin-block: 8px 12px; }
  .cw-attempt { padding-block: 6px; border-block-start: var(--rule); font-size: 13px; }
  .cw-instrument .cw-note code { display: inline; white-space: normal; overflow-wrap: normal; }
  .cw-instrument .cw-attempt code { display: inline-block; }
  .cw-key { display: block; color: var(--ms-accent); }
  .cw-note { border-block-start: var(--rule); }
  @container publication (max-width: 680px) {
    .cw-grid { grid-template-columns: minmax(0,1fr); }
    .cw-pane + .cw-pane { border-inline-start: 0; border-block-start: 3px double var(--signal); }
    .cw-bar > button { flex: auto; }
    .cw-bar > strong { flex-basis: 100%; }
    .cw-instrument .cw-heading { flex-wrap: nowrap; }
    .cw-heading button { flex: none; }
    .cw-instrument code { font-size: 12.5px; }
    .cw-pane { padding-block: 14px; }
    .cw-phase,.cw-snapshot { padding-block-start: 8px; margin-block-start: 8px; }
  }
  @media (forced-colors: active) {
    .cw-instrument, :scope[data-polarity=dark] .cw-instrument {
      --bad: CanvasText; --good: CanvasText; --signal: CanvasText;
      background: Canvas; color: CanvasText; border-color: CanvasText;
    }
    .cw-instrument .cw-fault { background: Canvas; }
    .ms-source-fold summary::before { color: CanvasText; }
    .cw-instrument button:disabled { forced-color-adjust: none; color: CanvasText; border: 1px dashed CanvasText; background: Canvas; }
    .cw-instrument :is(.cw-key,.cw-bad,.cw-fault,.cw-ok,.cw-head strong,.cw-status) { color: CanvasText; }
    .cw-instrument button { color: ButtonText; border-color: ButtonText; transition: none; }
    .cw-instrument button:enabled[aria-pressed=true],
    [data-explorable=order-retry] button:enabled:is([data-command=Confirm],[data-command=Retry]) {
      forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText; box-shadow: none;
    }
    .cw-instrument button:focus-visible { outline: 3px solid CanvasText; outline-offset: 2px; }
    .cw-discarded code { text-decoration-color: CanvasText; }
    .cw-fault,.cw-pane + .cw-pane { border-color: CanvasText; }
  }
}
`
