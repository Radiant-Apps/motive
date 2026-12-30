export const styles = `
@layer site-components {
  @scope ([data-lesson="multiplicity/keys-and-incarnation-identity"]) {
    .ms-lesson-intro .ms-eyebrow { display: none; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap: anywhere; }
    .ki-stage, #operations-matrix, #operations-matrix + .ms-source-fold { max-inline-size: 800px; }
    #operations-matrix { scroll-margin-block-start: calc(var(--ms-header) + 20px); }
    .ms-source-fold .ms-source [data-token] { display: inline-block; text-indent: 0; white-space: pre; }
    .ms-source-fold[open] { position: relative; }
    .ms-source-fold[open] summary { position: absolute; inset: 0 6rem auto 0; z-index: 1; background: transparent; border-color: transparent; }
    .ms-source-fold[open] summary span,.ms-source-fold .ms-code-head .ms-file { display: none; }
    .ms-source-fold .ms-code-head { justify-content: end; }
    .ms-prose .ms-source-fold[open] figure { margin-block-start: 0; }
    #operations-matrix caption { text-align: start; padding-block-end: 8px; color: var(--ms-ink-muted); }
    #operations-matrix :is(td,th) { min-width: 0; }
    @media (width < 560px) {
      #operations-matrix td[data-column] { display: grid; grid-template-columns: 44% 1fr; gap: 6px; align-items: baseline; padding-block: 2px; }
      #operations-matrix td:first-child { display: block; font-weight: 650; padding-block-end: 5px; }
      #operations-matrix td:first-child::before { display: none; }
      #operations-matrix td .ms-inline-code { justify-self: start; }
    }
    .ki-stage {
      container: ki / inline-size; margin-block: 20px; border-radius: var(--ms-radius);
      background: var(--ms-surface); border: 1px solid var(--ms-hairline); box-shadow: var(--ms-shadow);
      font-size: 14px; font-variant-numeric: tabular-nums; line-height: 1.4; overflow-wrap: anywhere;
    }
    .ki-stage > * { --pad: clamp(10px, 2cqi, 18px); padding-inline: var(--pad); }
    .ki-stage :is(code,dd,.ki-step > span:first-child) { font: 13px/1.5 var(--ms-mono); }
    .ki-stage button {
      min-block-size: 36px; padding: 5px 11px; font-size: 13px; font-weight: 560;
      border: 1px solid var(--ms-ink-muted); border-radius: 7px; background: var(--ms-surface-raised);
      box-shadow: var(--ms-key-shadow); color: var(--ms-ink);
    }
    .ki-stage :is(button,summary) { scroll-margin-block: calc(var(--ms-header) + 12px); }
    .ki-stage button[data-primary] {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .ki-stage button:disabled { background: transparent; box-shadow: none; color: var(--ms-ink-muted); border-color: var(--ms-border); }
    .ki-stage button:enabled:hover { outline: 1px solid var(--ms-accent); }
    .ki-stage :is(button,summary):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .ki-bar,.ki-path,.ki-heading,.ki-delta,.ki-mode {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    }
    .ki-bar { padding-block: 12px 8px; }
    .ki-mapping { display: flex; gap: 8px; }
    .ki-actions,.ki-probes { display: grid; gap: 8px; grid-template-columns: repeat(4, minmax(0, 1fr)); padding-block-end: 8px; }
    .ki-probes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .ki-stage dl > div[data-changed] { padding-inline-start: calc(var(--pad) - 3px); }
    .ki-stage .ki-path code { font-size: 15px; }
    .ki-stage .ki-log code { font-size: 12px; white-space: pre-wrap; }
    .ki-stage .ki-heading code { font-weight: 600; }
    .ki-stage .ki-coords { color: var(--ms-ink); }
    .ki-stage .ki-coords [data-diff] { border-color: var(--ms-accent); color: var(--ms-accent); }
    @container ki (width < 740px) {
      .ki-mapping { flex: 1 0 100%; }
      .ki-mapping button { flex: 1; }
    }
    .ki-path { flex: 1; font-weight: 580; }
    .ki-path strong { font-size: 12px; border: 1px solid; border-radius: 99px; padding: 2px 8px; color: var(--ms-warn); }
    .ki-delta { justify-content: center; gap: 4px 14px; text-align: center; background: var(--ms-accent-subtle); padding-block: 10px; }
    .ki-delta strong { color: var(--ms-accent); }
    .ki-delta[data-fenced] { background: var(--ms-warn-soft); border-inline-start: 4px solid var(--ms-warn); }
    .ki-delta[data-fenced] strong { color: var(--ms-warn); }
    .ki-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); padding-block: var(--pad); gap: var(--pad); }
    .ki-card:only-child { grid-column: 1 / -1; }
    .ki-card { display: grid; grid-template-rows: auto 1fr; min-inline-size: 0; border: 1px solid var(--ms-hairline); border-radius: 9px; background: var(--ms-well); }
    .ki-card[data-side=current] { border-color: var(--ms-accent); background: var(--ms-surface-raised); }
    @container ki (width >= 740px) {
      .ki-card:only-child dl { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); grid-auto-flow: column; grid-template-rows: repeat(3, auto); }
    }
    @supports (grid-template-rows: subgrid) {
      @container ki (width > 480px) {
        .ki-grid { row-gap: 0; }
        .ki-card:not(:only-child) { grid-row: span 7; grid-template-rows: subgrid; }
        .ki-card:not(:only-child) dl { display: grid; grid-row: span 6; grid-template-rows: subgrid; }
        .ki-absent { grid-row: span 6; }
      }
    }
    .ki-heading { justify-content: space-between; padding: 10px var(--pad); border-block-end: 1px solid var(--ms-hairline); font-size: 16px; }

    .ki-stage dl { margin: 6px 0; }
    .ki-stage dl > div { padding: 3px var(--pad); display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
    .ki-stage dt { flex-shrink: 0; font-size: 13px; color: var(--ms-ink-muted); }
    .ki-stage dd { margin: 0; min-inline-size: 0; text-align: end; }
    .ki-stage dl > div:first-child dd { font-weight: 650; font-size: 15px; }
    .ki-stage [data-changed] { background: var(--ms-accent-subtle); border-inline-start: 3px solid var(--ms-accent); }
    .ki-stage [data-changed] dd { color: var(--ms-accent); font-weight: 650; }
    .ki-stage summary { cursor: pointer; min-block-size: 26px; text-decoration: underline dotted; text-underline-offset: 3px; }
    .ki-stage details code { display: block; user-select: all; text-align: start; }
    .ki-coords { display: flex; flex-wrap: wrap; gap: 3px; }
    .ki-coords span { padding-inline: 5px; border-radius: 5px; background: var(--ms-surface); border: 1px solid var(--ms-hairline); }
    .ki-absent { padding: 12px; display: grid; place-items: center; color: var(--ms-ink-muted); }
    .ki-mode { justify-content: end; padding-block-end: 10px; margin-block-start: -4px; }
    .ki-mode button[role=switch] {
      position: relative; display: inline-flex; align-items: center; gap: 8px; font: 12px/1.4 var(--ms-mono);
      border: 0; background: transparent; box-shadow: none; padding: 4px;
    }
    .ki-mode button::after {
      content: ""; inline-size: 34px; block-size: 20px; border-radius: 99px; border: 1px solid currentColor;
    }
    .ki-mode button::before {
      content: ""; position: absolute; inset-inline-end: 21px; inline-size: 14px; block-size: 14px;
      background: currentColor; border-radius: 50%;
    }
    .ki-mode button[aria-checked=true]::before { inset-inline-end: 7px; color: var(--ms-accent); }
    .ki-log { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: var(--pad); border-block-start: 1px solid var(--ms-hairline); padding-block: 14px; font-size: 13px; }
    .ki-log code { display: block; margin-block-start: 6px; user-select: all; }
    .ki-step { display: grid; grid-template-columns: max-content 12ch 1fr; gap: 8px; padding-block: 2px; }
    .ki-step > span:first-child { min-inline-size: 6ch; color: var(--ms-ink-muted); white-space: nowrap; }
    @container ki (width < 740px) {
      .ki-actions { grid-template-columns: 1fr 1fr; }
      .ki-log { grid-template-columns: minmax(0,1fr); }
      .ki-stage button:not([role=switch]) { padding-inline: 6px; }
    }
    @container ki (480px < width < 740px) {
      .ki-card:not(:only-child) dl > div { display: block; }
      .ki-card:not(:only-child) dd { text-align: start; }
    }
    @container ki (width < 500px) {
      .ki-bar { padding-block-start: 8px; }
      .ki-stage .ki-path code { font-size: 13px; }
      .ki-path { gap: 5px; font-size: 13px; }
      .ki-stage :is(.ki-mapping,.ki-actions,.ki-probes) button { min-block-size: 40px; padding-inline: 4px; }
      .ki-stage .ki-path strong { font-size: 11px; padding-inline: 5px; }
      .ki-delta { padding-block: 8px; font-size: 13px; }
      .ki-heading { font-size: 14px; padding-block: 7px; }
      .ki-stage :is(code,dd,dt),.ki-stage dl > div:first-child dd,.ki-stage .ki-coords { font-size: 12px; }
      .ki-stage dl > div,.ki-heading { padding-inline: 6px; }
      .ki-stage dl > div[data-changed] { padding-inline-start: 3px; }
      .ki-coords span { padding-inline: 2px; }
      .ki-step { grid-template-columns: max-content 9ch 1fr; gap: 6px; font-size: 12px; }
    }
    @container ki (width <= 480px) {
      .ki-grid { grid-template-columns: minmax(0,1fr); }
      .ki-stage dl > div:has(details[open]) { display: block; }
      .ki-stage details[open] { text-align: start; }
    }
    @container ki (width < 340px) {
      .ki-path { font-size: 12px; }
      .ki-path strong { padding-inline: 3px; }
      .ki-step { grid-template-columns: max-content 1fr; }
      .ki-step > span:last-child { grid-column: 2; }
    }
    @media (forced-colors: active) {
      .ki-stage {
        forced-color-adjust: none; background: Canvas; color: CanvasText; box-shadow: none;
        --ms-surface: Canvas; --ms-surface-raised: Canvas; --ms-well: Canvas;
        --ms-ink: CanvasText; --ms-ink-muted: CanvasText; --ms-hairline: CanvasText;
        --ms-accent-subtle: Canvas; --ms-accent: CanvasText; --ms-on-accent: Canvas;
        --ms-warn: CanvasText; --ms-key-shadow: none;
      }
      .ki-card[data-side=current] { border-style: double; border-width: 3px; }
      .ki-stage [data-changed] { border-inline-start-color: CanvasText; }
      .ki-stage [data-changed] dd:not(:has(.ki-coords)) { text-decoration: underline; text-underline-offset: 3px; }
      .ki-stage .ki-coords [data-diff],.ki-delta { color: Canvas; background: CanvasText; }
      .ki-delta strong { color: inherit; }
      .ki-delta[data-fenced] { color: CanvasText; background: Canvas; border-block: 3px double CanvasText; }
      .ki-stage button:disabled { border-color: CanvasText; color: GrayText; }
      .ki-stage :is(button,summary):focus-visible { outline-color: CanvasText; outline-style: dashed; }
    }
  }
}
`
