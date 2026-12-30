export const styles = `
@layer site-components {
  @scope ([data-lesson="child-charts/child-charts-and-spawn"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article { --ms-measure: 64ch; }
    .ms-lesson-prose .ms-prose > section > :is(.ms-table-scroll, .ms-source-fold, .sp-instrument) { max-inline-size: 58rem; }
    #when-to-spawn { container: choice / inline-size; }
    #when-to-spawn td:first-child code { white-space: nowrap; }
    #when-to-spawn figure { max-inline-size: 64ch; }
    @container choice (width >= 64rem) {
      #when-to-spawn figure {
        float: inline-end; width: 43%; margin: 0 0 16px 3%;
      }
      #when-to-spawn p:not(:first-of-type) { max-inline-size: min(54%,64ch); }
      #when-to-spawn .ms-table-scroll { clear: both; }
    }
    .ms-source-fold summary { flex-wrap: wrap; min-block-size: 44px; }
    .ms-lesson-prose .ms-inline-code { overflow-wrap: anywhere; }
    .sp-instrument {
      container: spawn / inline-size; margin-block: 20px; overflow-wrap: anywhere;
      font: 400 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
      background: var(--ms-surface); border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    }
    .sp-instrument > * { --pad: clamp(12px, 2cqi, 18px); }
    .sp-heading, .sp-gate, .sp-row, .sp-actions, .sp-fact {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px;
    }
    .sp-heading { padding: 12px var(--pad); }
    .sp-heading h3 { font-size: 18px; margin: 0; }
    .sp-gate { padding: 0 var(--pad) var(--pad); }
    .sp-gate .sp-fact { justify-content: start; }
    .sp-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; padding-inline: var(--pad); }
    .sp-card {
      display: flex; flex-direction: column; gap: 8px; padding: var(--pad);
      background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: 9px;
    }
    .sp-card:not([data-status]) { border-style: dashed; }
    .sp-row, .sp-empty, .sp-id, .sp-fact { color: var(--ms-ink-muted); font-size: 13px; }
    .sp-row strong, .sp-fact strong { color: var(--ms-ink); font-weight: 580; }
    .sp-badge, .sp-state, .sp-receipt, .sp-id, .sp-fact strong { font-family: var(--ms-mono); font-variant-ligatures: none; }
    .sp-badge { color: var(--ms-accent); font-size: 12px; font-weight: 600; }
    [data-status="Done"] .sp-badge { color: var(--ms-ok); }
    :is([data-status="Error"], [data-status="Cancelled"]) .sp-badge { color: var(--ms-error); }
    .sp-state { font-size: clamp(16px, 2.4cqi, 20px); font-weight: 560; }
    .sp-id { font-size: 12px; word-break: break-all; }
    .sp-empty { margin-block: auto; padding-block: 16px; text-align: center; }
    .sp-fact { align-items: baseline; gap: 2px 8px; }
    .sp-fact strong { font-size: 12px; }
    .sp-slot summary { color: var(--ms-ink-muted); font-size: 13px; padding-block: 2px; }
    .sp-slot summary strong { float: inline-end; color: var(--ms-ink); font: 580 12px/1.6 var(--ms-mono); }
    .sp-slot code { display: block; margin-block-start: 4px; font-size: 12px; }
    .sp-actions { margin-block-start: auto; padding-block-start: 8px; gap: 8px; }
    .sp-instrument button {
      min-block-size: 38px; padding: 6px 12px; border-radius: 6px;
      scroll-margin-block-start: calc(var(--ms-header) + 12px);
      border: 1px solid var(--ms-ink-muted); background: var(--ms-surface-raised);
    }
    .sp-actions button { flex: 1 1 auto; }
    .sp-instrument :is(.sp-gate button, [data-command="Begin"]) {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .sp-instrument button:hover { text-decoration: underline; text-underline-offset: 3px; }
    .sp-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
    .sp-receipt, .sp-opening { padding: var(--pad); font-size: 13px; }
    @container spawn (width < 660px) {
      .sp-grid { grid-template-columns: minmax(0,1fr); gap: 8px; }
      .sp-row, .sp-fact { font-size: 12px; }
      .sp-card { gap: 5px; }
      .sp-heading h3 { font-size: 16px; }
      .sp-empty { padding-block: 6px; }
      .sp-actions button { flex: 1 1 0; padding-inline: 5px; }
      .sp-gate button { inline-size: 100%; }
    }
    @media (forced-colors: active) {
      .sp-instrument button { border-color: ButtonText; }
      .sp-instrument button:focus-visible { outline-color: Highlight; }
    }
    @media (prefers-reduced-motion: reduce) {
      .sp-instrument button { transition: none; }
    }
  }
}`
