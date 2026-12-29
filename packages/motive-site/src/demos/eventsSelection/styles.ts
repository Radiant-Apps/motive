export const styles = `@layer site-components {
 @scope ([data-lesson="understand/events-selection-and-refusal"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-prose { max-inline-size: max(60rem,960px); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-lesson-intro .ms-deck,
  .ms-lesson-prose .ms-prose > section > :is(p,ol,ul) { max-inline-size:64ch; }
  .ms-lesson-article .ms-prose :is(.ms-source-fold,figure) { max-inline-size:none; }
  .ms-lesson-prose .ms-prose .ms-inline-code { line-height:1.35; padding-inline:.17em; }
  .ms-lesson-prose .ms-table-scroll :is(td,th) { min-inline-size:0; overflow-wrap:anywhere; }
  .ms-lesson-prose .ms-table-scroll td:first-child { font-weight:610; }
  @media (width >= 560px) {
    .ms-lesson-prose table { table-layout:fixed; }
    .ms-lesson-prose th:first-child { width:18%; }
    .ms-lesson-prose th:nth-child(2) { width:33%; }
  }
  .cc-instrument {
    container: events / inline-size; --pad:clamp(12px,2vw,22px);
    margin-block:20px; color:var(--ms-ink); background:var(--ms-surface);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    font:500 14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums;
    overflow-wrap:anywhere; text-wrap:pretty;
  }
  .cc-instrument * { min-inline-size:0; }
  .cc-instrument :is(.cc-mono,.es-badge,.es-guards button) {
    font:500 13px/1.5 var(--ms-mono); font-variant-ligatures:none;
  }
  .cc-instrument [data-tone=active] { color:var(--ms-accent); }
  .cc-instrument [data-tone=ok] { color:var(--ms-ok); }
  .cc-instrument [data-tone=warn] { color:var(--ms-warn); }
  .cc-instrument [data-tone=error] { color:var(--ms-error); }
  .cc-instrument [data-tone=muted], .cc-status, .es-results .cc-mono { color:var(--ms-ink-muted); }
  .cc-bar,.es-line,.cc-options,.es-path,.cc-status,.es-guards,.cc-actions,.es-verdict {
    display:flex; align-items:center; flex-wrap:wrap; gap:8px;
  }
  .cc-bar,.es-line { justify-content:space-between; }
  .cc-bar { padding:14px var(--pad); border-block-end:1px solid var(--ms-hairline); }
  .es-path, .cc-status {gap:14px;}
  .es-path > strong {font-size:16px;}
  .cc-options { padding:3px; border:1px solid var(--ms-hairline); gap:3px; border-radius:var(--ms-inner); background:var(--ms-well); }
  .cc-instrument button,.ms-lesson-prose .ms-copy {
    border:1px solid var(--ms-border); border-radius:var(--ms-key); min-block-size:40px;
    padding:7px 13px; font:570 14px/1.35 var(--ms-font); box-shadow:var(--ms-key-shadow);
    background:var(--ms-surface-raised); color:var(--ms-ink); text-wrap:balance;
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .cc-instrument :is(.cc-options button,[data-command=Reset]) {
    border-color:transparent; background:transparent; box-shadow:none; color:var(--ms-ink-muted);
  }
  .cc-instrument button:is(:hover,:focus-visible) { color:var(--ms-accent); border-color:var(--ms-accent); background:var(--ms-accent-subtle); }
  .cc-options button[aria-pressed=true] {background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);}
  .cc-instrument button:focus-visible {outline:2px solid var(--ms-accent);outline-offset:2px;}
  .es-controls {
    display:grid; grid-template-columns:1fr auto; align-items:center; gap:12px; padding:16px var(--pad);
  }
  .es-probes {grid-column:1/-1;}
  .es-probes button {gap:.25em;}
  .es-guards {grid-column:1;grid-row:1;}
  .es-guards button {gap:8px;min-inline-size:15ch;}
  .es-guards button + button {min-inline-size:18ch;}
  .es-guards button::before {content:"";flex:none;inline-size:12px;block-size:12px;border:1px solid;border-radius:3px;line-height:10px;}
  .es-guards button[aria-pressed=true] {background:var(--ms-accent-subtle);color:var(--ms-ink);border-color:var(--ms-accent);}
  .es-guards button[aria-pressed=true]::before {
    content:"✓" / "";font-weight:700;background:var(--ms-accent);color:var(--ms-on-accent);border-color:var(--ms-accent);
  }
  .es-probes button {color:var(--ms-ink-muted);background:transparent;box-shadow:none;}
  .es-verdict {padding:10px var(--pad); background:var(--ms-well); border-block:1px solid var(--ms-hairline); gap:4px 12px;}
  .es-verdict::before {content:"";width:9px;height:9px;flex:none;border-radius:50%;background:currentColor;border:1px solid;}
  .es-verdict[data-tone=warn]::before {background:none;border-width:2px;}
  .es-verdict[data-tone=error]::before {border-radius:1px;transform:rotate(45deg);}
  .es-verdict span {color:var(--ms-ink);}
  .cc-pair {display:grid;grid-template-columns:1fr 1fr;}
  .cc-body {padding:16px var(--pad);}
  .cc-body + .cc-body {border-inline-start:1px solid var(--ms-hairline);}
  .cc-body h3 {font:630 17px/1.35 var(--ms-font);margin:0 0 12px;}
  .cc-body .es-caption {color:var(--ms-ink-muted);font-size:13px;margin:-4px 0 12px;}
  .cc-instrument .cc-body ul {margin:0; padding:0; list-style:none;}
  .cc-instrument .cc-body li + li {margin-block-start:12px;}
  .es-walk li {display:flex;gap:12px;position:relative;}
  .es-walk li:not(:last-child)::before {content:"";position:absolute;inset:25px auto -11px 12px;border-inline-start:1px solid var(--ms-border);}
  .es-walk .cc-mono {color:var(--ms-ink);font-weight:600;}
  .es-number {flex:none;display:grid;place-items:center;inline-size:25px;block-size:25px;border:1px solid;border-radius:50%;font:600 13px var(--ms-mono);}
  .es-badge {border:1px solid currentColor;border-radius:5px;padding:0 6px;}
  .es-results .cc-mono {margin-block-start:3px;}
  .es-results .cc-mono span {font-weight:640;}
  @container events (width < 770px) {
    .es-controls {grid-template-columns:1fr;gap:8px;}
    .cc-actions,.es-guards {display:grid;grid-template-columns:repeat(3,1fr);gap:6px;align-items:stretch;}
    .es-guards {grid-template-columns: .9fr 1.1fr;}
    .cc-instrument button {padding-inline:5px;font-size:13px;}
    .cc-options button {padding-inline:10px;}
    .es-probes button {flex-wrap:wrap; align-content:center; gap:0 4px;}
    .cc-status,.es-path {gap:6px;}
  }
  @container events (width < 630px) {
    .cc-pair {grid-template-columns:1fr;}
    .cc-body + .cc-body {border:0;border-block-start:1px solid var(--ms-hairline);}
    .cc-bar,.es-controls,.cc-body,.es-verdict {padding:10px;}
    .cc-status,.es-path {width:100%;justify-content:space-between;}
    .cc-options {flex:auto;}
    .cc-options button {flex:auto;}
    .es-guards button, .es-guards button + button {gap:4px;min-inline-size:0;}
    .cc-instrument .cc-body li + li {margin-block-start:8px;}
    .cc-body h3 {font-size:16px;margin-block-end:8px;}
    .es-walk li:not(:last-child)::before {bottom:-7px;}
  }
  @container events (width < 380px) {
    .cc-options button {padding-inline:4px;}
    .es-probes button {font-size:12px;}
    .es-hint {display:none;}
    .cc-instrument .es-guards button {font-size:12px;padding-inline:2px;}
    .cc-actions button {padding-inline:2px;}
    .es-verdict span {flex:1 1 11em;}
  }
  @container events (width < 324px) {
    .es-path > strong {font-size:13px;}
    .cc-options button, .cc-actions button {font-size:12px;padding-inline:2px;}
    .es-probes button {padding-inline:2px;}
  }
  @media(prefers-reduced-motion:no-preference) {
    .cc-instrument button:active {transform:translateY(1px);}
  }
  @media(forced-colors:active) {
    .cc-instrument [data-tone] {color:CanvasText;}
    .cc-options button[aria-pressed=true], .es-guards button[aria-pressed=true]::before {
      forced-color-adjust:none;background:SelectedItem;color:SelectedItemText;border-color:SelectedItem;
    }
    .es-guards button[aria-pressed=true] {
      forced-color-adjust:none;background:Canvas;color:CanvasText;border:2px solid SelectedItem;
    }
    .cc-instrument button:focus-visible {outline-color:CanvasText;}
    .cc-instrument :is(.es-badge,.es-number) {border:1px solid CanvasText;}
    .es-verdict::before {border-color:CanvasText;}
  }
 }
}`
