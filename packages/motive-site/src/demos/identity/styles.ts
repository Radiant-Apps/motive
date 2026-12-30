import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `
@scope ([data-lesson="components/parameterization-safety-and-identity"]) {
  .ms-lesson-article { max-inline-size:76rem; }
  .ms-prose { container: gates / inline-size; }
  .ms-prose :is(h2,h3) { text-wrap:balance; line-height:1.22; }
  .ms-prose > section + section { padding-block-start:24px; border-block-start:1px solid var(--ms-hairline); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(p,li) { line-height:1.6; max-inline-size:68ch; }
  .ms-inline-code { box-decoration-break:slice; overflow-wrap:anywhere; }
  ${hubSourceFold}
  .ms-lesson-prose .ms-prose figure { max-inline-size:none; }
  .ms-prose .ms-code-scroll pre { inline-size:100%; }
  .ms-prose .ms-code-line { block-size:auto; min-block-size:20px; grid-template-columns:auto minmax(0,1fr); }
  .ms-prose .ms-source { white-space:pre-wrap; overflow-wrap:anywhere; }
  .ms-prose .ms-table-scroll table { table-layout:fixed; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size:0; overflow-wrap:anywhere; padding:12px; }
  #diagnostic-reference th:first-child { width:36%; }
  #diagnostic-reference th:nth-child(2) { width:19%; }
  .ms-table-scroll th { background:var(--ms-well); }
  @container gates (width < 780px) {
    .ms-prose .ms-table-scroll :is(table,tbody,tr,td) { display:block; }
    .ms-prose .ms-table-scroll thead { position:absolute; clip-path:inset(50%); inline-size:1px; block-size:1px; overflow:hidden; }
    .ms-prose .ms-table-scroll tr { padding-block:9px; border-block-start:1px solid var(--ms-border); }
    .ms-prose .ms-table-scroll td[data-column]:nth-child(n) { padding:2px 0; border:0; font-size:14px; line-height:1.45; }
    .ms-prose .ms-table-scroll td[data-column]:first-child { font-size:15px; font-weight:620; }
    .ms-prose .ms-table-scroll td[data-column]:first-child::before { content:none; }
    .ms-prose .ms-table-scroll td[data-column]:not(:first-child)::before { display:inline; content:attr(data-column) " · " / ""; font-weight:640; }
    #diagnostic-reference td:last-child::before { content:none; }
  }
  .gi-lab {
    --pad:clamp(12px,2cqi,22px); font-size:14px; line-height:1.45; font-variant-numeric:tabular-nums;
    margin-block:24px; padding:var(--pad); color:var(--ms-ink); background:var(--ms-surface);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
  }
  .gi-lab * { min-inline-size:0; overflow-wrap:anywhere; }
  .gi-lab h3 { margin:0 0 1em; font-size:20px; }
  .gi-lab code,.gi-lab pre { display:block; font:13px/1.55 var(--ms-mono); font-variant-numeric:tabular-nums; white-space:pre-wrap; }
  .gi-options,.gi-facts,.gi-pair { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; }
  .gi-options { margin-block-end:16px; }
  [data-explorable=rollout] .gi-options { grid-template-columns:repeat(5,minmax(0,1fr)); }
  .gi-lab button {
    padding:7px 9px; min-block-size:42px; border-radius:var(--ms-inner); color:var(--ms-ink);
    border:1px solid var(--ms-ink-muted); background:var(--ms-surface-raised); cursor:pointer;
    font:inherit; line-height:1.3; font-weight:540; text-wrap:balance;
  }
  .gi-lab :is(button,summary) { scroll-margin-block:calc(var(--ms-header) + 16px); }
  .gi-lab button:enabled:hover { border-color:var(--ms-accent); background:var(--ms-accent-subtle); }
  .gi-lab button[aria-pressed=true]:enabled { box-shadow:inset 0 0 0 1px currentColor; border-color:currentColor; color:var(--ms-accent); background:var(--ms-accent-soft); }
  .gi-lab button:disabled { cursor:default; color:var(--ms-ink-muted); }
  .gi-lab :focus-visible { outline:3px solid var(--ms-accent); outline-offset:3px; }
  .gi-verdict { display:grid; align-content:center; padding:10px 14px; min-block-size:5.5em; border-inline-start:3px solid var(--ms-ok); background:var(--ms-ok-soft); }
  .gi-verdict strong,.gi-lab [data-change=add] { color:var(--ms-ok); }
  .gi-verdict[data-failed=true] { border-color:var(--ms-error); background:color-mix(in srgb,var(--ms-error) 6%,var(--ms-surface)); }
  .gi-verdict[data-failed=true] strong,.gi-lab [data-change=remove] { color:var(--ms-error); }
  .gi-facts { grid-template-columns:repeat(3,minmax(0,1fr)); padding-block:16px; }
  .gi-facts > div { display:grid; grid-template-rows:1fr auto; gap:2px; }
  .gi-facts strong { display:block; font-size:16px; }
  .gi-pair { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
  .gi-build,.gi-branch { background:var(--ms-well); padding:var(--pad); border-radius:var(--ms-inner); }
  .gi-build > strong,.gi-topology > strong { display:block; margin-block-end:6px; font-size:16px; }
  .gi-build > span,.gi-branch > span,.gi-topology > span { display:block; margin-block:12px 2px; font-weight:620; }
  .gi-events { display:flex; flex-wrap:wrap; gap:2px 12px; }
  .gi-lab [data-change] { font-weight:580; background:color-mix(in srgb,currentColor 7%,transparent); }
  .gi-lab summary { cursor:pointer; padding-block:14px 4px; color:var(--ms-accent); font-weight:600; }
  .gi-lab pre { margin:8px 0 16px; padding:10px; background:var(--ms-well); white-space:pre-wrap; }
  .gi-lab pre span { box-decoration-break:clone; }
  .gi-lineage { margin-block-start:12px; padding:8px 10px; background:var(--ms-surface); }
  .gi-lineage[data-change] { border-inline-start:3px solid currentColor; }
  .gi-diff { display:grid; gap:4px; }
  .gi-diff [data-change] {
    display:grid; grid-template-columns:5em 1fr 4em; align-items:baseline; gap:8px;
    padding:8px 10px; border-inline-start:3px solid currentColor;
  }
  .gi-diff [aria-current=false] { background:var(--ms-well); color:var(--ms-ink-muted); border-inline-start-color:transparent; }
  .gi-diff b { justify-self:end; font-size:12px; padding:1px 6px; border:1px solid currentColor; border-radius:999px; }
  .gi-operation { display:grid; grid-template-columns:minmax(0,1fr) 8rem; align-items:center; gap:12px; margin-block:14px; }
  .gi-operation [data-action=fix]:enabled { color:var(--ms-on-accent); border-color:var(--ms-accent); background:var(--ms-accent); }
  .gi-operation [data-action=fix]:enabled:hover { background:var(--ms-accent); text-decoration:underline; }
  .gi-operation [data-action=inject] { background:transparent; }
  .gi-topology { padding-block-start:16px; }
  .gi-topology .gi-pair { margin-block-start:10px; }
  .gi-topology [data-conflict] {
    width:fit-content; max-inline-size:100%; color:var(--ms-error); font-weight:680;
    background:color-mix(in srgb,currentColor 10%,transparent);
    outline:1px dashed currentColor; outline-offset:1px;
  }
  .gi-branch { border-inline-start:3px solid var(--ms-accent); border-start-start-radius:0; border-end-start-radius:0; }
  .gi-ids,.gi-mounts,.gi-paths { font:13px/1.55 var(--ms-mono); }
  .gi-ids { min-block-size:6lh; }
  .gi-mounts { min-block-size:2lh; }
  .gi-paths > code:first-child { font-weight:680; }
  .gi-paths > code:not(:first-child) { padding-inline-start:1em; }
  @container gates (width < 710px) {
    .gi-options { grid-template-columns:repeat(2,minmax(0,1fr)); }
    [data-explorable=rollout] .gi-options { grid-template-columns:repeat(6,minmax(0,1fr)); }
    [data-explorable=rollout] .gi-options button { grid-column:span 2; }
    [data-explorable=rollout] .gi-options button:nth-child(-n+2) { grid-column:span 3; }
    .gi-pair,.gi-operation { grid-template-columns:minmax(0,1fr); }
    .gi-diff [data-change] { grid-template-columns:1fr auto; gap:3px; }
    .gi-diff code { grid-column:1 / -1; grid-row:2; }
    .gi-lab button { min-block-size:44px; font-size:13px; padding-inline:5px; }
    .gi-lab .gi-facts { font-size:13px; }
    .gi-ids,.gi-mounts { min-block-size:0; }
    .gi-operation { gap:8px; }
    [data-explorable=rollout] .gi-verdict { min-block-size:7.5em; }
    .gi-lab :is(.gi-verdict,.gi-lineage) { padding-inline:9px; }
  }
  @container gates (width < 370px) {
    .ms-prose .ms-code-scroll { line-height:18px; }
    .ms-lesson-prose .ms-prose .ms-code-line { min-block-size:1lh; }
    .gi-lab pre { padding:6px; font-size:12px; }
  }
  @media (forced-colors:active) {
    .gi-lab {
      forced-color-adjust:none; box-shadow:none;
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-accent:CanvasText;
      --ms-error:CanvasText; --ms-ok:CanvasText; --ms-border:CanvasText;
      --ms-surface:Canvas; --ms-well:Canvas; --ms-accent-soft:Canvas; --ms-ok-soft:Canvas;
      --ms-on-accent:Canvas; --ms-surface-raised:Canvas; --ms-accent-subtle:Canvas;
    }
    .gi-lab button[aria-pressed=true]:enabled {
      background:CanvasText; color:Canvas; border-color:CanvasText; text-decoration:underline;
    }
    .gi-lab :focus-visible { outline:3px solid CanvasText; outline-offset:2px; }
    .gi-lab button:disabled { color:GrayText; border:1px dashed GrayText; }
    .gi-lab [data-change] { background:Canvas; border-inline-start:3px solid CanvasText; padding-inline-start:9px; }
    .gi-lab [data-change=remove] { border-inline-start-style:dashed; }
    .gi-diff [aria-current=true] { outline:2px solid CanvasText; outline-offset:-2px; }
    .gi-diff [aria-current=false] { border-inline-start-color:Canvas; }
    .gi-lab pre [data-change] { border:0; padding:0; text-decoration:underline; }
    .gi-build,.gi-lineage,.gi-diff b { border:1px solid CanvasText; }
    .gi-topology [data-conflict] { color:Canvas; background:CanvasText; outline:1px dashed CanvasText; }
    .gi-branch { border:1px solid CanvasText; border-inline-start-width:4px; border-radius:0; }
    .gi-verdict[data-failed=true] { border-inline-start-style:double; }
  }
}
`
