import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/internal-descendant-transitions"]) {
  .ms-lesson-prose .ms-prose > section + section {
    border-block-start: 1px solid var(--ms-hairline);
    margin-block-start: 32px; padding-block-start: 24px;
  }
  .ms-lesson-prose .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
  .ms-prose h2 { max-inline-size: 42ch; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-prose :is(p,li) { line-height: 1.62; }
  ${hubSourceFold}
  .ms-lesson-article .ms-lesson-prose .ms-prose :is(.ms-source-fold,figure) { max-inline-size: none; }
  .ms-source-fold summary { min-block-size: 40px; }
  .ms-source-fold .ms-code-frame { margin: 0; --ms-syn-comment: var(--ms-ink-muted); }
  .ms-source-fold .ms-code-scroll { overflow-x: auto; }
  .ms-source-fold figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-source-fold figure .ms-code-scroll .ms-source {
    white-space: pre; overflow-wrap: normal; padding-inline-start: 0; text-indent: 0;
  }
  .ed-lab {
    container: editor / inline-size;
    scroll-margin-block-start: var(--ms-header);
    background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    margin-block: 24px; box-shadow: var(--ms-shadow); font-size: 14px;
    font-variant-numeric: tabular-nums lining-nums;
    --pad: clamp(10px, 1.25vw, 18px);
  }
  .ed-actions, .ed-path {
    display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
  }
  .ed-actions { padding: var(--pad); gap: 8px; }
  .ed-actions button {
    min-block-size: 40px; padding-inline: 14px; border: 1px solid var(--ms-border);
    font-weight: 610; box-shadow: var(--ms-key-shadow);
    scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .ed-actions [data-command=SelectProfile] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .ed-actions [data-command=Reset] { margin-inline-start: auto; gap: 0; }
  .ed-reset-detail { white-space: pre; }
  .ed-actions [data-command=ToggleLock] { min-inline-size: 12em; }
  .ed-actions button[aria-pressed=true] { background: var(--ms-warn-soft); color: var(--ms-warn); }
  .ed-actions button:hover:enabled { border-color: currentColor; }
  .ed-actions button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .ed-actions button:active:enabled { box-shadow: none; }
  .ed-actions button:disabled {
    background: var(--ms-well); color: var(--ms-ink-muted);
    border-color: var(--ms-hairline); box-shadow: none; font-weight: 500;
  }
  .ed-path {
    padding: 10px var(--pad); background: var(--ms-well);
    justify-content: space-between; border-block: 1px solid var(--ms-hairline);
    color: var(--ms-accent); font-weight: 600; font-size: 13px;
  }
  .ed-path:last-child { border-block-end: 0; border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius); }
  .ed-sequence > span { white-space: nowrap; }
  .ed-editor, .ed-workspace {
    display: grid; align-items: center; gap: 4px;
    border: 1px solid var(--ms-border); border-radius: 8px; padding: 4px 8px 8px;
    color: var(--ms-ink-muted); font-size: 12px;
  }
  .ed-workspace {
    grid-template-columns: 1fr auto; border: 2px solid; border-radius: 5px;
    color: var(--ms-accent); background: var(--ms-accent-subtle); padding: 6px 8px;
  }
  .ed-workspace[data-reentered=true] {
    color: var(--ms-warn); background: var(--ms-warn-soft); border-style: dashed;
  }
  .ed-workspace .ed-sequence { grid-area: 2 / 1 / auto / -1; color: var(--ms-ink); }
  .ed-shared { display: none; }
  .ed-event { color: var(--ms-ink-muted); }
  .ed-event code { color: var(--ms-ink); margin-inline-start: .15em; }
  .ms-prose .ed-lab table { margin: 0; }
  .ms-prose .ed-lab tr > :first-child { padding-inline-start: var(--pad); }
  .ms-prose .ed-lab tr > :where(:last-child) { padding-inline-end: var(--pad); }
  .ed-lab table :is(th,td) { padding: 9px var(--pad); vertical-align: middle; text-wrap: balance; }
  .ed-lab table :is(td,th) + :is(td,th) { border-inline-start: 1px solid var(--ms-hairline); }
  .ed-lab table thead th { border-block-start: 1px solid var(--ms-hairline); color: var(--ms-ink); font-weight: 640; font-size: 13px; }
  .ed-rule { display: block; margin-block-start: 4px; font: 500 12px/1.5 var(--ms-mono); color: var(--ms-ink-muted); }
  .ed-lab table tr > :first-child { width: 16%; }
  .ed-lab table thead th:last-child { width: 32%; }
  .ed-lab table tbody th { font-weight: 520; color: var(--ms-ink-muted); }
  .ed-lab table td, .ed-lab [data-field*="."] th {
    font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums;
  }
  .ed-lab .ed-none { color: var(--ms-ink-muted); }
  .ed-lab [data-domain=Workspace] { color: var(--ms-accent); font-weight: 660; }
  .ed-lab [data-domain=Editor] { color: var(--ms-warn); font-weight: 660; }
  .ed-lab [data-field="Workspace.draft"] th { overflow-wrap: normal; }
  .ed-lab table tr[data-field="Mounted work"] > * { border-block-end-color: var(--ms-border); }
  .ed-lab table tbody tr:last-child > * { border-block-end: 0; }
  .ed-lab :is(strong,[data-outcome],[data-life]) { font: 630 13px/1.5 var(--ms-font); }
  .ed-lab [data-life] {
    color: var(--ms-ok); background: var(--ms-ok-soft); border-radius: 6px;
    font-size: 12px; padding: 1px 7px;
  }
  .ed-lab [data-life=Restarted] { color: var(--ms-warn); background: var(--ms-warn-soft); }
  .ed-lab [data-outcome=Refused] { color: var(--ms-warn); }
  .ed-lab [data-changed=true] {
    color: var(--ms-warn); background: var(--ms-warn-soft);
    padding: 2px 7px; border-radius: 5px; font-weight: 650;
  }
  [data-explorable=editor-priority] table tr > :first-child { width: 40%; }
  .ed-candidates { border-block-start: 1px solid var(--ms-hairline); }
  .ed-label { padding: 6px var(--pad); font-size: 13px; font-weight: 600; }
  .ed-candidate {
    display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: 8px;
    padding: 8px var(--pad); color: var(--ms-ink-muted); font: 500 12px/1.5 var(--ms-mono);
  }
  .ed-candidate:is([data-status=Eligible],[data-status=Won]) {
    background: var(--ms-accent-subtle); color: var(--ms-accent);
  }
  .ed-candidate[data-status=Blocked] strong { color: var(--ms-warn); }
  @container editor (width >= 720px) {
    .ms-prose [data-explorable=editor-comparison] tr > :is(th,td):not(:first-child) { padding-inline: 10px; }
  }
  @container editor (width < 720px) {
    [data-explorable=editor-comparison] :is(table,tbody,thead) { display: block; }
    [data-explorable=editor-comparison] table tr {
      display: grid; grid-template-columns: repeat(3, minmax(0,1fr));
    }
    .ms-prose [data-explorable=editor-comparison] table tr > :is(th,td) {
      padding: 3px 6px 5px; width: auto; text-align: center; font-size: 12px;
    }
    .ms-prose [data-explorable=editor-comparison] table tr > th:first-child {
      grid-column: 1 / -1; width: auto; padding: 3px 3px 0; border-block-end: none;
    }
    [data-explorable=editor-comparison] table tr > th:first-child + * { border-inline-start: 0; }
    .ed-actions button { flex: 1 1 auto; padding-inline: 6px; }
    .ed-path { font-size: 12px; padding-block: 6px; justify-content: center; }
    .ed-shared, .ed-suffix { display: block; }
    .ed-shared { margin-block: 3px 6px; }
    .ed-call { display: none; }
    .ed-rule { font-size: 12px; line-height: 1.35; }
    [data-explorable=editor-comparison] table thead th { align-content: start; border-block-start: 0; }
    .ed-lab thead th:not(:first-child) > span { display: block; min-block-size: 2lh; }
    .ed-editor, .ed-workspace { gap: 1px; padding: 3px; font-size: 11px; }
    .ed-workspace { grid-template-columns: 1fr; }
    .ed-lab .ed-workspace strong { font-size: 12px; }
    .ed-workspace .ed-sequence { display: grid; align-content: center; min-block-size: 2lh; }
    [data-explorable=editor-priority] table :is(th,td) { font-size: 12px; }
  }
  @container editor (width < 480px) {
    .ed-actions [data-command=ToggleLock] { flex-basis: 100%; }
    .ed-reset-detail { display: none; }
    [data-explorable=editor-priority] table tr > :first-child { width: 44%; }
    .ed-actions button { font-size: 12px; }
  }
  @container editor (width < 338px) {
    [data-explorable=editor-priority] table { --pad: 7px; }
    [data-explorable=editor-priority] table tr > :first-child { width: 45%; }
    .ed-actions { gap: 6px; }
    [data-explorable=editor-priority] table :is(th,td) { padding-block: 4px; }
    .ed-label { padding-block: 3px; }
    .ed-candidate { padding-block: 4px; font-size: 11px; line-height: 1.4; }
    .ms-prose [data-explorable=editor-comparison] table tr > :is(th,td) { padding-inline: 3px; }
    .ed-editor, .ed-workspace { padding-inline: 2px; }
    .ed-lab [data-life] { padding-inline: 4px; }
  }
  @media (forced-colors:active) {
    .ms-prose a, .ms-pagination a {
      color: LinkText; background: Canvas; text-decoration: underline;
    }
    :scope .ms-doc-section a[aria-current=page] {
      forced-color-adjust: none; color: HighlightText; background: Highlight;
      border-inline-start-color: HighlightText; text-decoration: underline;
    }
    .ed-lab { --ms-accent: CanvasText; }
    .ms-source-fold .ms-file-type { color: CanvasText; }
    .ed-actions button, .ed-actions [data-command=SelectProfile], .ed-actions button[aria-pressed=true] {
      color: ButtonText; background: ButtonFace; border-color: ButtonText;
    }
    .ed-actions button:disabled {
      forced-color-adjust: none; color: CanvasText; background: Canvas; border: 1px dashed CanvasText;
    }
    .ed-actions button:focus-visible { outline: 2px solid ButtonText; outline-offset: 3px; }
    .ed-actions button[aria-pressed=true]:enabled { text-decoration: underline; }
    .ed-lab [data-life] { border: 1px solid currentColor; }
    .ed-lab [data-changed=true] { border: 2px solid CanvasText; font-weight: 750; }
    .ed-candidate:is([data-status=Eligible],[data-status=Won]) {
      forced-color-adjust: none; color: HighlightText; background: Highlight;
    }
  }
  @media (prefers-reduced-motion:reduce) { .ed-actions button { transition: none; } }
 }
}`
