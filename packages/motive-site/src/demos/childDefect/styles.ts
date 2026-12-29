export const styles = `
@layer site-components {
  @scope ([data-lesson="supervision/child-defect"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article { --ms-measure: 70ch; }
    .ms-lesson-intro .ms-eyebrow, .ms-lesson-intro .ms-lesson-context:empty { display: none; }
    .ms-lesson-article > :is(.ms-lesson-intro,div:has(> .ms-lesson-prose),.ms-pagination) {
      max-inline-size: 56em; margin-inline: auto;
    }
    .ms-lesson-article .ms-lesson-prose { max-inline-size: 56em; margin-block-start: 36px; }
    .ms-lesson-prose .ms-prose h2 {
      max-inline-size: 44ch; font-size: clamp(22px,2vw,28px); line-height: 1.23; text-wrap: balance;
    }
    .ms-lesson-prose .ms-prose :is(p,li) { line-height: 1.65; text-wrap: pretty; }
    .ms-lesson-prose .ms-prose li + li { margin-block-start: .9em; }
    .ms-lesson-prose .ms-prose :is(.ms-inline-code,td,th) {
      white-space: normal; overflow-wrap: anywhere; font-variant-ligatures: none;
    }
    .ms-lesson-prose .ms-prose :is(.ms-source-fold,figure) { max-inline-size: 100%; }
    .ms-lesson-prose figure .ms-code-scroll { overflow-x: auto; overscroll-behavior-inline: contain; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-code-scroll .ms-source {
      white-space: pre; overflow-wrap: normal; text-indent: 0; padding-inline-start: 0;
    }
    .ms-prose a { display: inline-block; min-block-size: 24px; }
    @media (width < 560px) {
      .ms-lesson-prose .ms-table-scroll table { display: block; }
      .ms-lesson-prose .ms-inline-code { box-decoration-break: slice; }
    }
    .cd-instrument {
      --cd-pad: clamp(12px,2.25cqi,20px);
      --cd-line: color-mix(in srgb, var(--ms-ink) 50%,var(--ms-border));
      container: cd / inline-size; margin-block: 30px 12px; background: var(--ms-surface);
      border: 1px solid var(--ms-border); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font: 480 14px/1.48 var(--ms-font); font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere; text-wrap: pretty;
    }
    .cd-instrument * { min-inline-size: 0; }
    .cd-title,.cd-row,.cd-actions,.cd-report label,.cd-edge {
      display: flex; align-items: center; gap: 5px 10px;
    }
    .cd-title { justify-content: space-between; padding: 14px var(--cd-pad) 0; }
    .ms-prose .cd-title h3 { margin: 0; font-size: clamp(17px,2.25cqi,20px); line-height: 1.3; text-wrap: balance; }
    .cd-instrument button {
      min-height: 42px; padding: 7px 10px; background: var(--ms-surface-raised); color: var(--ms-ink);
      border: 1px solid var(--cd-line); border-radius: var(--ms-key); transition: none;
      font: 565 13px/1.35 var(--ms-font); text-wrap: balance; touch-action: manipulation;
    }
    .cd-instrument [data-command="reset"] { flex: none; background: transparent; }
    .cd-controls,.cd-report,.cd-ready,.cd-compare,.cd-record,.cd-result,.cd-field,.cd-lab,.cd-rules {
      display: grid; align-content: start; gap: 12px;
    }
    .cd-controls,.cd-report,.cd-stack,.cd-lab { padding: var(--cd-pad); }
    .cd-options { display: grid; grid-template-columns: repeat(4,1fr); gap: 6px; }
    .cd-instrument [aria-pressed="true"] { color: var(--ms-accent); background: var(--ms-accent-subtle);
      border-color: currentColor; box-shadow: inset 0 0 0 1px; }
    .cd-instrument button:not([aria-disabled]):is(:hover,:focus-visible) {
      border-color: var(--ms-accent); box-shadow: 0 0 0 1px var(--ms-accent);
    }
    .cd-instrument :is(input,button):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
    .cd-actions { flex-wrap: wrap; gap: 8px; }
    .cd-actions button { padding-inline: 16px; box-shadow: var(--ms-key-shadow); }
    .cd-actions button:first-child:not([aria-disabled]) {
      color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
    }
    .cd-instrument button[aria-disabled="true"] {
      border-style: dashed; background: var(--ms-well); color: var(--ms-ink-muted); cursor: not-allowed; box-shadow: none;
    }
    .cd-body { display: grid; grid-template-columns: 55fr 45fr; border-block-start: 1px solid var(--ms-hairline); }
    [data-explorable="precedence"] .cd-body { grid-template-columns: 1fr 1fr; }
    .cd-stack,.cd-lab { background: var(--ms-well); border-end-start-radius: var(--ms-radius); }
    .cd-stack { display: grid; align-content: start; }
    .cd-node,.cd-hierarchy,.cd-rules {
      border-radius: var(--ms-inner); padding: 12px 14px;
      border: 1px solid var(--ms-border); background: var(--ms-surface-raised);
    }
    .cd-node { display: grid; gap: 5px; }
    .cd-node strong,.cd-result strong,.cd-ready strong { font-size: 16px; font-weight: 650; }
    .cd-node[data-caught="true"] { border-color: var(--ms-ok); box-shadow: inset 0 0 0 1px var(--ms-ok); }
    .cd-row { flex-wrap: wrap; }
    .cd-prompt,.cd-tier,.cd-id,.cd-previous,.cd-caption,.cd-work,.cd-field > :first-child { color: var(--ms-ink-muted); }
    .cd-tier,.cd-previous,.cd-caption { font-size: 13px; }
    .cd-id,.cd-mono,.cd-work,.cd-count,.cd-rules,.cd-branch {
      font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums;
      font-variant-ligatures: none; white-space: pre-wrap;
    }
    .cd-id { font-size: 12px; }
    .cd-node .cd-id,.cd-status,.cd-ready .cd-mono { margin-inline-start: auto; }
    .cd-status,.cd-catch,.cd-edge[data-up="true"],.cd-result .cd-mono,.cd-rules [data-rule="winner"] {
      color: var(--ms-ok); font-weight: 650;
    }
    .cd-status { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; }
    .cd-status::before {
      content: ""; width: 7px; height: 7px; flex: none; border-radius: 50%; background: currentColor;
    }
    [data-status="Escalated"] .cd-status,.cd-edge[data-up="true"] { color: var(--ms-warn); }
    [data-status="Parked"] { border: 1px dashed var(--ms-error); }
    [data-status="Parked"] .cd-status,.cd-result[data-parked="true"] .cd-mono,.cd-instrument [role="alert"] { color: var(--ms-error); }
    .cd-edge { padding-inline-start: 20px; color: var(--ms-ink-muted); }
    .cd-report { border-inline-start: 1px solid var(--ms-hairline); gap: 14px; }
    .cd-field,.cd-result { gap: 3px; }
    .cd-record,.cd-compare { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; gap: 10px; }
    .cd-note { border-inline-start: 3px solid var(--ms-warn); padding-inline-start: 10px; }
    .cd-report label { cursor: pointer; min-height: 38px; }
    .cd-report input { width: 24px; height: 24px; flex: none; margin: 0; accent-color: var(--ms-accent); }
    .cd-branch { margin-top: 8px; padding-inline-start: 12px; border-inline-start: 2px solid var(--ms-accent); }
    .cd-regions { display: grid; grid-template-columns: auto 1fr; gap: 8px; margin-top: 6px; }
    .cd-regions > div { background: var(--ms-well); padding: 8px; border-radius: var(--ms-key); }
    .cd-scope { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; }
    .cd-scope .cd-catch { font: 650 13px/1.4 var(--ms-font); }
    .cd-rules { gap: 10px; }
    .cd-rules [data-rule] { display: grid; justify-items: start; gap: 3px; }
    .cd-owner {
      padding: 2px 6px; background: var(--ms-well); border-radius: var(--ms-key);
      font: 600 12px/1.4 var(--ms-font);
    }
    .cd-rules [data-rule="bypassed"] { color: var(--ms-ink-muted); }
    .cd-rules [data-rule="bypassed"] > :last-child { text-decoration: line-through; }
    .cd-rules [data-rule="winner"] { border-inline-start: 3px solid currentColor; padding-inline-start: 8px; }
    @container cd (width < 680px) {
      .cd-stack { border-end-start-radius: 0; }
      .cd-options { grid-template-columns: 1fr 1fr; }
      [data-explorable="escalation"] .cd-body { grid-template-columns: 1fr; }
      [data-explorable="escalation"] .cd-report { border: 0; border-block-start: 1px solid var(--ms-hairline); }
    }
    @container cd (width < 640px) {
      .cd-lab { border-end-start-radius: 0; }
      [data-explorable="precedence"] .cd-body { grid-template-columns: 1fr; }
      .cd-report { border: 0; border-block-start: 1px solid var(--ms-hairline); }
    }
    @container cd (width < 400px) {
      .cd-regions { grid-template-columns: 1fr; }
      .cd-actions { display: grid; }
      .cd-instrument button { padding-inline: 6px; }
      .cd-node,.cd-rules,.cd-hierarchy { padding: 10px; }
      .cd-node .cd-id { margin-inline-start: 0; }
      .cd-edge { padding-inline-start: 10px; }
      .cd-row { gap: 3px 7px; }
    }
    @media (forced-colors: active) {
      .cd-instrument button { border-color: ButtonText; }
      .cd-instrument button[aria-pressed="true"],.cd-actions button:first-child:not([aria-disabled]) {
        forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight;
        box-shadow: none;
      }
      .cd-instrument :is(input,button):focus-visible { outline-color: Highlight; }
      .cd-node[data-caught="true"] { border: 2px solid Highlight; }
      .cd-node[data-status="Parked"] { border: 2px dashed CanvasText; }
      .cd-instrument button[aria-disabled] { color: GrayText; border-color: GrayText; }
    }
  }
}
`
