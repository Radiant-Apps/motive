export const styles = `@layer site-components {
 @scope ([data-lesson="recursive-systems/statechart-contract"]) {
  .ms-lesson-prose {max-inline-size:940px}
  .ms-lesson-prose .ms-prose > p + section {margin-block-start:40px}
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose h2 {text-wrap:balance;max-inline-size:42ch;font-size:clamp(22px,2.2vw,28px);letter-spacing:-.015em}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:clamp(42px,5vw,72px)}
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll) {max-inline-size:none}
  .ms-lesson-article .ms-inline-code {overflow-wrap:anywhere;white-space:normal}
  .ms-lesson-prose .ms-table-scroll :is(th,td) {min-inline-size:0;overflow-wrap:anywhere}
  .ms-lesson-prose .ms-table-scroll :is(td,th):last-child {inline-size:58%}
  .ms-lesson-prose .ms-table-scroll td:first-child {font-weight:620}
  .ms-lesson-prose .ms-table-scroll td code {padding:0;background:none}
  .ms-line-number,.sc-lab b {font-variant-numeric:tabular-nums lining-nums}
  .sc-lab {
    --pad:clamp(14px,2vw,24px);
    container:audit / inline-size;
    margin-block-start:28px; border:1px solid var(--ms-border);border-radius:var(--ms-radius);
    background:var(--ms-surface); color:var(--ms-ink);overflow-wrap:anywhere;
    font:500 15px/1.5 var(--ms-font);font-variant-numeric:tabular-nums lining-nums;
  }
  .sc-lab h3 {font-size:19px;text-wrap:balance;line-height:1.35;margin:0;padding:var(--pad) var(--pad) 10px}
  .sc-lab :is(code,pre) {font:500 13px/1.55 var(--ms-mono);white-space:pre-wrap;overflow-wrap:anywhere;font-variant-numeric:tabular-nums lining-nums}
  .sc-lab strong {font-weight:640}
  .sc-strip,.sc-buttons,.sc-report {display:flex;align-items:center;flex-wrap:wrap;gap:6px 18px}
  .sc-strip {padding:0 var(--pad) 14px;font-size:14px;color:var(--ms-ink-muted)}
  .sc-strip :is(strong,code) {color:var(--ms-ink)}
  .sc-surface {display:grid;grid-template-columns:1fr 1fr;gap:var(--pad);background:var(--ms-well);border-block:1px solid var(--ms-hairline);padding:16px var(--pad)}
  .sc-surface div > :last-child {display:block;margin-block-start:6px;color:var(--ms-ink-muted);font-size:14px}
  .sc-surface b {display:inline-block;border-radius:12px;margin-inline-start:10px;padding:2px 10px;font-size:13px;color:var(--ms-accent);background:var(--ms-accent-subtle)}
  .sc-surface [data-sealed=true] {color:var(--ms-ok);background:var(--ms-ok-soft)}
  .sc-controls {padding:16px var(--pad);display:grid;gap:10px}
  .sc-buttons {gap:8px}
  .sc-lab button {
    display:inline-flex;justify-content:center;align-items:center;gap:6px;padding:8px 12px;
    min-block-size:38px;max-inline-size:100%;color:var(--ms-ink);background:var(--ms-surface);
    border:1px solid var(--ms-ink-muted);border-radius:var(--ms-key);font:570 14px/1.35 var(--ms-font);
    font-variant-numeric:tabular-nums lining-nums;scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .sc-buttons button[data-command=reset] {margin-inline-start:auto}
  .sc-buttons button[data-command=valid] {min-inline-size:17em}
  .sc-buttons button[data-command=step] {min-inline-size:13em}
  .sc-buttons button[aria-pressed=true] {color:var(--ms-accent);background:var(--ms-accent-subtle);border-color:var(--ms-accent)}
  .sc-buttons button[aria-pressed]::before {content:"✓" / "";inline-size:1em}
  .sc-buttons button[aria-pressed=false]::before {visibility:hidden}
  .sc-buttons button:is([data-command=step],[data-command=valid]):enabled {color:var(--ms-on-accent);background:var(--ms-accent);border-color:var(--ms-accent)}
  .sc-lab button:disabled {border-style:dashed;color:var(--ms-ink-muted);background:var(--ms-well)}
  .sc-lab :is(button:enabled,summary):hover {text-decoration:underline;text-underline-offset:3px}
  .sc-lab :focus-visible {outline:2px solid var(--ms-accent);outline-offset:3px}
  .sc-log,.sc-summary,.sc-report {background:var(--ms-well);border-block-start:1px solid var(--ms-hairline);padding:14px var(--pad);font-size:14px}
  .sc-log,.sc-report {border-radius:0 0 var(--ms-radius) var(--ms-radius)}
  .sc-attempt {display:grid;grid-template-columns:3ch minmax(0,1fr) minmax(0,2fr) auto;gap:3px 12px;align-items:baseline;padding-block:6px}
  .sc-attempt + .sc-attempt,.sc-run {border-block-start:1px solid var(--ms-hairline)}
  .sc-run {display:grid;gap:4px;padding-block-start:10px}
  .sc-attempt [data-ok=false],.sc-refusal {color:var(--ms-error)}
  .sc-attempt [data-ok=true],.sc-node[data-done=true] .sc-state {color:var(--ms-ok)}
  .sc-summary .sc-strip {padding:0}
  .sc-step {margin-block-start:6px;color:var(--ms-accent);font-weight:610}
  .sc-tree {padding:4px var(--pad)}
  .sc-node {display:grid;grid-template-columns:30px minmax(0,1fr) auto minmax(160px,auto);position:relative;align-items:center;gap:1px 14px;padding-block:12px}
  .sc-node + .sc-node {border-block-start:1px solid var(--ms-hairline)}
  .sc-node::before {content:"";position:absolute;inset-block:0;inset-inline-start:14px;border-inline-start:2px solid var(--ms-ink-muted)}
  .sc-node:first-child::before {inset-block-start:28px}
  .sc-node:last-child::before {inset-block-end:calc(100% - 28px)}
  .sc-node b {position:relative;display:grid;place-items:center;border-radius:50%;border:1px solid var(--ms-ink-muted);background:var(--ms-surface);inline-size:30px;block-size:30px}
  .sc-node[data-current=true] b {background:var(--ms-accent);border-color:var(--ms-accent);color:var(--ms-on-accent)}
  .sc-state {font-size:14px;color:var(--ms-ink-muted)}
  .sc-next {grid-column:2/-1;color:var(--ms-ink-muted);font-size:13px}
  .sc-next code {color:var(--ms-ink)}
  .sc-id {justify-self:end}
  .sc-id .ms-install {font-family:var(--ms-mono);font-size:12px;padding:5px 7px;min-block-size:30px}
  .sc-refusal {display:grid;gap:3px;border:1px dashed currentColor;background:var(--ms-error-soft);padding:12px;margin-block-end:12px;border-radius:var(--ms-key)}
  .sc-report details {flex-basis:100%;min-inline-size:0}
  .sc-report summary {color:var(--ms-accent);cursor:pointer;padding-block:5px}
  .sc-report pre {margin-block:10px 0}
  @media (width < 560px) {
    .ms-lesson-prose .ms-table-scroll td:last-child {inline-size:auto}
    .ms-prose :is(p,li) .ms-inline-code {padding-inline:.15em;box-decoration-break:slice}
    .ms-lesson-intro h1 {font-size:clamp(25px,8vw,34px)}
  }
  @container audit (width < 635px) {
    .sc-surface {grid-template-columns:minmax(0,1fr);gap:12px}
    .sc-strip {column-gap:12px}
    .sc-strip span,.sc-strip code {font-size:12px}
    .sc-buttons button {flex:auto;padding-inline:6px;font-size:13px}
    .sc-buttons button:is([aria-pressed],[data-command=valid]) {flex-basis:100%}
    .sc-run code,.sc-refusal code,.sc-refusal span {font-size:12px}
    .sc-next code {display:block}
    .sc-attempt {grid-template-columns:3ch minmax(0,1fr) auto;column-gap:8px}
    .sc-attempt [data-ok] {grid-column:2/-1;grid-row:2}
    .sc-node {grid-template-columns:30px minmax(0,1fr) auto;gap:3px 8px}
    .sc-id {grid-column:2/-1;justify-self:start}
    .sc-next {font-size:12px}
    .sc-next code {font-size:12px}
    .sc-state {font-size:12px}
  }
  @media (forced-colors:active) {
    .ms-lesson-article {--ms-accent:CanvasText;--ms-on-accent:Canvas}
    .ms-prose a {color:LinkText}
    .sc-buttons button:is([data-command=step],[data-command=valid]):enabled,
    .sc-node[data-current=true] b {background:Canvas;color:CanvasText}
    .sc-lab button,.sc-node b,.sc-node::before,.sc-refusal {border-color:CanvasText}
    .sc-lab :focus-visible {outline-color:Highlight}
    .sc-node[data-current=true] b,.sc-buttons button[aria-pressed=true] {outline:2px solid CanvasText;outline-offset:-4px}
  }
 }
}`
