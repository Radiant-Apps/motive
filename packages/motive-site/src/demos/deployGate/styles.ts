export const styles = `@layer site-components {
  @scope ([data-lesson="understand/introduction"]) {
    .ms-lesson-body .ms-lesson-prose, .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size: 960px; }
    .ms-lesson-article .ms-prose .ms-inline-code { box-decoration-break: slice; }
    .ms-prose .ms-source [data-token="punct"]::after { content: "\\200b"; }
    .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul) { max-inline-size: 68ch; }
    .ms-lesson-article .ms-prose :is(.ms-table-scroll,figure,.ms-source-fold,.dg-panel) { max-inline-size: 960px; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-prose h2 { text-wrap: balance; line-height: 1.23; }
    .dg-panel {
      container: gate / inline-size; margin-block: 20px; font-size: 14px; line-height: 1.45;
      background: var(--ms-surface); border-radius: var(--ms-radius); border: 1px solid var(--ms-hairline);
      box-shadow: var(--ms-shadow); overflow-wrap: anywhere; text-wrap: wrap;
    }
    .dg-panel > * { --pad: clamp(12px, 1.65cqi, 16px); }
    .dg-panel :is(div,section,button) { min-inline-size: 0; }
    .dg-bar, .dg-title, .dg-read > div { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px; }
    .dg-bar { padding: 10px var(--pad); color: var(--ms-ink-muted); font-size: 13px; }
    .dg-bar strong, .dg-receipt strong, .dg-read span { color: var(--ms-ink); }
    .dg-bar strong, .dg-badge, .dg-cue, .dg-read, .dg-check, .dg-ack, .dg-receipt {
      font: 500 12px/1.55 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums;
    }
    .dg-grid {
      display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 10px;
      background: var(--ms-well); border-block: 1px solid var(--ms-hairline); padding: var(--pad);
    }
    .dg-card { display: flex; flex-direction: column; background: var(--ms-surface); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); padding: var(--pad); }
    .dg-card h3 { font-size: 18px; line-height: 1.3; margin: 0; }
    .dg-badge, .dg-mode { padding: 3px 8px; border-radius: 20px; white-space: nowrap; }
    .dg-badge { background: var(--ms-well); }
    .dg-cue, .dg-read, .dg-receipt { color: var(--ms-ink-muted); }
    .dg-cue { margin-block: 6px 10px; }
    .dg-arrow { font-family: var(--ms-font); }
    .dg-read { display: grid; gap: 8px; border-block: 1px solid var(--ms-hairline); padding-block: 12px; }
    .dg-read > div:first-child { justify-content: start; column-gap: 1ch; }
    .dg-read strong { color: var(--ms-ink); }
    .dg-read [data-mode=open] { color: var(--ms-ok); background: var(--ms-ok-soft); }
    .dg-read [data-mode=canary] { color: var(--ms-warn); background: var(--ms-warn-soft); }
    .dg-read [data-mode=frozen] { color: var(--ms-error); background: var(--ms-error-soft); }
    .dg-read [data-changed=true] { box-shadow: inset 0 0 0 1px currentColor; }
    .dg-check, .dg-ack { margin-block: 12px; padding: 5px 6px; background: var(--ms-well); border-radius: 5px; text-align: center; }
    .dg-check[data-same=false] { background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .dg-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; margin-block-start: auto; }
    .dg-actions button:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .dg-actions button { padding-inline: 4px; }
    .dg-panel button {
      padding-block: 7px; min-block-size: 38px; font-size: 13px; line-height: 1.35; font-weight: 560;
      background: var(--ms-surface-raised); color: var(--ms-ink); border: 1px solid var(--ms-border);
      border-radius: var(--ms-inner); cursor: pointer; scroll-margin-block-start: calc(var(--ms-header) + 16px);
    }
    .dg-panel button:disabled { cursor: default; color: var(--ms-ink-muted); background: var(--ms-well); border-color: var(--ms-hairline); }
    .dg-panel button:enabled:hover { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); }
    .dg-panel button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .dg-panel [data-suggested="true"] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
    .dg-bar button { padding-inline: 10px; }
    .dg-bar button::before { content: "↺ " / ""; }
    .dg-receipt { display: grid; gap: 8px; padding: 12px var(--pad); }
    .dg-receipt strong { font-weight: 600; }
    .dg-summary { color: var(--ms-accent); }
    .dg-summary-item { white-space: nowrap; }
    @container gate (width < 870px) {
      .dg-bar { display: grid; grid-template-columns: minmax(0,1fr) auto; }
      .dg-bar button { grid-column: 2; grid-row: 1 / 3; }
      .dg-bar span:last-of-type { grid-column: 1 / -1; }
    }
    @container gate (736px <= width < 860px) {
      .dg-card { padding-inline: 10px; }
      .dg-card h3 { font-size: 16px; }
      .dg-actions button { font-size: 12px; }
      .dg-badge { padding-inline: 5px; }
      .dg-check, .dg-ack { padding-inline: 2px; }
    }
    @container gate (width < 736px) {
      .dg-grid { grid-template-columns: minmax(0,1fr); }
      .dg-actions button { min-block-size: 44px; padding-inline: 5px; }
    }
    @media (width < 460px) {
      .ms-prose > section > ul { padding-inline-start: 1em; }
      .ms-lesson-article .ms-inline-code { font-size: .82em; }
    }
  }
}`
