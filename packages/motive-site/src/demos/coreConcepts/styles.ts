export const instrumentStyles = `
  .cc-instrument {
    --pad:clamp(14px,2vw,24px);
    container: cc / inline-size;
    background:var(--ms-surface); border:1px solid var(--ms-hairline);
    border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    margin-block-start:1.6rem; font-size:15px; line-height:1.5; text-wrap:pretty;
    font-variant-numeric:tabular-nums lining-nums; overflow-wrap:anywhere;
  }
  .cc-instrument :is(button,input) {scroll-margin-block:calc(var(--ms-header) + 16px) 24px}
  .cc-instrument button {
    border:1px solid var(--ms-border); border-radius:var(--ms-key); min-block-size:38px;
    --key-pad:13px;
    padding:7px var(--key-pad); box-shadow:var(--ms-key-shadow); color:var(--ms-ink);
    font:560 14px/1.4 var(--ms-font); background:var(--ms-surface-raised); text-wrap:balance;
  }
  .cc-instrument button:is([data-command="Reset"],[data-command="restart"]) { border-color:transparent; box-shadow:none; color:var(--ms-ink-muted); background:none; }
  .cc-instrument button:disabled { color:light-dark(color-mix(in srgb,var(--ms-ink-muted) 90%,var(--ms-well)),var(--ms-ink-muted)); background:var(--ms-well); box-shadow:none; border:1px dashed var(--ms-border); }
  .cc-instrument button:enabled:is(:hover,:focus-visible) { background:var(--ms-accent-subtle); border-color:var(--ms-accent); color:var(--ms-accent); }
  .cc-instrument button:enabled:is([aria-pressed="true"],[data-command="resume"],[data-command="Submit"]) { background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); }
  /* Keep the hit target stable. Split the check and gap evenly between both sides when off. */
  .cc-instrument button[aria-pressed=false] {padding-inline:calc(var(--key-pad) + 9px)}
  .cc-instrument button[aria-pressed=true] {gap:6px}
  .cc-instrument button[aria-pressed=true]::before {content:'✓' / ''; flex:none; inline-size:12px}
  .cc-instrument button:is([data-command=inject],[data-command^=crash])[aria-pressed=true] {background:var(--ms-error-soft); border-color:var(--ms-error); color:var(--ms-error);}
  .cc-instrument button[data-command^=crash][aria-pressed=true]::before {content:"×" / "";font-weight:750;font-size:18px;line-height:1;}
  .cc-instrument button[data-command=inject][aria-pressed] {padding-inline:var(--key-pad); gap:8px;}
  .cc-instrument button[data-command=inject][aria-pressed]::before {
    content:""; flex:none; inline-size:30px; block-size:18px; border-radius:12px; border:1px solid;
    background:radial-gradient(circle at 8px 50%,currentColor 5px,transparent 5.5px);
  }
  .cc-instrument button[data-command=inject][aria-pressed=true]::before {transform:scaleX(-1);}
  .cc-instrument small { font:500 13px/1.5 var(--ms-font); color:var(--ms-ink-muted); }
  .cc-instrument strong { font-weight:635; }
  .cc-mono, .cc-tree { font:500 14px/1.55 var(--ms-mono); font-variant-numeric:tabular-nums; }
  .cc-label {color:var(--ms-ink-muted); font:600 12px/1.5 var(--ms-font); letter-spacing:.06em; text-transform:uppercase; }
  .cc-label > span {text-transform:none; letter-spacing:normal;}
  .cc-instrument [data-ink="active"] { color:var(--ms-accent) }
  .cc-instrument [data-ink="ok"] { color:var(--ms-ok) }
  .cc-instrument [data-ink="warn"] { color:var(--ms-warn) }
  .cc-instrument [data-ink="error"] { color:var(--ms-error) }
  .cc-bar,.cc-actions,.cc-options,.cc-scrub {
    display:flex; align-items:center; flex-wrap:wrap; gap:8px;
  }
  .cc-bar {justify-content:space-between; gap:12px;}
  .cc-actions {align-self:start}
  .cc-options { border:1px solid var(--ms-hairline); border-radius:calc(var(--ms-key) + 4px); padding:3px; gap:4px; background:var(--ms-well); }
  .cc-options button { flex:auto; }
  .cc-instrument .cc-options button[aria-pressed=false] {border-color:transparent; box-shadow:none;}
  .cc-options button[aria-pressed=false]:not(:hover,:focus-visible) {background:transparent;}
  @container cc (width >= 390px) {
    .cc-body .cc-options button {flex:1 1 0;}
  }
  .cc-body .cc-options {align-self:stretch; flex:none;}
  .cc-instrument > .cc-bar {padding:16px var(--pad)}
  .cc-body {display:flex; flex-direction:column; gap:14px; align-items:start; padding:var(--pad);}
  .cc-body .cc-bar {inline-size:100%}
  .cc-status {display:grid; align-content:start; gap:4px;}
  .cc-pair,.cc-lanes,.cc-microsteps {display:grid; grid-template-columns:repeat(2,minmax(0,1fr));}
  .cc-lanes,.cc-microsteps {grid-template-columns:repeat(3,minmax(0,1fr))}
  .cc-instrument > * + * { border-block-start:1px solid var(--ms-hairline) }
  :is(.cc-pair,.cc-lanes) > * + * {border-inline-start:1px solid var(--ms-hairline)}
  .cc-metrics {display:flex; flex-wrap:wrap; gap:4px 14px;}
  .cc-metrics span {white-space:nowrap;}
`

export const styles = `@layer site-components {
 @scope ([data-lesson="understand/concepts"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-prose {max-inline-size:896px;}
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(3rem,6vw,5rem); }
  .ms-lesson-prose h2 { font-size:clamp(22px,2.2vw,28px); max-inline-size:40ch; letter-spacing:-.022em; }
  .ms-lesson-prose .ms-prose > section > p { max-inline-size:64ch; font-size:clamp(16px,1.25vw,17px); }
  .ms-lesson-prose p a {padding-block:2px;}
  .ms-lesson-prose .ms-table-scroll {container:cc-table / inline-size;}
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-width:0; overflow-wrap:normal; }
  .ms-lesson-prose .ms-table-scroll td:first-child {
    font:550 13px/1.55 var(--ms-mono);
  }
  @container cc-table (width < 660px) {
    .ms-lesson-prose .ms-table-scroll td:first-child {overflow-wrap:anywhere;}
  }
  .ms-lesson-prose #runtimes > p:last-child {max-inline-size:none; padding-block-start:1.2em; border-block-start:1px solid var(--ms-hairline);}
${instrumentStyles}
  .cc-drawing {
    background-color:var(--ms-well);
    background-image:radial-gradient(var(--ms-hairline) .8px, transparent .9px);
    background-size:16px 16px; padding:14px;
  }
  .cc-drawing svg {display:block;width:100%;max-inline-size:700px;margin:auto;overflow:visible}
  .cc-drawing .cc-compact {display:none;max-inline-size:356px}
  .cc-drawing text {font:540 15px var(--ms-font); fill:var(--ms-ink);}
  .cc-drawing :is(rect,path,circle) {vector-effect:non-scaling-stroke}
  .cc-drawing rect,.cc-parent circle {fill:var(--ms-surface-raised);stroke:var(--ms-border);stroke-width:1.3}
  .cc-parent rect {fill:var(--ms-canvas);stroke-dasharray:5 3}
  .cc-parent text {font-size:14px}
  .cc-edge text {fill:var(--ms-ink-muted);font:550 13px var(--ms-font);stroke:var(--ms-well);stroke-width:4;paint-order:stroke fill}
  .cc-edge path {stroke:var(--ms-ink-muted);stroke-width:1.4;fill:none;stroke-linecap:round;stroke-linejoin:round}
  .cc-node circle {fill:var(--ms-accent)}
  .cc-drawing [data-active=true] rect {stroke:var(--ms-accent);stroke-width:2;fill:var(--ms-accent-subtle)}
  .cc-drawing .cc-parent[data-active=true] rect {fill:var(--ms-canvas); stroke-dasharray:none; }
  .cc-drawing [data-taken=true] path {stroke-width:2.8;stroke:var(--ms-accent)}
  .cc-drawing :is([data-taken=true],[data-active=true]) text {fill:var(--ms-accent); font-weight:690;}
  [data-explorable="hierarchy"] .cc-status {text-align:end; color:var(--ms-accent);align-content:center; min-block-size:46px}
  .cc-tree {display:grid; gap:10px;align-self:start;}
  .cc-branch {position:relative; padding-inline-start:19px;}
  .cc-branch::before {content:"";position:absolute;left:0;top:6px;width:10px;height:10px;border:2px solid var(--ms-accent);border-radius:50%;}
  .cc-branch:last-child::before {background:var(--ms-accent)}
  .cc-branch:not(:last-child)::after {content:"";position:absolute;left:4px;top:19px;width:9px;bottom:-21px;border:solid var(--ms-border);border-width:0 0 1px 1px;border-end-start-radius:5px;}
  .cc-branch:nth-child(2){margin-inline-start:16px;}
  .cc-branch:nth-child(3){margin-inline-start:32px;}
  .cc-branch:nth-child(4){margin-inline-start:48px;}
  .cc-branch:last-child strong {color:var(--ms-accent)}
  .cc-branch .cc-mono {color:var(--ms-ok); overflow-wrap:anywhere;}
  .cc-field {margin-block:4px;}
  .cc-code {font-size:13px; line-height:1.7; text-wrap:wrap;}
  .ms-lesson-prose :is(pre,code,.ms-source,.cc-mono,.cc-tree,.cc-work > div,td:first-child) {font-variant-ligatures:none;}
  .cc-code span {display:inline-block;max-inline-size:100%;text-indent:0;vertical-align:top;}
  [data-explorable="typestate"] .cc-options {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));}
  [data-explorable="typestate"] .cc-options button {--key-pad:4px; font-size:13px;}
  [data-explorable="typestate"] .cc-status {max-inline-size:100%;grid-template-columns:minmax(0,1fr);}
  .cc-diagnostic {white-space:normal; overflow-wrap:normal; font:500 13px/1.7 var(--ms-mono); font-variant-ligatures:none;}
  .cc-code > div {padding-inline-start:6ch; text-indent:-2ch;}
  .cc-code > div:is(:first-child,:last-child) {padding-inline-start:2ch; text-indent:0;}
  [data-explorable="typestate"] .cc-status .cc-label:not(:first-child) {margin-block-start:8px;}
  [data-explorable="typestate"] .cc-pair {grid-template-columns:minmax(0,7fr) minmax(0,13fr)}
  [data-explorable="typestate"] .cc-body + .cc-body {background:var(--ms-well); border-end-end-radius:var(--ms-radius)}
  [data-explorable="typestate"] .cc-actions button {font:540 13px var(--ms-mono)}
  [data-explorable="history"] .cc-tree {flex:1}
  [data-explorable="history"] .cc-label {margin-block-end:-10px}
  .cc-instrument .cc-join {display:grid; grid-template-columns:1fr 1fr; padding:0 var(--pad) var(--pad); text-align:center; border:0;}
  .cc-join > div[data-verdict] {display:grid; justify-items:center; position:relative; height:36px; font-weight:700;color:var(--ms-ink-muted);}
  .cc-join > div[data-verdict]::before {content:"";position:absolute;inset:0 0 0 50%; border:solid currentColor;border-width:0 0 1px 1px;border-end-start-radius:8px}
  .cc-join > div[data-verdict]:nth-child(2)::before {inset:0 50% 0 0;border-width:0 1px 1px 0;border-radius:0 0 8px 0;}
  .cc-join div[data-verdict="Approved"] {color:var(--ms-ok);}
  .cc-join div[data-verdict="Rejected"] {color:var(--ms-error);}
  .cc-join div[data-verdict] b {display:none;}
  .cc-join div[data-verdict="Waiting"]::before {border-style:dashed;}
  .cc-join div[data-verdict] span {position:relative;background:var(--ms-surface);width:22px; height:22px;}
  .cc-join strong {grid-column:1/-1;justify-self:center;position:relative;padding:5px 12px; background:var(--ms-well);color:var(--ms-ink-muted);border:1px solid;border-radius:var(--ms-inner);margin-block-start:14px;}
  .cc-join strong::before {content:"";position:absolute;inset-block-end:100%;inset-inline-start:50%;block-size:15px;border-inline-start:1px solid;}
  .cc-join[data-complete=true] strong {background:var(--ms-accent-subtle);color:var(--ms-accent);}
  .cc-exits {grid-column:1/-1;text-align:start;display:grid;gap:4px; margin-block-start:18px;}
  .cc-exits .cc-mono span, [data-explorable="parallel"] > .cc-bar strong span {display:inline-block;text-indent:0;max-inline-size:100%;}
  .cc-exits .cc-mono > div {padding-inline-start:4ch;text-indent:-2ch;text-wrap:wrap;}
  .cc-xray,.cc-crash {background:var(--ms-well);border-end-start-radius:var(--ms-radius);border-end-end-radius:var(--ms-radius)}
  .cc-xray {padding:var(--pad); display:grid; gap:14px;}
  .cc-scrub input {flex:1; min-inline-size:40px;min-block-size:36px; width:100%;accent-color:var(--ms-accent);cursor:pointer;}
  .cc-xray:has([data-rollback]) .cc-scrub input {accent-color:var(--ms-error);}
  .cc-microsteps {gap:8px}
  .cc-microsteps > button {text-align:start;align-content:start;justify-content:stretch;box-shadow:none;}
  .cc-microsteps > button,.cc-idle {border-radius:var(--ms-inner); padding:12px;display:grid;gap:5px; background:var(--ms-surface);border:1px solid var(--ms-hairline);}
  .cc-microsteps [aria-current=step] {border:2px solid var(--ms-accent);padding:11px;background:var(--ms-accent-subtle);}
  .cc-microsteps [aria-current=step] .cc-label {color:var(--ms-accent)}
  .cc-microsteps [data-rollback=undone] .cc-mono {text-decoration:line-through;color:var(--ms-ink-muted);}
  .cc-microsteps [data-rollback=guard] {background:var(--ms-error-soft);border-color:var(--ms-error);}
  .cc-microsteps [data-rollback=guard] .cc-label {color:var(--ms-error);}
  .cc-idle {color:var(--ms-ink-muted);font-family:var(--ms-mono);}
  .cc-work {align-self:stretch;display:grid;grid-template-columns:16em minmax(0,1fr);gap:16px;align-items:baseline;margin-block:10px;}
  .cc-work > div {display:grid;grid-template-columns:1fr;align-items:center;gap:12px;font:500 14px/1.5 var(--ms-mono);}
  .cc-work > div:has(.cc-ticks) {grid-template-columns:18ch 1fr 7rem;}
  .cc-work small {text-align:end;font-variant-numeric:tabular-nums;}
  .cc-ticks {display:flex;gap:3px;}
  .cc-ticks span {flex:1;height:10px;border:1px solid var(--ms-border);border-radius:2px;}
  .cc-ticks [data-on=true] {background:var(--ms-accent);border-color:var(--ms-accent);}
  .cc-ticks[data-complete=true] span {background:var(--ms-ok);border-color:var(--ms-ok);}
  .cc-heading {display:grid;gap:2px;}
  :is([data-explorable="resource-crash"],[data-explorable="work-and-resources"],[data-explorable="parallel"]) > .cc-bar {display:grid;grid-template-columns:1fr auto;}
  [data-explorable="resource-crash"] .cc-body {gap:8px}
  [data-explorable="resource-crash"] .cc-lanes .cc-body {justify-content:space-between;}
  .cc-crash > .cc-body {border-block-start:1px solid var(--ms-hairline);}
  .cc-crash .cc-pair > :first-child .cc-label {color:var(--ms-error);}
  .cc-crash .cc-pair > :last-child .cc-label {color:var(--ms-ok);}
  @container cc (width < 800px){
    [data-explorable="typestate"] .cc-pair {grid-template-columns:minmax(0,1fr);}
    [data-explorable="typestate"] .cc-body + .cc-body {border-inline-start:none; border-block-start:1px solid var(--ms-hairline); border-end-start-radius:var(--ms-radius)}
  }
  @container cc (width < 670px){
    .cc-drawing .cc-wide {display:none;}
    .cc-drawing .cc-compact {display:block;}
    .cc-drawing {padding:10px 3px;}
    .cc-drawing text {font-size:15px;}
    .cc-edge text {font-size:14px;}
    .cc-parent text {font-size:14px;}
    .cc-pair,.cc-lanes,.cc-microsteps {grid-template-columns:minmax(0,1fr);}
    :is(.cc-pair,.cc-lanes) > * + * {border-inline-start:none; border-block-start:1px solid var(--ms-hairline);}
    .cc-instrument button {--key-pad:9px;font-size:13px;}
    .cc-bar,.cc-body {gap:10px}
    .cc-options {flex:1 1 auto}
    .cc-mono {font-size:13px;}
    .cc-join div[data-verdict] b {display:inline;font-size:13px;}
    .cc-join div[data-verdict] span {width:auto;padding-inline:6px;}
    [data-explorable="parallel"] .cc-pair .cc-body {gap:12px;}
    [data-explorable="hierarchy"] .cc-status {text-align:start;}
    [data-explorable="resource-crash"] .cc-lanes .cc-body {flex-direction:row;align-items:center;flex-wrap:wrap;}
    .cc-work {grid-template-columns:1fr;gap:6px;}
    .cc-work > div {gap:8px;}
    .cc-work > div:has(.cc-ticks) {grid-template-columns:1fr 7rem;}
    .cc-work .cc-ticks {grid-area:2/1/3/-1;}
    .cc-work strong:not(:first-child){margin-block-start:10px;}
    [data-explorable="resource-crash"] .cc-body {padding-block:12px;}
    .cc-microsteps > button {gap:2px;}
    .cc-microsteps small {font-size:12px;}
  }
  @container cc (width < 520px){
    [data-explorable="typestate"] .cc-options {grid-template-columns:1fr;}
  }
  @container cc (width < 390px){
    .cc-options {flex-direction:column;align-items:stretch;}
    .cc-options button {width:100%}
    .cc-actions {gap:6px;}
    .cc-instrument .cc-actions button {--key-pad:7px}
    .cc-instrument button[data-command^=crash] {width:100%}
    [data-explorable="hierarchy"] .cc-actions {display:grid;grid-template-columns:1fr 1fr;width:100%}
    [data-explorable="hierarchy"] .cc-actions button:last-child {grid-column:1/-1;}
    .cc-code {font-size:12px;}
    .cc-code > div {padding-inline-start:5ch;text-indent:-1ch;}
    [data-explorable="parallel"] > .cc-bar strong {text-wrap:balance;}
    .cc-exits .cc-mono > div {padding-inline-start:3ch;}
    .cc-work > div:has(.cc-ticks) {grid-template-columns:1fr 6rem;}
    .cc-work > div {font-size:12px;}
    [data-explorable="work-and-resources"] .cc-actions {display:grid;grid-template-columns:1fr 1fr;width:100%}
  }
  @media(prefers-reduced-motion:no-preference){
    .cc-instrument button:enabled:active {transform:translateY(1px)}
    .cc-drawing :is(rect,path,text,circle),.cc-ticks span {transition:fill .16s ease,stroke .16s ease,stroke-width .16s ease,background-color .16s ease;}
    @starting-style { .cc-branch:last-child {color:var(--ms-accent)} }
    .cc-branch {transition:color .18s ease}
  }
  @media(prefers-reduced-motion:reduce){.cc-instrument button {transition:none}}
  @media(forced-colors:active){
    .cc-drawing :is(rect,circle) {fill:Canvas;stroke:CanvasText}
    .cc-drawing path {stroke:CanvasText}
    .cc-drawing .cc-node circle,.cc-drawing text {fill:CanvasText}
    .cc-instrument [aria-pressed=true],.cc-microsteps [aria-current=step] {outline:2px solid Highlight;outline-offset:-4px}
    .cc-ticks [data-on=true] {background:Highlight;forced-color-adjust:none}
  }
 }
}`
