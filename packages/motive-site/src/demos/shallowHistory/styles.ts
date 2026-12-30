export const styles = `@layer site-components {
  @scope ([data-lesson="completion-and-history/shallow-history"]) {
    .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-prose > section > p { max-inline-size: 66ch; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-prose .ms-inline-code { padding-inline: .15em; box-decoration-break: slice; }
    .ms-prose .ms-source-fold summary { min-block-size: 32px; }
    .ms-prose figure .ms-code-scroll pre { inline-size: auto; }
    .ms-prose .sh-lab, .sh-diff {
      max-inline-size: 74rem; margin-block: 18px; border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); background: var(--ms-surface); color: var(--ms-ink);
      font-size: 14px; line-height: 1.45; container: history / inline-size;
    }
    .sh-lab > * { --pad: clamp(10px,2cqi,18px); }
    .sh-lab :is(button,div,span) { min-inline-size: 0; }
    .sh-lab button {
      color: var(--ms-ink); font-weight: 560; border: 1px solid var(--ms-border);
      min-block-size: 36px; padding: 6px 11px; border-radius: var(--ms-inner);
      background: var(--ms-surface-raised); font-size: 13px; line-height: 1.35;
      cursor: pointer; scroll-margin-block: calc(var(--ms-header) + 16px) 14px;
    }
    .sh-lab button:enabled:hover { color: var(--ms-accent); border-color: currentColor; text-decoration: underline; text-underline-offset: .2em; }
    .sh-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .sh-lab button:is([aria-pressed=true],[aria-current]) {
      color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle);
      box-shadow: inset 0 -2px currentColor;
    }
    .sh-lab button.sh-primary { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); min-inline-size: 124px; font-size: 14px; min-block-size: 40px; }
    .sh-bar, .sh-now, .sh-state, .sh-choices, .sh-tape, .sh-events, .sh-pocket > div:first-child {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
    }
    .sh-bar, .sh-now { justify-content: space-between; padding: 12px var(--pad); }
    .sh-now { background: var(--ms-well); padding-block: 8px; border-block: 1px solid var(--ms-hairline); }
    .sh-now span, .sh-field, .sh-tape button, .sh-events button, .sh-declaration, .sh-law, .sh-path, .sh-diff {
      font: 500 13px/1.5 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums;
    }
    .sh-now span, .sh-empty, .sh-field, .sh-hint, .sh-events span, .sh-comparison th span { color: var(--ms-ink-muted); }
    .ms-prose table.sh-comparison { margin: 0; inline-size: 100%; table-layout: fixed; font-size: 14px; }
    .sh-lab .sh-comparison :is(th,td) {
      padding: 11px var(--pad); text-align: start; vertical-align: top; border: 0;
      border-block-end: 1px solid var(--ms-hairline); line-height: 1.45;
    }
    .sh-lab .sh-comparison th:first-child { inline-size: 20%; font-size: 13px; }
    .sh-lab .sh-comparison thead th { font-size: 16px; font-weight: 630; color: var(--ms-ink); }
    .sh-comparison th span { font-weight: 450; font-size: 13px; }
    .sh-comparison tbody th span { display: block; }
    .sh-comparison :is(th,td) + :is(th,td) { border-inline-start: 1px solid var(--ms-hairline); }
    .sh-comparison td[data-origin] { background: var(--ms-accent-subtle); }
    .sh-comparison td[data-origin=Restored] { background: var(--ms-ok-soft); }
    .sh-comparison td[data-origin=Exited] { background: var(--ms-well); }
    .sh-comparison td[data-origin=Exited] :is(strong,b,span) { color: var(--ms-ink-muted); font-weight: 450; }
    .sh-cutoff { display: block; color: var(--ms-ink-muted); font-size: 12px; margin-block: -6px 3px; }
    .sh-comparison .sh-loss { color: var(--ms-error); }
    .sh-lab .sh-comparison tbody tr:nth-child(2) > * { border-block-end: 2px dashed var(--ms-border); }
    .sh-state { justify-content: space-between; gap: 2px 6px; }
    .sh-state strong { font-size: 15px; }
    .sh-state span { font-size: 12px; font-weight: 560; color: var(--ms-ink-muted); }
    .sh-comparison [data-origin=Active] .sh-state span { color: var(--ms-accent); }
    .sh-comparison [data-origin=Restored] .sh-state span { color: var(--ms-ok); }
    .sh-field { display: block; margin-block-start: 2px; }
    .sh-field b { color: var(--ms-ink); font-weight: 570; }
    .sh-pocket { padding: 10px var(--pad); background: var(--ms-well); display:grid; gap:4px; }
    .sh-pocket > div:first-child strong { color: var(--ms-accent); }
    .sh-pocket > div:first-child { column-gap: 18px; align-items: baseline; }
    .sh-controls { padding: 12px var(--pad); display: grid; gap: 8px; border-block-start: 1px solid var(--ms-hairline); }
    .sh-controls button { padding: 5px 8px; font-size: 12px; }
    .sh-tape button span { font-size: 11px; margin-inline-end: 5px; color: color-mix(in srgb, var(--ms-ink-muted) 65%, var(--ms-ink)); }
    .sh-events { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); }
    .sh-lab .sh-events button { display: block; }
    .sh-events span { display: block; font: 500 12px/1.4 var(--ms-font); }
    .sh-events button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-style: dashed; cursor: default; }
    .sh-hint { font-size: 13px; }
    .sh-probe { padding: clamp(12px,2vw,20px); display: grid; gap: 12px; justify-items: start; }
    .sh-probe :is(.sh-declaration,.sh-result) { padding: 12px; background: var(--ms-well); inline-size:100%; border-radius:var(--ms-inner); }
    .sh-declaration { white-space: pre-wrap; }
    .sh-declaration b { color: var(--ms-accent); }
    .sh-probe .sh-result { border-inline-start: 3px solid var(--ms-error); display:grid; gap:4px; }
    .sh-probe .sh-result strong, .sh-law { color: var(--ms-error); }
    .sh-probe .sh-result[data-pass=true] { border-color: var(--ms-ok); }
    .sh-probe .sh-result[data-pass=true] strong { color: var(--ms-ok); }
    .sh-diff { padding-block: 12px; }
    .sh-diff div { display:grid; grid-template-columns: 2ch minmax(0,1fr); padding: 3px 12px; color:var(--ms-ok); background:var(--ms-ok-soft); }
    .sh-diff [data-change="−"] { color:var(--ms-error); background:var(--ms-error-soft); }
    .sh-diff .sh-hunk { display:block; padding-block:6px; background:var(--ms-surface); color:var(--ms-ink-muted); }
    .sh-diff code { font: inherit; white-space:pre-wrap; }
    @container history (width < 620px) {
      .sh-bar { display: grid; grid-template-columns: 1fr; }
      .sh-choices { align-items:stretch; display:grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
      .sh-choices button { padding-inline: 4px; text-wrap: balance; }
      .sh-probe .sh-choices { grid-template-columns: 1fr 1fr; inline-size:100%; }
      .sh-lab .sh-comparison :is(thead,tbody) { display: block; }
      .sh-lab .sh-comparison tr { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
      .sh-lab .sh-comparison th:first-child { grid-column: 1/-1; inline-size:auto; padding-block: 4px; }
      .sh-lab .sh-comparison thead th:first-child { display:none; }
      .sh-lab .sh-comparison thead th { font-size:15px; padding-block:6px; }
      .sh-comparison thead th span { display: block; }
      .sh-comparison tbody th span { display:inline; margin-inline-start:6px; }
      .sh-lab .sh-comparison tbody tr:nth-child(2) th { border-block-end: 1px solid var(--ms-hairline); }
      .sh-lab .sh-comparison td { padding-block:7px; }
      .sh-state { display:grid; gap:0; }
      .sh-field { font-size:12px; }
      .sh-field :is(b,s) { display:block; }
      .sh-pocket > div:first-child { row-gap: 2px; }
      .sh-pocket > div:first-child strong { flex-basis: 100%; }
      .sh-cutoff { margin-block: 0 2px; }
      .sh-lab .sh-events { grid-template-columns: repeat(2,minmax(0,1fr)); }
      .sh-events button { padding-inline: 2px; }
      .sh-lab .sh-tape { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(124px,100%),1fr)); }
      .sh-tape button { padding-inline:3px; }
    }
    @media (forced-colors: active) {
      .sh-lab { --ms-accent: CanvasText; }
      .sh-lab button:is([aria-pressed=true],[aria-current]) { border: 3px double ButtonText; text-decoration:underline; }
      .sh-lab button.sh-primary { background: CanvasText; color: Canvas; border-color: CanvasText; forced-color-adjust: none; }
      .sh-lab button:focus-visible { outline-color: CanvasText; }
      .sh-lab .sh-comparison td[data-origin]:not([data-origin=Exited]) { border-inline-start: 4px double CanvasText; }
      .sh-probe .sh-result, .sh-probe .sh-result[data-pass=true] { border: 1px solid CanvasText; }
      .sh-probe .sh-result strong { font-weight: 750; }
    }
  }
}`
