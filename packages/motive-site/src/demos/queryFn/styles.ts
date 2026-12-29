export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/query-fn"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-intro .ms-deck {max-inline-size:68ch; font-size:clamp(16px,1.3vw,18px); text-wrap:pretty}
  .ms-lesson-prose {max-inline-size:912px}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:2.5rem; padding-block-start:2rem}
  .ms-lesson-prose .ms-prose h2 {font-size:clamp(22px,2vw,27px); max-inline-size:45ch; line-height:1.25; letter-spacing:-.02em}
  .ms-lesson-prose .ms-prose > section > :is(p,ul) {max-inline-size:66ch; font-size:clamp(16px,1.25vw,17px); line-height:1.62}
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-lesson-prose:first-child {margin-block-start:16px}
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold) {max-inline-size:none}
  #live-explorable > figure {margin-block:12px}
  @media (width < 700px) {
    #live-explorable > figure .ms-code-scroll {max-block-size:max(140px,round(down,30svh,20px)); overflow-y:auto}
  }
  @media (width < 360px) {
    .ms-lesson-article .ms-lesson-prose:first-child {margin-block-start:10px}
    #live-explorable > h2 {margin-block:8px}
    #live-explorable > figure, #live-explorable > .qf-instrument {margin-block:10px}
    #live-explorable > figure .ms-code-scroll {max-block-size:160px}
  }
  .ms-lesson-prose figure .ms-source {overflow-wrap:normal}
  .ms-lesson-prose .ms-source-fold summary {display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 12px}
  .ms-source-fold summary::before {content:"▸"; color:var(--ms-accent)}
  .ms-source-fold[open] summary::before {content:"▾"}
  .ms-source-fold summary span {margin-inline-start:auto}
  .ms-lesson-article .ms-lesson-prose .ms-prose :is(code.ms-inline-code,a) {overflow-wrap:normal; box-decoration-break:slice}
  .ms-lesson-prose .ms-source [data-token]:not([data-token=comment],[data-token=string]) {overflow-wrap:normal; display:inline-block; text-indent:0}
  .ms-lesson-prose .ms-source [data-token=comment] {font-size:12px}
  .ms-lesson-prose .ms-prose .ms-inline-code {font-size:.86em; font-variant-ligatures:none}
  .ms-lesson-prose .ms-table-scroll {container:qf-table / inline-size}
  .ms-lesson-prose .ms-table-scroll :is(th,td) {min-width:0; overflow-wrap:normal}
  .ms-lesson-prose .ms-table-scroll table {font-size:15px; line-height:1.55}
  .ms-lesson-prose .ms-table-scroll td:nth-child(2) {width:34%}
  @container qf-table (width < 760px) {
    .ms-table-scroll table thead {position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%)}
    .ms-table-scroll table, .ms-table-scroll :is(tbody,tr,td) {display:block}
    .ms-table-scroll tr {padding-block:12px; border-block-start:1px solid var(--ms-border)}
    .ms-lesson-prose .ms-table-scroll table td[data-column] {min-width:0; width:auto; padding:6px 0; border:0}
    .ms-table-scroll td::before {display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font-weight:560; font-size:13px; line-height:1.5; font-family:var(--ms-font)}
  }
  .ms-table-scroll .ms-inline-code {text-wrap:wrap}
  .qf-instrument {
    --pad:clamp(14px,2vw,22px);
    container:qf / inline-size; margin-block-start:1.5rem; background:var(--ms-surface);
    border:1px solid var(--ms-hairline); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    font-weight:500; font-size:15px; line-height:1.5; font-family:var(--ms-font); font-variant-numeric:tabular-nums; font-variant-ligatures:none;
  }
  .qf-instrument :is(button,input) {
    min-block-size:40px; max-inline-size:100%; border-radius:var(--ms-key);
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .qf-instrument button {
    padding:8px 11px; border:1px solid var(--ms-ink-muted); background:var(--ms-surface-raised);
    color:var(--ms-ink); font-weight:560; font-size:14px; line-height:1.4; font-family:var(--ms-font); text-wrap:balance; transition:none;
  }
  .qf-instrument button:disabled {border-style:dashed; color:var(--ms-ink-muted); background:var(--ms-well)}
  .qf-instrument button[data-command=Reset] {border-color:var(--ms-border); background:none}
  .qf-instrument button:enabled:is(:hover,:focus-visible) {background:var(--ms-accent-subtle); border-color:var(--ms-accent); color:var(--ms-ink)}
  .qf-instrument button:enabled[aria-pressed=true],
  .qf-instrument button:enabled[aria-pressed=true]:is(:hover,:focus-visible) {
    background:var(--ms-accent); border-color:var(--ms-accent); color:var(--ms-on-accent);
    text-decoration:underline; text-underline-offset:3px;
  }
  .qf-instrument :is(input,button):focus-visible {outline:2px solid var(--ms-accent); outline-offset:3px}
  .qf-bar,.qf-actions,.qf-presets,.qf-params {display:flex; align-items:center; flex-wrap:wrap; gap:8px}
  .qf-bar,.qf-params {padding:16px var(--pad); justify-content:space-between; gap:14px}
  .qf-status {display:grid; justify-items:end; gap:2px; margin-inline-start:auto; font-size:14px}
  .qf-status [data-outcome=Initial] {color:var(--ms-ink-muted)}
  .qf-status [data-outcome=Handled],.qf-proof {color:var(--ms-ok)}
  .qf-status [data-outcome=Refused],.qf-diagnostic {color:var(--ms-error)}
  .qf-preview {display:flex; flex-wrap:wrap; justify-content:space-between; gap:4px 12px; padding:10px var(--pad); font-family:var(--ms-mono); font-size:14px}
  .qf-preview strong {color:var(--ms-accent)}
  .qf-bar,.qf-pair,.qf-params {border-block-start:1px solid var(--ms-hairline)}
  .qf-params {align-items:end; background:var(--ms-well)}
  .qf-params label {flex:1 1 185px; display:grid; gap:6px; font-weight:550; font-size:14px; line-height:1.5; font-family:var(--ms-mono)}
  .qf-params label span {display:flex; justify-content:space-between}
  .qf-params strong {color:var(--ms-accent)}
  .qf-params input {width:100%; margin:0; color:var(--ms-ink); font-weight:500; font-size:16px; line-height:1.4; font-family:var(--ms-font)}
  .qf-params input[type=text] {border:1px solid var(--ms-ink-muted); padding:6px 10px; background:var(--ms-surface)}
  .qf-params input[type=range] {accent-color:var(--ms-accent); cursor:pointer}
  /* Keep the unfilled track visible on the light well. Forced colors uses the native slider. */
  @media (forced-colors:none) {
    .qf-params input[type=range] {appearance:none; background:transparent}
    .qf-params input::-webkit-slider-runnable-track {height:4px; background:var(--ms-border); border-radius:2px}
    .qf-params input::-moz-range-track {height:4px; background:var(--ms-border); border-radius:2px}
    .qf-params input::-webkit-slider-thumb {
      appearance:none; margin-top:-7px; width:18px; height:18px; border-radius:50%;
      background:var(--ms-accent); outline:2px solid var(--ms-well);
    }
    .qf-params input::-moz-range-thumb {
      width:18px; height:18px; border:0; border-radius:50%;
      background:var(--ms-accent); outline:2px solid var(--ms-well);
    }
  }
  .qf-presets button {flex:auto}
  .qf-pair {display:grid; grid-template-columns:minmax(0,7fr) minmax(0,13fr)}
  .qf-pair > div {padding:var(--pad)}
  .qf-branch,.qf-call,.qf-value,.qf-diagnostic {font-weight:500; font-size:14px; line-height:1.55; font-family:var(--ms-mono)}
  .qf-branch {position:relative; margin-block-start:14px; padding-inline-start:16px; border-inline-start:1px solid var(--ms-border)}
  .qf-branch::before {content:""; position:absolute; inset:6px auto auto -4px; inline-size:7px; block-size:7px; border-radius:50%; background:currentColor}
  .qf-branch:nth-child(3) {margin-inline-start:14px}
  .qf-branch:nth-child(4) {margin-inline-start:28px}
  .qf-branch:last-child strong,.qf-call strong {color:var(--ms-accent)}
  .qf-branch span {color:var(--ms-ok)}
  .qf-output {border-inline-start:1px solid var(--ms-hairline)}
  .qf-options {display:grid; grid-template-columns:repeat(3,1fr); gap:6px}
  .qf-options button {display:flex; flex-wrap:wrap; gap:0 5px; justify-content:center; align-content:center; font-size:13px; padding-inline:6px}
  .qf-options button span {white-space:nowrap}
  .qf-live {margin-block-start:18px}
  .qf-live > strong {overflow-wrap:normal}
  .qf-proof {font-size:14px; margin-block-start:4px}
  .qf-result,.qf-invalid {margin-block-start:14px; display:grid; gap:6px}
  .qf-value {padding:10px 12px; background:var(--ms-well); border-radius:var(--ms-key); white-space:pre-wrap; text-wrap:wrap}
  .qf-diagnostic {font-size:13px; padding-block:8px}
  @container qf (680px <= width < 820px) {
    .qf-options button {flex-direction:column}
  }
  @container qf (width < 680px) {
    .qf-pair {grid-template-columns:1fr}
    .qf-output {border-inline-start:0; border-block-start:1px solid var(--ms-hairline)}
    .qf-status {justify-items:start; margin:0}
    .qf-branch {margin-block-start:10px; padding-inline-start:12px}
    .qf-branch:nth-child(3) {margin-inline-start:10px}
    .qf-branch:nth-child(4) {margin-inline-start:20px}
  }
  @container qf (width < 450px) {
    .qf-preview {font-size:12px}
    .qf-params {padding-block:10px; gap:10px}
    .qf-params label {gap:2px}
    .qf-options {grid-template-columns:1fr}
    .qf-actions button {flex:auto}
    .qf-branch,.qf-call,.qf-value {font-size:13px}
    .qf-diagnostic {font-size:12px}
    .qf-presets {width:100%}
  }
  @container qf (width < 320px) {
    .qf-params label:first-child {grid-template-columns:auto minmax(0,1fr); align-items:center; gap:12px}
    .qf-params input[type=text] {min-inline-size:0}
  }
  @media(forced-colors:active) {
    .qf-instrument button:enabled[aria-pressed=true],
    .qf-instrument button:enabled[aria-pressed=true]:is(:hover,:focus-visible) {
      forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:ButtonText;
    }
    .qf-instrument :is(input,button):focus-visible {outline-color:CanvasText}
    .qf-branch::before {background:CanvasText}
    .qf-params input[type=range] {accent-color:auto}
  }
 }
}`
