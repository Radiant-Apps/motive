export const styles = `
@layer site-components {
  @scope ([data-lesson="child-charts/child-charts-and-spawn"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article > * { max-inline-size: 68rem; }
    .ms-lesson-prose .ms-prose :is(figure, .ms-source-fold) { max-inline-size: none; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; padding-inline-start: 0; text-indent: 0;
    }
    #when-to-spawn td:first-child code { white-space: nowrap; }
    @media (width >= 560px) {
      #when-to-spawn figure { margin-block: 1em; }
      #when-to-spawn td { padding-block: 7px; line-height: 1.4; }
    }
    @media (width < 560px) {
      #when-to-spawn .ms-code-scroll pre { padding-block-end: 18px; }
      #when-to-spawn tbody tr + tr { border-block-start: 2px solid color-mix(in srgb, var(--ms-border), var(--ms-ink-muted) 25%); }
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
    .sp-gate > :is(button, .sp-complete) { inline-size: 16em; min-block-size: 38px; font-size: 13px; }
    .sp-gate + .sp-grid .sp-card { min-block-size: 13em; }
    .sp-gate + .sp-grid .sp-empty + .sp-fact { margin-block-start: auto; }
    .sp-complete {
      display: flex; align-items: center; justify-content: center; gap: 6px;
      font-weight: 650; color: var(--ms-ok);
    }
    .sp-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; padding-inline: var(--pad); }
    .sp-card {
      display: flex; flex-direction: column; gap: 8px; padding: var(--pad);
      background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: 9px;
    }
    .sp-card:not([data-status]) { border-style: dashed; }
    .sp-row, .sp-empty, .sp-id, .sp-fact { color: var(--ms-ink-muted); font-size: 13px; }
    .sp-row strong, .sp-fact strong { color: var(--ms-ink); font-weight: 580; }
    .sp-badge, .sp-receipt, .sp-id, .sp-fact strong { font-family: var(--ms-mono); font-variant-ligatures: none; }
    .sp-badge { color: var(--ms-accent); font-size: 12px; font-weight: 600; }
    [data-status="Done"] .sp-badge { color: var(--ms-ok); }
    :is([data-status="Error"], [data-status="Cancelled"]) .sp-badge { color: var(--ms-error); }
    .sp-card .sp-state { font: 600 18px/24px var(--ms-mono); font-variant-ligatures: none; }
    .sp-id { font-size: 12px; white-space: nowrap; }
    .sp-empty { padding-block: 26px; text-align: center; }
    .sp-fact { align-items: baseline; gap: 2px 8px; }
    .sp-fact strong { font-size: 12px; }
    .sp-card .sp-fact { display: grid; grid-template-columns: auto minmax(0, 1fr); }
    .sp-card .sp-fact strong { text-align: end; text-wrap: balance; }
    .sp-slot summary { color: var(--ms-ink-muted); font-size: 13px; padding-block: 3px; }
    .sp-slot code { display: block; margin-block-start: 4px; font-size: 12px; }
    .sp-actions { margin-block-start: auto; padding-block-start: 8px; gap: 8px; }
    .sp-instrument button {
      min-block-size: 38px; padding: 6px 12px; border-radius: 6px;
      scroll-margin-block-start: calc(var(--ms-header) + 12px);
      border: 1px solid var(--ms-ink-muted); background: var(--ms-surface-raised);
    }
    .sp-actions button { flex: 1 1 auto; padding-inline: 6px; }
    .sp-instrument :is(.sp-gate button, [data-command="Begin"], [data-command="Approve"]) {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .sp-instrument button:hover { text-decoration: underline; text-underline-offset: 3px; }
    .sp-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
    .sp-receipt, .sp-opening { padding: var(--pad); font-size: 13px; }
    .sp-receipt[data-tone="error"] { color: var(--ms-error); font-weight: 600; }
    @container spawn (width < 660px) {
      .sp-grid { grid-template-columns: minmax(0,1fr); gap: 8px; }
      .sp-row, .sp-fact { font-size: 12px; }
      .sp-card { gap: 5px; }
      .sp-heading h3 { font-size: 16px; }
      .sp-empty { padding-block: 18px; }
      .sp-gate + .sp-grid .sp-card { min-block-size: 10.25em; }
      .sp-actions button { flex-basis: 100%; }
      .sp-gate > :is(button, .sp-complete) { inline-size: 100%; }
      .sp-fields { display: grid; gap: 5px; }
      .sp-fields .sp-fact strong { justify-self: end; max-inline-size: 28ch; }
    }
    @container spawn (width < 420px) {
      .sp-gate ~ .sp-receipt { min-block-size: calc(2lh + 2 * var(--pad)); align-content: center; }
    }
    @media (forced-colors: active) {
      :scope { color-scheme: light dark; }
      :is(.ms-prose, .ms-pagination) a, .ms-pagination a span {
        color: LinkText; text-decoration-color: currentColor;
      }
      :scope .ms-doc-section a[aria-current="page"] {
        forced-color-adjust: none; color: HighlightText; background: Highlight;
        border-inline-start-color: HighlightText; text-decoration: underline;
      }
      .sp-instrument :is(.sp-badge, .sp-complete) { color: CanvasText; }
      .sp-instrument :is(button, .sp-gate button, [data-command="Begin"], [data-command="Approve"]) {
        background: ButtonFace; color: ButtonText; border: 1px solid ButtonText;
      }
      .sp-instrument button:focus-visible { outline-color: Highlight; }
    }
    @media (prefers-reduced-motion: reduce) {
      .sp-instrument button { transition: none; }
    }
  }
}`
