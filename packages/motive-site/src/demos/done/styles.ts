export const styles = `
@scope ([data-lesson="completion-and-history/done"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 68rem; }
  .ms-lesson-intro .ms-deck, .ms-prose > p, .ms-prose > section > :is(p,ul,ol) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.25; }
  .ms-prose h2 { letter-spacing: -.015em; }
  .ms-prose section > h3 { margin-block: 1.75em .75em; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose li + li { margin-block-start: .85em; }
  .ms-lesson-article .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  #completion-checks .ms-inline-code { display: inline-block; max-inline-size: 100%; }
  .dn-lab {
    container: done / inline-size; --pad: clamp(14px, 2.6cqi, 24px);
    margin-block: 30px; background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .dn-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .dn-lab :is(h3,dl,dd) { margin: 0; }
  .dn-lab h3 { font-size: clamp(17px, 2.5cqi, 21px); }
  .dn-lab :is(code,dd,dt,.dn-step strong,.dn-verdict strong,.dn-issue strong) {
    font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums;
  }
  .dn-head,.dn-line { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .dn-line { flex-wrap: wrap; }
  .dn-head,.dn-loading,.dn-lab [role=alert] { padding: 12px var(--pad); }
  .dn-lab button:not(.ms-copy) {
    min-block-size: 40px; padding: 7px 12px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); font: 570 14px/1.35 var(--ms-font); text-wrap: balance;
    background: var(--ms-surface); color: var(--ms-ink); cursor: pointer;
    scroll-margin-block-start: calc(var(--ms-header) + 20px);
  }
  .dn-head button[data-command=reset] { flex: none; color: var(--ms-ink-muted); border-color: transparent; }
  .dn-modes { display: grid; gap: 8px; grid-template-columns: repeat(2,1fr); grid-auto-rows: 1fr; padding-inline: var(--pad); }
  .dn-modes button[aria-pressed=true] {
    border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent);
    box-shadow: inset 0 -3px var(--ms-accent); font-weight: 680;
  }
  .dn-send { padding: 14px var(--pad); }
  .dn-send button[data-command=finish] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); min-inline-size: 11em;
  }
  .dn-lab button:hover { text-decoration: underline; text-underline-offset: 3px; }
  .dn-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .dn-send code,.dn-trace .dn-line code { font-weight: 680; }
  .dn-snapshot,.dn-issue { padding: 16px var(--pad); background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .dn-path,.dn-path > span { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
  .dn-path code { background: var(--ms-surface); padding: 3px 8px; border: 1px solid var(--ms-border); border-radius: 6px; }
  .dn-path > span:last-child code { color: var(--ms-accent); border-color: currentColor; font-weight: 680; }
  .dn-status,.dn-pair :is(dt,span),.dn-issue > span,.dn-step span { color: var(--ms-ink-muted); font-size: 13px; }
  .dn-status strong { color: var(--ms-ink); font-weight: 670; margin-inline-start: 3px; }
  .dn-pair { display: grid; gap: 12px; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .dn-snapshot .dn-pair { margin-block-start: 14px; }
  .dn-pair > div,.dn-issue,.dn-step > div { display: grid; align-content: start; gap: 3px; }
  .dn-pair dd,.dn-verdict strong,.dn-step strong,.dn-issue strong { font-weight: 650; font-size: 14px; }
  .dn-verdict,.dn-trace { padding: 16px var(--pad); }
  .dn-lab .dn-verdict .dn-result { grid-column: 1 / -1; color: var(--ms-ink); font-family: var(--ms-font); }
  .dn-verdict code { font-size: 12px; }
  .dn-verdict strong,.dn-step strong { color: var(--ms-accent); }
  .dn-trace .dn-line { margin-block-end: 10px; }
  .dn-trace .dn-line code span { font: 600 15px/1 var(--ms-font); word-spacing: 2px; }
  .dn-step { display: grid; grid-template-columns: minmax(17ch, 30%) 1fr; gap: 12px; padding-block: 12px; border-block-start: 1px solid var(--ms-hairline); }
  .dn-step > div:first-child span { flex: none; word-spacing: 2px; }
  .dn-step:last-child { padding-block-end: 0; }
  .dn-step > div + div > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
  .dn-step > div + div span { min-inline-size: 5ch; }
  .dn-step .dn-entry { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; }
  .dn-step em { font: 580 12px/1.5 var(--ms-font); color: var(--ms-ink-muted); }
  .dn-issue { margin-block-start: 16px; }
  .dn-issue strong { color: var(--ms-error); font-size: 16px; margin-block: 2px 6px; }
  .dn-source .ms-code-actions a { display: inline-flex; align-items: center; min-block-size: 32px; font-size: 13px; }
  .dn-source .ms-code-frame { margin: 0; border: 0; border-block-start: 1px solid var(--ms-hairline); border-radius: 0 0 var(--ms-radius) var(--ms-radius); overflow: clip; padding-block-end: 10px; }
  .dn-source .ms-code-scroll { max-block-size: calc(11lh + var(--ms-scrollbar, 0px)); overflow: auto; }
  .dn-source .ms-code-scroll pre { inline-size: max-content; }
  .dn-source .ms-code-scroll pre > code { display: block; font: inherit; }
  .dn-source .ms-code-line { block-size: auto; min-block-size: 1lh; }
  .dn-source .ms-source { white-space: pre; overflow-wrap: normal; }
  @container done (width >= 720px) {
    .dn-modes:has(:nth-child(4)) { grid-template-columns: 1fr 1fr 1.2fr .85fr; }
  }
  @container done (width < 510px) {
    .dn-verdict,.dn-step { grid-template-columns: 1fr; }
    .dn-step { gap: 5px; }
    .dn-step > div:first-child { display: flex; align-items: baseline; gap: 10px; }
    .dn-step > div + div > div { display: grid; grid-template-columns: 5ch 1fr; }
    .dn-modes button[aria-pressed] { font-size: 13px; padding-inline: 6px; }
    .dn-source .ms-code-line { column-gap: 6px; padding-inline: 4px 6px; }
    .dn-lab :is(dt,dd) { font-size: 12px; }
  }
  @container done (width < 320px) {
    .dn-step code { font-size: 12px; }
    .dn-step > div + div > div { grid-template-columns: 36px 1fr; column-gap: 5px; }
    .dn-step > div + div span { min-inline-size: 0; }
  }
  @container done (width < 290px) {
    .dn-snapshot .dn-pair { grid-template-columns: 1fr; gap: 6px; }
    .dn-snapshot .dn-pair > div { display: flex; justify-content: space-between; flex-wrap: wrap; }
  }
  @media (forced-colors: active) {
    .dn-lab { --ms-accent: CanvasText; --ms-error: CanvasText; }
    .dn-lab button:enabled { transition: none; background: ButtonFace; color: ButtonText; border-color: ButtonText; }
    .dn-lab button[aria-pressed=true] { border: 3px double ButtonText; text-decoration: underline 2px; }
    .dn-lab button:focus-visible { outline: 2px solid CanvasText; outline-offset: 2px; }
    .dn-lab button[data-command=finish] { border: 2px solid ButtonText; font-weight: 700; }
    .dn-path > span:last-child code { border: 3px double CanvasText; }
    .dn-source [data-highlight] .ms-line-number {
      forced-color-adjust: none; background: Highlight; color: HighlightText; text-align: center;
    }
    .dn-issue strong { text-decoration: underline; }
  }
}
`
