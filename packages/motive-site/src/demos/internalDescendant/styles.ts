export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/internal-descendant-transitions"]) {
  .ms-lesson-prose { max-inline-size: 58rem; }
  .ms-prose h2 { max-inline-size: 42ch; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-prose :is(p,li) { line-height: 1.62; }
  .ms-source-fold summary { min-block-size: 40px; }
  .ed-lab {
    container: editor / inline-size;
    scroll-margin-block-start: var(--ms-header);
    background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    margin-block: 24px; box-shadow: var(--ms-shadow); font-size: 14px;
    font-variant-numeric: tabular-nums lining-nums;
    --pad: clamp(10px, 1.25vw, 18px);
  }
  .ed-actions, .ed-path, .ed-result, .ed-ref {
    display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
  }
  .ed-actions { padding: var(--pad); gap: 8px; }
  .ed-actions button {
    min-block-size: 40px; padding-inline: 14px; border-color: var(--ms-border);
    font-weight: 610; box-shadow: var(--ms-key-shadow);
    scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .ed-actions [data-command=SelectProfile] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .ed-actions [data-command=Reset] { margin-inline-start: auto; }
  .ed-actions button[aria-pressed=true] { background: var(--ms-warn-soft); color: var(--ms-warn); }
  .ed-actions button:hover:enabled { text-decoration: underline; text-underline-offset: 3px; }
  .ed-actions button:active:enabled { box-shadow: none; }
  .ed-actions button:disabled { box-shadow: none; border-style: dashed; }
  .ed-path {
    padding: 10px var(--pad); background: var(--ms-well);
    justify-content: space-between; border-block: 1px solid var(--ms-hairline);
    color: var(--ms-accent); font-weight: 600; font-size: 13px;
  }
  .ms-prose .ed-lab table { margin: 0; }
  .ms-prose .ed-lab tr > :first-child { padding-inline-start: var(--pad); }
  .ms-prose .ed-lab tr > :last-child { padding-inline-end: var(--pad); }
  .ed-lab table :is(th,td) { padding: 9px var(--pad); vertical-align: middle; text-wrap: balance; }
  .ed-lab table :is(td,th) + :is(td,th) { border-inline-start: 1px solid var(--ms-hairline); }
  .ed-lab table thead th { color: var(--ms-ink); font-weight: 640; font-size: 13px; }
  .ed-lab table tr > :first-child { width: 22%; }
  .ed-lab table tbody th { font-weight: 520; color: var(--ms-ink-muted); }
  .ed-lab table td, .ed-lab table thead th:first-child, .ed-lab [data-field*="."] th {
    font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums;
  }
  .ed-lab table thead th:first-child { color: var(--ms-accent); font-weight: 650; }
  .ed-lab table tr[data-field="Retained domain"] td { font-weight: 660; color: var(--ms-accent); }
  .ed-lab table tr[data-field="Entered"] > * { border-block-end-color: var(--ms-border); }
  .ed-lab table tbody tr:last-child > * { border-block-end: 0; }
  .ed-lab strong { font: 630 13px/1.5 var(--ms-font); }
  .ed-lab [data-life] {
    color: var(--ms-ok); background: var(--ms-ok-soft); border-radius: 6px;
    font-size: 12px; padding: 1px 7px;
  }
  .ed-lab [data-life=Replaced] { color: var(--ms-warn); background: var(--ms-warn-soft); }
  .ed-lab [data-outcome=Refused] { color: var(--ms-warn); }
  .ed-lab [data-changed=true] {
    color: var(--ms-warn); background: var(--ms-warn-soft);
    padding: 2px 7px; border-radius: 5px; font-weight: 650;
  }
  [data-explorable=editor-priority] { max-inline-size: 42rem; }
  [data-explorable=editor-priority] table tr > :first-child { width: 40%; }
  @container editor (width < 720px) {
    [data-explorable=editor-comparison] :is(table,tbody,thead) { display: block; }
    [data-explorable=editor-comparison] table tr {
      display: grid; grid-template-columns: repeat(3, minmax(0,1fr));
    }
    .ms-prose [data-explorable=editor-comparison] table tr > :is(th,td) {
      padding: 4px 3px 6px; text-align: center; font-size: 12px;
    }
    .ms-prose [data-explorable=editor-comparison] table tr > th:first-child {
      grid-column: 1 / -1; width: auto; padding: 5px 3px 0; border-block-end: none;
    }
    [data-explorable=editor-comparison] table tr > th + * { border-inline-start: 0; }
    .ed-result, .ed-ref { gap: 2px 6px; }
    [data-explorable=editor-comparison] :is(.ed-result,.ed-ref) { justify-content: center; }
    .ed-actions button { flex: 1 1 auto; padding-inline: 6px; }
    .ed-path { font-size: 12px; }
    [data-explorable=editor-priority] table :is(th,td) { font-size: 12px; }
  }
  @container editor (width < 480px) {
    .ed-actions [data-command=ToggleLock] { flex-basis: 100%; }
    [data-explorable=editor-comparison] :is(.ed-result,.ed-ref) { flex-direction: column; }
    [data-explorable=editor-priority] table tr > :first-child { width: 44%; }
    .ed-actions button { font-size: 12px; }
  }
  @container editor (width < 338px) {
    [data-explorable=editor-priority] table tr > :first-child { width: 47%; }
    .ed-actions { gap: 6px; }
  }
  @media (forced-colors:active) {
    .ed-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
    .ed-actions button, .ed-actions [data-command=SelectProfile] { border-color: ButtonText; }
    .ed-actions button:focus-visible { outline: 2px solid ButtonText; outline-offset: 3px; }
    .ed-actions button[aria-pressed=true], .ed-lab [data-life] { border: 1px solid currentColor; }
  }
  @media (prefers-reduced-motion:reduce) { .ed-actions button { transition: none; } }
 }
}`
