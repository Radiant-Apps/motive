export const styles = `
@layer site-components {
  @scope ([data-lesson="operations/incidents-and-parking"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article { --ms-measure: 68ch; }
    .ms-lesson-intro .ms-lesson-context:empty { display: none; }
    .ms-lesson-article > :is(.ms-lesson-intro, div:has(> .ms-lesson-prose), .ms-pagination) {
      max-inline-size: 56em; margin-inline: auto;
    }
    .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size: none; }
    .ms-lesson-article .ms-lesson-prose { max-inline-size: 56em; margin-block-start: 36px; }
    .ms-lesson-prose .ms-prose h2 {
      max-inline-size: 42ch; font-size: clamp(22px, 2vw, 28px); line-height: 1.22; text-wrap: balance;
    }
    .ms-lesson-prose .ms-prose :is(p,li) { line-height: 1.62; text-wrap: pretty; }
    .ms-lesson-prose .ms-prose li + li { margin-block-start: .85em; }
    .ms-lesson-prose .ms-prose :is(.ms-source-fold,figure) { max-inline-size: 100%; }
    .ms-lesson-prose .ms-prose .ms-inline-code {
      overflow-wrap: normal; word-break: normal; font-variant-ligatures: none;
    }
    .ms-lesson-prose figure .ms-code-scroll, .ms-lesson-prose figure .ms-code-scroll pre {
      white-space: pre; overflow-x: auto; overflow-wrap: normal; font-variant-ligatures: none;
      overscroll-behavior-inline: contain;
    }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; text-indent: 0; padding-inline-start: 0;
    }
    #operator-recovery td[data-column="Outcome"] .ms-inline-code { white-space: nowrap; }
    @media (width >= 768px) {
      #operator-recovery td[data-column="Outcome"] { min-width: max-content; }
    }
    @media (width < 560px) {
      .ms-lesson-prose .ms-prose .ms-inline-code {
        display: inline-block; max-inline-size: 100%; vertical-align: middle;
        overflow-x: auto; line-height: 1.4;
      }
      .ms-lesson-prose .ms-table-scroll table { display: block; }
    }

    .ip-instrument {
      container: ip / inline-size; margin-block: 28px 12px; background: var(--ms-surface);
      border: 1px solid var(--ms-border); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font: 480 14px/1.48 var(--ms-font); font-variant-numeric: tabular-nums; overflow-wrap: normal;
      --ip-pad: clamp(12px, 2.5cqi, 22px);
    }
    .ip-title, .ip-line {
      display: flex; justify-content: space-between; align-items: center; gap: 5px 12px;
    }
    .ip-title { padding: 10px var(--ip-pad); border-bottom: 1px solid var(--ms-hairline); }
    .ms-prose .ip-title h3 { margin: 0; font-size: clamp(17px, 2.3cqi, 20px); line-height: 1.3; }
    .ip-instrument button {
      min-block-size: 42px; background: var(--ms-surface-raised); border: 1px solid var(--ms-border);
      box-shadow: var(--ms-key-shadow); padding: 7px 10px; border-radius: var(--ms-key);
      text-wrap: balance; font: 555 13px/1.4 var(--ms-font); touch-action: manipulation;
    }
    .ip-instrument [data-command="Reset"] {
      flex: none; background: transparent; box-shadow: none; color: var(--ms-ink-muted);
      border-color: transparent; padding-inline: 6px;
    }
    .ip-instrument button[aria-pressed="true"] {
      box-shadow: none; background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor;
    }
    .ip-instrument :is([data-command="fix"], [data-command="queue"]) {
      justify-content: space-between; text-align: start;
    }
    .ip-instrument :is([data-command="fix"], [data-command="queue"]) span {
      flex: none; min-inline-size: 3em; text-align: center;
      padding: 2px 6px; border-radius: 12px; background: var(--ms-well); color: var(--ms-ink-muted);
    }
    .ip-instrument :is([data-command="fix"], [data-command="queue"])[aria-pressed="true"]:not([aria-disabled]) span,
    .ip-instrument [data-command="redrive"]:not([aria-disabled]) {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .ip-instrument [data-command="interrupt"] { color: var(--ms-error); border-color: color-mix(in srgb, currentColor 52%,var(--ms-border)); }
    .ip-instrument button:not([aria-disabled]):is(:hover,:focus-visible) {
      border-color: var(--ms-accent); box-shadow: 0 0 0 1px var(--ms-accent);
    }
    .ip-instrument button[aria-disabled] {
      cursor: not-allowed; background: var(--ms-well);
      color: color-mix(in srgb, var(--ms-ink-muted) 80%, var(--ms-well));
      border-color: var(--ms-hairline); box-shadow: none;
    }
    .ip-instrument button[aria-disabled][aria-pressed] span:not(.ip-id) {
      background: var(--ms-hairline); color: inherit;
    }
    .ip-controls, .ip-pane, .ip-readout {
      display: grid; align-content: start; gap: 14px; padding: var(--ip-pad);
    }
    .ip-options, .ip-triggers, .ip-mutations { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .ip-controls .ip-options { gap: 0; border-radius: var(--ms-key); background: var(--ms-well); }
    .ip-controls .ip-options button { box-shadow: none; }
    .ip-controls .ip-options button:first-child { border-start-end-radius: 0; border-end-end-radius: 0; }
    .ip-controls .ip-options button:last-child { border-start-start-radius: 0; border-end-start-radius: 0; }
    .ip-triggers { grid-template-columns: repeat(3, 1fr); }
    .ip-probes .ip-triggers { grid-template-columns: 1fr 1.5fr 1fr; }
    .ip-probes { gap: 9px; padding-block: 12px; }
    .ip-pair { display: grid; grid-template-columns: 1fr 1fr; border-block-start: 1px solid var(--ms-hairline); }
    .ip-bench { grid-template-columns: 55fr 45fr; }
    .ip-pair > :last-child { border-inline-start: 1px solid var(--ms-hairline); }
    .ip-drawing {
      display: grid; place-items: center; padding: 16px 10px; border-end-start-radius: var(--ms-radius);
      background: radial-gradient(circle at center, color-mix(in srgb, var(--ms-border) 68%, transparent) .85px,transparent 1px) 50% 50% / 14px 14px var(--ms-well);
    }
    .ip-drawing svg { display: block; inline-size: min(100%,385px); block-size: auto; }
    .ip-drawing .ip-compact { display: none; }
    .ip-drawing text { fill: currentColor; font: 500 13px var(--ms-mono); font-variant-ligatures: none; }
    .ip-drawing .ip-name { font: 630 16px var(--ms-font); }
    .ip-drawing .ip-state { font-weight: 590; font-size: 15px; }
    .ip-drawing .ip-flag { fill: var(--ip-signal); font: 620 13px var(--ms-font); }
    .ip-node { --ip-signal: var(--ms-ok); }
    .ip-node circle { fill: var(--ip-signal); }
    .ip-node[data-status="Parked"] { --ip-signal: var(--ms-error); }
    .ip-node:is([data-status="Error"],[data-status="Escalated"]) { --ip-signal: var(--ms-warn); }
    .ip-frame { fill: var(--ms-surface-raised); stroke: var(--ms-border); }
    [data-status="Parked"] .ip-frame {
      fill: var(--ms-error-soft); stroke: var(--ms-error); stroke-width: 1.6; stroke-dasharray: 6 3;
    }
    .ip-seq { fill: var(--ms-ink-muted); }
    .ip-edge, .ip-outbox { color: var(--ms-ink-muted); --ip-signal: currentColor; }
    .ip-lane { fill: var(--ms-well); }
    .ip-outbox[data-failed="true"] { color: var(--ms-warn); }
    .ip-outbox[data-failed="true"] .ip-lane { fill: var(--ms-warn-soft); }
    .ip-edge text { paint-order: stroke; stroke: var(--ms-well); stroke-width: 5px; }
    .ip-edge path { stroke: currentColor; stroke-width: 1.65; fill: none; stroke-linecap: round; stroke-linejoin: round; }
    .ip-return path { stroke-width: 2.5; }
    .ip-return[data-tone="error"] path { stroke-dasharray: 5 4; }
    .ip-instrument [data-tone="ok"] { color: var(--ms-ok); }
    .ip-instrument [data-tone="warn"] { color: var(--ms-warn); }
    .ip-instrument [data-tone="error"] { color: var(--ms-error); }
    .ip-instrument [data-tone="muted"] { color: var(--ms-ink-muted); }
    .ip-instrument span[data-tone] { font-weight: 640; }
    .ip-line { flex-wrap: wrap; }
    .ip-notes, .ip-rotation {
      display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap;
      font: 500 13px/1.5 var(--ms-mono);
    }
    .ip-notes pre { flex: 1 1 24ch; }
    .ip-rotation { justify-content: space-between; }
    .ip-probes > .ip-line { justify-content: start; }
    .ip-probes > .ip-line [data-tone] { margin-inline-start: auto; }
    .ip-instrument { scroll-margin-block-start: calc(var(--ms-header) + 16px); }
    .ip-field, .ip-duties, .ip-held, .ip-held > div { display: grid; gap: 5px; }
    .ip-label, .ip-instrument small { color: var(--ms-ink-muted); font: 510 13px/1.45 var(--ms-font); }
    .ip-readout { align-content: center; }
    .ip-readout .ip-field + .ip-field, .ip-held { border-top: 1px solid var(--ms-hairline); padding-top: 12px; }
    .ip-id, .ip-line, .ip-held, .ip-result, .ip-timeline {
      font: 500 13px/1.55 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums;
    }
    .ip-id { white-space: nowrap; }
    .ip-full-id { white-space: normal; overflow-wrap: anywhere; }
    .ip-line strong, .ip-result summary, .ip-held strong { font-weight: 620; }
    .ip-instrument .ip-diagnostic {
      padding: 7px 10px; max-inline-size: 100%; white-space: pre-wrap; overflow-wrap: anywhere;
      font-variant-ligatures: none;
      font-size: 13px; line-height: 1.55; border-radius: var(--ms-key); background: var(--ms-well);
    }
    .ip-timeline {
      display: grid; gap: 3px; padding: 11px 12px; border-radius: var(--ms-key); background: var(--ms-well);
    }
    .ip-timeline > div { display: flex; flex-wrap: wrap; gap: 0 12px; }
    .ip-timeline > div span:first-child { color: var(--ms-ink-muted); min-inline-size: 3ch; }
    .ip-timeline > div span:last-child:not(:nth-child(2)) { color: var(--ms-accent); }
    .ip-actions { gap: 9px; padding-block: 10px; }
    .ip-actions .ip-options button { flex-direction: column; gap: 2px; }
    .ip-actions .ip-options .ip-id { font-size: 12px; }
    .ip-inspect { gap: 9px; padding-block: 12px; }
    .ip-lookup { display: grid; gap: 3px; font: 500 13px/1.45 var(--ms-mono); }
    .ip-lookup:empty { display: none; }
    .ip-record, .ip-summary { display: grid; gap: 7px; }
    .ip-record { padding: 10px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-key); }
    .ip-record > .ip-diagnostic {
      max-height: 22rem; overflow: auto; line-height: 1.3125rem;
      padding-block: 0; border-block: .5rem solid transparent;
    }
    .ip-record > .ip-line [data-tone] {
      padding: 2px 8px; border-radius: 12px; background: var(--ms-error-soft);
    }
    .ip-record[data-archived="true"] { background: var(--ms-well); color: var(--ms-ink-muted); }
    .ip-record[data-archived="true"] > .ip-line [data-tone] { background: var(--ms-hairline); }
    .ip-record[data-archived="true"] .ip-diagnostic { background: var(--ms-surface); }
    .ip-record .ip-options { grid-template-columns: 1fr 1fr; gap: 4px; }
    .ip-record button { min-block-size: 38px; padding-block: 4px; box-shadow: none; }
    .ip-lookup, .ip-result { overflow-wrap: anywhere; }
    .ip-result:not(:has(details)) { display: none; }
    .ip-result:has(details) { padding-block-start: 6px; border-block-start: 1px solid var(--ms-hairline); }
    .ip-instrument .ip-readout .ip-diagnostic { font-size: 12px; padding-inline: 8px; }
    .ip-actions .ip-rotation { font-size: 12px; }
    .ip-rotation .ip-id { font: inherit; }
    .ip-result summary { min-block-size: 32px; padding-block: 4px; }
    .ip-result .ip-line { margin-block-start: 5px; }
    @container ip (width < 770px) {
      .ip-actions .ip-options, .ip-mutations { grid-template-columns: 1fr; }
      .ip-actions .ip-options button { flex-direction: row; flex-wrap: wrap; gap: 4px 12px; }
    }
    @container ip (670px <= width < 770px) or (width < 360px) {
      .ip-instrument :is([data-command="fix"], [data-command="queue"]) {
        font-size: 12px; padding-inline: 7px; gap: 4px;
      }
    }
    @container ip (width < 305px) {
      .ip-instrument :is([data-command="fix"], [data-command="queue"]) {
        font-size: 11px; padding-inline: 5px;
      }
      .ip-actions { padding-inline: 7px; }
    }
    @container ip (width < 670px) {
      .ip-pair { grid-template-columns: 1fr; }
      .ip-pair > :last-child { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
      .ip-drawing { border-radius: 0; padding-block: 12px; }
      .ip-drawing .ip-compact { display: block; inline-size: min(100%,276px); }
      .ip-drawing .ip-wide { display: none; }
      .ip-mutations { grid-template-columns: repeat(auto-fit,minmax(min(194px,100%),1fr)); }
      .ip-probes .ip-triggers { grid-template-columns: 1fr; }
    }
    @container ip (width < 530px) {
      .ip-triggers, .ip-options { grid-template-columns: 1fr; }
      .ip-controls .ip-options button:first-child { border-radius: var(--ms-key) var(--ms-key) 0 0; }
      .ip-controls .ip-options button:last-child { border-radius: 0 0 var(--ms-key) var(--ms-key); }
      .ip-controls, .ip-pane { gap: 10px; }
      .ip-actions .ip-options button { flex-direction: column; }
      .ip-rotation { justify-content: start; flex-wrap: nowrap; gap: 5px; }
      .ip-rotation .ip-id { min-inline-size: 0; text-overflow: ellipsis; overflow: hidden; }
      .ip-duties .ip-line { overflow-x: auto; }
      .ip-timeline > div { display: grid; grid-template-columns: 3ch 1fr; gap: 0 6px; }
      .ip-timeline > div span:nth-child(3) { grid-column: 2; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .ip-instrument button:not([aria-disabled]):active { transform: translateY(1px); }
    }
    @media (forced-colors: active) {
      .ip-instrument [aria-pressed="true"] { outline: 2px solid Highlight; outline-offset: -4px; }
      .ip-drawing .ip-frame { fill: Canvas; stroke: CanvasText; }
      .ip-drawing text { fill: CanvasText; }
    }
  }
}
`
