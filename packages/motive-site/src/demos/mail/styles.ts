export const styles = `@layer site-components {
 @scope ([data-lesson="child-charts/child-mail-and-send"]) {
  .ms-lesson-prose {max-inline-size:940px}
  .ms-lesson-article .ms-inline-code {white-space:normal;overflow-wrap:anywhere;box-decoration-break:slice}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:44px;padding-block-start:28px}
  .ms-lesson-prose :is(h2,h3) {text-wrap:balance;line-height:1.28}
  .ms-lesson-prose h2 {font-size:clamp(22px,2vw,27px);letter-spacing:-.015em}
  .ms-lesson-prose h3 {margin-block:32px 12px}
  .ms-lesson-prose h3 .ms-inline-code {padding-inline:0;background:none}
  .ms-lesson-prose figure .ms-code-scroll {overflow-x:auto}
  .ms-lesson-prose figure .ms-code-scroll pre {inline-size:max-content}
  .ms-lesson-prose figure .ms-code-line .ms-source {white-space:pre;overflow-wrap:normal}
  .ms-lesson-prose .ms-table-scroll :is(td,th) {min-width:0;overflow-wrap:anywhere}
  .ms-table-scroll td code {padding:0;background:none}
  .ms-table-scroll td:first-child {font-weight:640}
  @media (width >= 560px) {
    .ms-table-scroll :is(th,td):first-child {width:1%;padding-inline-end:24px}
    .ms-table-scroll td:first-child .ms-inline-code {display:inline-block;inline-size:max-content;white-space:nowrap;overflow-wrap:normal}
    .ms-table-scroll th:nth-child(2) {width:14%}
    .ms-table-scroll th:nth-child(3) {width:31%}
  }
  .ms-line-number,.mail-lab,.mail-lab :is(code,button) {font-variant-numeric:tabular-nums lining-nums}
  .mail-lab {
    --pad:clamp(14px,2vw,22px);
    container:mail / inline-size;
    margin-block:26px 32px;
    border:1px solid var(--ms-border);border-radius:var(--ms-radius);
    background:var(--ms-surface);color:var(--ms-ink);overflow-wrap:anywhere;
    font:500 15px/1.5 var(--ms-font);font-variant-numeric:tabular-nums lining-nums;
  }
  .mail-top,.mail-row,.mail-result,.mail-actions {display:flex;gap:8px 14px;align-items:baseline;flex-wrap:wrap}
  .mail-top,.mail-row,.mail-result {justify-content:space-between}
  .mail-top {padding:14px var(--pad);align-items:center;flex-wrap:nowrap}
  .mail-top h3 {margin:0;font-size:19px}
  .mail-lab strong {font-weight:650}
  .mail-lab code {font:500 13px/1.55 var(--ms-mono);white-space:pre-wrap;font-variant-numeric:tabular-nums lining-nums}
  .mail-lab button {
    padding:9px 13px;min-block-size:40px;max-inline-size:100%;border-radius:var(--ms-key);
    font:570 14px/1.35 var(--ms-font);font-variant-numeric:tabular-nums lining-nums;
    background:var(--ms-surface);color:var(--ms-ink);border:1px solid var(--ms-ink-muted);
  }
  .mail-lab :is(button,summary) {cursor:pointer;scroll-margin-block:calc(var(--ms-header) + 14px) 24px}
  .mail-top button {padding:5px 10px;min-block-size:32px;flex:none}
  .mail-lab button:disabled {cursor:default;color:var(--ms-ink-muted);background:var(--ms-well);border-color:color-mix(in srgb,var(--ms-ink-muted) 28%,transparent)}
  .mail-modes {
    display:grid;grid-template-columns:1fr 1fr;inline-size:fit-content;
    margin:0 var(--pad) 16px;padding:3px;gap:3px;
    background:var(--ms-well);border:1px solid var(--ms-border);border-radius:var(--ms-inner)
  }
  .mail-modes button {text-align:center;text-wrap:balance;border-color:transparent;background:none}
  .mail-modes button[aria-pressed=true] {border-color:var(--ms-accent);color:var(--ms-accent);background:var(--ms-accent-subtle);font-weight:680}
  .mail-lab :is(button:enabled,summary):hover {text-decoration:underline;text-underline-offset:3px}
  .mail-lab :focus-visible {outline:2px solid var(--ms-accent);outline-offset:3px}
  .mail-lab:has(.mail-actions):not(:has(.mail-actions button:enabled)) .mail-top button,
  .mail-actions button:enabled:not([data-command=replace]),.mail-probes button:first-child:enabled {
    color:var(--ms-on-accent);background:var(--ms-accent);border-color:var(--ms-accent);
    @media (forced-colors:active) {forced-color-adjust:none;color:Canvas;background:CanvasText;border-color:CanvasText}
  }
  .mail-actions {gap:8px;padding:16px var(--pad)}
  .mail-strip,.mail-family {display:grid;background:var(--ms-well);border-block:1px solid var(--ms-hairline);padding:var(--pad);gap:12px}
  .mail-strip {grid-template-columns:1fr auto 1.17fr auto 1fr;gap:6px}
  .mail-flow {place-self:center;color:var(--ms-ink-muted);font-size:18px;line-height:1}
  .mail-flow::before {content:"→"}
  .mail-card,.mail-envelope {min-width:0;border:1px solid var(--ms-border);border-radius:var(--ms-inner);padding:14px;background:var(--ms-surface)}
  .mail-state {display:grid;grid-template-columns:1fr auto;align-items:baseline;gap:4px}
  .mail-state :is(b,span) {grid-column:1/-1}
  .mail-state b {font-size:19px;color:var(--ms-accent);font-weight:620}
  .mail-state span,.mail-state code,.mail-member span,.mail-result > span {font-size:14px;color:var(--ms-ink-muted)}
  .mail-lab summary {min-block-size:28px;padding-block:3px;color:var(--ms-accent);font-size:13px}
  .mail-identity {margin-block-start:8px;font-size:13px;color:var(--ms-ink-muted)}
  .mail-identity > code {display:inline-block;margin-inline-start:6px;color:var(--ms-ink)}
  .mail-identity details {margin-block-start:6px}
  .mail-identity summary {font-weight:600}
  .mail-lab details > code {display:block;margin-block-start:6px}
  .mail-retired summary {color:var(--ms-ink-muted);background:var(--ms-well);padding:4px 7px;border-radius:var(--ms-key)}
  .mail-envelope {border-style:dashed;border-color:var(--ms-ink-muted);font-size:14px}
  .mail-envelope:is([data-match=empty],[data-match=dropped]) {display:grid;place-content:center;text-align:center;text-wrap:balance;gap:4px;background:none;color:var(--ms-ink-muted)}
  .mail-envelope[data-match=dropped],.mail-result[data-fenced=true] {background:var(--ms-error-soft);color:var(--ms-error);border-color:var(--ms-error);border-style:solid}
  .mail-result[data-fenced=true] {border-width:0;border-inline-start-width:4px;border-radius:0 0 var(--ms-radius) var(--ms-radius)}
  .mail-result[data-fenced=true] > span {color:inherit}
  .mail-envelope > code {display:block;margin-block-start:4px}
  .mail-envelope b {display:inline-block;border:1px solid transparent;font-size:13px;font-weight:620;border-radius:var(--ms-key);padding:4px 8px;margin-block-start:6px;background:var(--ms-ok-soft);color:var(--ms-ok)}
  .mail-envelope[data-match=false] b {color:var(--ms-error);background:var(--ms-error-soft)}
  .mail-family {grid-template-columns:1fr 1fr;gap:calc(var(--pad) * 2)}
  .mail-member {margin-block-start:12px;border-block-start:1px solid var(--ms-border);padding-block-start:10px}
  .mail-member .mail-row {display:grid;grid-template-columns:1fr 1.35fr auto;gap:6px}
  .mail-member b {font-size:14px;font-weight:620;color:var(--ms-accent)}
  .mail-member span:last-child {font-weight:620;color:var(--ms-ink)}
  .mail-probes {display:grid;gap:8px}
  .mail-result {padding:14px var(--pad);font-size:14px}
  .mail-actions + .mail-result {border-top:1px solid var(--ms-hairline)}
  .mail-result code {display:block;margin-block-start:4px}
  .mail-result [data-committed=true] {color:var(--ms-ok)}
  .mail-result [data-committed=false] {color:var(--ms-error)}
  @media (width < 1000px) {
    .ms-prose :is(p,li) .ms-inline-code {padding-inline:.15em}
  }
  @media (width < 560px) {
    .ms-lesson-intro h1 {font-size:clamp(25px,8vw,34px)}
  }
  @container mail (width < 720px) {
    .mail-strip {grid-template-columns:minmax(0,1fr);gap:2px}
    .mail-flow::before {content:"↓"}
    .mail-card,.mail-envelope {padding:10px 14px}
    .mail-state {grid-template-columns:1fr auto}
    .mail-state :is(b,span) {grid-column:auto;font-size:14px}
    .mail-state :is(code,span) {text-align:end}
    .mail-identity {margin-block-start:4px}
    .mail-actions button {flex:auto}
  }
  @container mail (width < 610px) {
    .mail-family {grid-template-columns:minmax(0,1fr);gap:14px}
    .mail-modes {inline-size:auto}
    .mail-modes button {padding:7px 4px;font-size:13px}
    .mail-actions button {font-size:13px;padding-inline:7px}
    .mail-result {display:grid;gap:4px}
  }
  @media (prefers-reduced-motion:no-preference) {
    .mail-lab button {transition:background-color .12s,border-color .12s}
  }
  @media (prefers-reduced-motion:reduce) { .mail-lab * {transition:none;animation:none} }
  @media (forced-colors:active) {
    .mail-lab :focus-visible {outline-color:Highlight}
    .mail-lab button:disabled {color:GrayText;border-color:GrayText}
    .mail-modes button[aria-pressed=true] {border:3px double ButtonText;text-decoration:underline}
    .mail-envelope[data-match=dropped] {border:3px double CanvasText}
  }
 }
}`
