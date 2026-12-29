export const styles = `
@layer site-components {
  @scope ([data-lesson="multiplicity/fixed-families"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article { --ms-measure: 64ch; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-lesson-prose .ms-prose > section > :is(.ms-table-scroll,figure,.ms-source-fold,.ff-lab) { max-inline-size: 60rem; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; word-break: normal;
      padding-inline-start: 0; text-indent: 0; font-variant-ligatures: none;
    }
    .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap: anywhere; }
    .ms-lesson-prose .ms-prose .ms-table-scroll td { overflow-wrap: normal; }
    .ff-lab {
      container: ff / inline-size; margin-block: 20px; border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); background: var(--ms-surface); box-shadow: var(--ms-shadow);
      font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums;
    }
    .ff-lab > * { --pad: clamp(12px, 2.2cqi, 20px); }
    .ff-bar, .ff-policy, .ff-switch, .ff-actions, .ff-line, .ff-trace, .ff-query {
      display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
    }
    .ff-bar { padding: 16px var(--pad) 12px; }
    .ff-lab button {
      scroll-margin-block-start: calc(var(--ms-header) + 12px);
      min-block-size: 38px; min-inline-size: 42px; padding: 5px 12px;
      font-size: 13px; font-weight: 560; line-height: 1.3;
      background: var(--ms-surface-raised); border: 1px solid var(--ms-border);
      border-radius: 6px; box-shadow: var(--ms-key-shadow);
    }
    .ff-lab button:hover:where(:enabled) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .ff-lab button:active:enabled { box-shadow: none; transform: translateY(1px); }
    .ff-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .ff-lab button:disabled { box-shadow: none; border-style: dashed; color: var(--ms-ink-muted); background: var(--ms-well); }
    .ff-policy { gap: 8px 14px; padding: 0 var(--pad) 16px; }
    .ff-switch { background: var(--ms-well); border-radius: 10px; padding: 3px; gap: 2px; border: 1px solid var(--ms-hairline); }
    .ff-switch button { background: transparent; box-shadow: none; border-color: transparent; }
    .ff-bar button[aria-pressed="true"] {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent);
    }
    .ff-bar button[data-emphasis="primary"], .ff-switch button[aria-pressed="true"] {
      color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
    }
    .ff-lab button:is([aria-pressed="true"],[data-emphasis="primary"]):hover { text-decoration: underline; text-underline-offset: 3px; }
    .ff-lab small, .ff-note, .ff-trace, .ff-query { font-size: 13px; color: var(--ms-ink-muted); }
    .ff-policy small { flex: 1 1 12rem; text-wrap: pretty; }
    .ff-grid { display: grid; grid-template-columns: minmax(0,1.15fr) minmax(0,.85fr); border-block: 1px solid var(--ms-hairline); }
    .ff-roster, .ff-barrier { padding: var(--pad); }
    .ff-keys { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin-block-end: 14px; align-items: baseline; }
    .ff-keys span, .ff-key, .ff-query, .ff-value, .ff-line strong, .ff-result, .ff-log > div:not(.ff-note), .ff-trace {
      font-family: var(--ms-mono); font-variant-ligatures: none;
    }
    .ff-keys span { font-size: 13px; }
    .ff-keys strong:first-child { color: var(--ms-ink-muted); }
    .ff-drift { color: var(--ms-warn); margin-block: -6px 12px; font-size: 13px; }
    .ff-member {
      display: grid; grid-template-columns: minmax(94px,1fr) auto minmax(174px,1.65fr); gap: 8px;
      align-items: center; border-block-start: 1px solid var(--ms-hairline); padding-block: 10px;
    }
    .ff-key { display: grid; font-size: 15px; }
    .ff-key small { font-size: 12px; }
    [data-state="Running"] { --tone: var(--ms-accent); }
    [data-state="Success"] { --tone: var(--ms-ok); }
    [data-state="Failure"] { --tone: var(--ms-warn); }
    [data-state="Defect"] { --tone: var(--ms-error); }
    .ff-status { color: var(--tone); font-weight: 560; font-size: 13px; }
    .ff-status::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: currentColor; margin-inline-end: 6px; }
    .ff-actions { justify-content: end; gap: 6px; }
    .ff-actions button { padding-inline: 10px; }
    .ff-value { text-align: end; font-size: 12px; min-block-size: 38px; align-content: center; }
    .ff-query { justify-content: space-between; padding-block-start: 12px; border-block-start: 1px solid var(--ms-hairline); font-size: 12px; }
    .ff-zero { padding-block: 10px 18px; }
    .ff-barrier { background: var(--ms-well); border-inline-start: 1px solid var(--ms-hairline); }
    .ff-line { justify-content: space-between; font-size: 16px; }
    .ff-badge { border: 1px solid transparent; font: 590 13px/1.5 var(--ms-font); border-radius: 99px; padding: 4px 10px; color: var(--ms-error); background: var(--ms-error-soft); }
    .ff-badge[data-phase="Checking"] { color: var(--ms-accent); background: var(--ms-accent-soft); }
    .ff-badge[data-phase="Reviewed"] { color: var(--ms-ok); background: var(--ms-ok-soft); }
    .ff-progress { display: flex; gap: 5px; margin-block: 18px 12px; }
    .ff-progress span { flex: 1; block-size: 7px; background: var(--tone); border-radius: 2px; }
    .ff-progress [data-state="Running"] { background: var(--ms-hairline); }
    .ff-result, .ff-suppressed { margin-block-start: 12px; font-size: 13px; }
    .ff-result pre { white-space: pre-wrap; font: inherit; line-height: 1.65; }
    .ff-suppressed { color: var(--ms-error); }
    .ff-log { margin-block-start: 20px; border-block-start: 1px solid var(--ms-hairline); padding-block-start: 14px; }
    .ff-log small { margin-inline-start: 10px; }
    .ff-log > div { margin-block-start: 6px; font-size: 13px; }
    .ff-trace { padding: 12px var(--pad); gap: 4px 16px; }
    .ff-trace strong { color: var(--ms-ink); }
    .ff-trace span { margin: 0; }
    @container ff (width < 820px) {
      .ff-member { grid-template-columns: 1fr 72px minmax(155px,1.6fr); }
      .ff-actions button { padding-inline: 7px; }
      .ff-bar button { flex: 1 0 auto; }
    }
    @container ff (width >= 740px) {
      .ff-bar [data-command="Abort"] { margin-inline-start: auto; }
    }
    @container ff (width < 740px) {
      .ff-bar { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
      .ff-bar button { inline-size: 100%; }
    }
    @container ff (width < 720px) {
      .ff-grid { grid-template-columns: minmax(0,1fr); }
      .ff-barrier { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
      .ff-member { grid-template-columns: 1fr auto 1.6fr; }
    }
    @container ff (width < 540px) {
      .ff-bar, .ff-policy { gap: 6px; padding-block: 10px 8px; }
      .ff-policy { padding-block-start: 0; }
      .ff-bar, .ff-switch { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
      .ff-bar button, .ff-switch button { margin: 0; padding-inline: 4px; inline-size: 100%; }
      .ff-switch { inline-size: 100%; }
      .ff-switch button:last-child { grid-column: 1/-1; }
      .ff-keys { gap: 6px 10px; }
      .ff-member { grid-template-columns: 1fr auto; }
      .ff-key { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
      .ff-actions, .ff-value { grid-column: 1/-1; text-align: start; }
      .ff-actions button { flex: 1; }
      .ff-trace { font-size: 12px; }
      .ff-result, .ff-log > div { font-size: 12px; }
    }
    @container ff (width < 320px) {
      .ff-bar button { font-size: 12px; }
    }
    @media (forced-colors: active) {
      .ff-lab { --ms-accent: CanvasText; }
      .ff-lab button:focus-visible { outline-color: CanvasText; }
      .ff-badge { border: 1px solid CanvasText; }
      .ff-status::before {
        forced-color-adjust: none; color: CanvasText; box-sizing: border-box;
        border: 3.5px solid currentColor; background: currentColor;
      }
      [data-state="Running"] .ff-status::before { border-width: 1.5px; background: transparent; }
      .ff-bar button[aria-pressed="true"] { text-decoration: underline; text-underline-offset: 3px; }
      .ff-switch button:not([aria-pressed="true"]) {
        forced-color-adjust: none; background: Canvas; color: CanvasText; border-color: transparent;
      }
      .ff-switch button:hover { text-decoration: underline; text-underline-offset: 3px; }
      .ff-bar button[data-emphasis="primary"], .ff-switch button[aria-pressed="true"] {
        forced-color-adjust: none; background: SelectedItem; color: SelectedItemText; border-color: SelectedItem;
      }
      .ff-progress span { forced-color-adjust: none; background: CanvasText; }
      .ff-progress [data-state="Running"] { border: 1px dashed CanvasText; background: Canvas; }
    }
  }
}
`
