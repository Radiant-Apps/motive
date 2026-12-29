export const styles = `@layer site-components {
 @scope ([data-lesson="recursive-systems/mutually-recursive-groups"]) {
  .ms-lesson-prose {max-inline-size:900px}
  .ms-lesson-prose h2 {max-inline-size:40ch; font-size:clamp(22px,2.2vw,28px);letter-spacing:-.02em}
  .ms-lesson-prose .ms-prose > section > p {max-inline-size:66ch}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:clamp(3rem,6vw,5rem)}
  .ms-lesson-prose p a {padding-block:3px}
  .ms-lesson-prose .ms-table-scroll :is(td,th) {min-inline-size:0;overflow-wrap:anywhere}
  .ms-lesson-prose .ms-table-scroll td:first-child {font:550 13px/1.6 var(--ms-mono)}
  .ms-lesson-prose .ms-inline-code {overflow-wrap:anywhere;white-space:normal}
  .mr-lab {
    --pad:clamp(12px,2vw,22px); container:mr / inline-size; margin-block-start:1.6rem;
    border-radius:var(--ms-radius); border:1px solid var(--ms-hairline); box-shadow:var(--ms-shadow);
    background:var(--ms-surface); color:var(--ms-ink); font:500 15px/1.5 var(--ms-font);
    text-wrap:pretty; overflow-wrap:anywhere; font-variant-numeric:lining-nums tabular-nums;
  }
  .mr-lab h3 {font-size:18px;line-height:1.35;text-wrap:balance;margin:0;padding:var(--pad) var(--pad) 4px}
  .mr-lab strong {font-weight:640}
  .mr-controls,.mr-probes {display:grid;gap:12px;padding:var(--pad)}
  .mr-choices,.mr-bar,.mr-buttons,.mr-refusal {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .mr-choices > strong {font-size:14px;flex:0 0 105px}
  .mr-buttons {gap:6px;min-inline-size:0;align-items:stretch}
  .mr-buttons:has([aria-pressed]) {background:var(--ms-well);padding:3px;gap:4px;border:1px solid var(--ms-hairline);border-radius:calc(var(--ms-key) + 4px)}
  .mr-lab button {
    display:inline-flex;justify-content:center;align-items:center;min-block-size:38px;
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
    border-radius:var(--ms-key);border:1px solid var(--ms-border);color:var(--ms-ink);
    background:var(--ms-surface-raised);font:570 14px/1.35 var(--ms-font);
    padding:7px 12px;text-wrap:balance;overflow-wrap:anywhere;max-inline-size:100%;
  }
  .mr-lab button:disabled {border-style:dashed;color:var(--ms-ink-muted);background:var(--ms-well)}
  .mr-lab button:enabled:is(:hover,:focus-visible) {background:var(--ms-accent-subtle);color:var(--ms-accent);border-color:var(--ms-accent)}
  .mr-lab button:focus-visible {outline:2px solid var(--ms-accent);outline-offset:2px}
  .mr-lab button[aria-pressed=true] {color:var(--ms-accent);background:var(--ms-accent-subtle);border-color:var(--ms-accent)}
  .mr-lab button[aria-pressed=false] {padding-inline:21px;background:transparent;border-color:transparent}
  .mr-lab button[aria-pressed=true]::before {content:"✓" / "";flex:none;inline-size:12px;margin-inline-end:6px}
  .mr-lab button[data-command^="sub-"] span span {white-space:nowrap}
  .mr-bar {justify-content:space-between;padding:14px var(--pad)}
  .mr-controls + .mr-bar,.mr-bar + div {border-block-start:1px solid var(--ms-hairline)}
  .mr-bar > span,.mr-track:first-child,.mr-detail,.mr-lab small {color:var(--ms-ink-muted);font-size:13px}
  .mr-output {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--pad);padding:var(--pad);background:var(--ms-well);border-radius:0 0 var(--ms-radius) var(--ms-radius)}
  .mr-lane {display:grid;padding-inline-start:6px;grid-template-columns:minmax(108px,1fr) minmax(56px,24%) minmax(66px,29%);align-content:start}
  .mr-track {grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center;text-align:center;padding-block:10px;position:relative}
  .mr-track > :first-child {text-align:start;padding-inline-start:17px}
  .mr-track:first-child {line-height:1.25;padding-block:0 9px;align-items:end}
  .mr-track:not(:first-child) {border-block-start:1px solid var(--ms-hairline)}
  .mr-track:not(:first-child)::before {content:"";position:absolute;inset-block:0;inset-inline-start:-1px;border-inline-start:2px solid var(--ms-border)}
  .mr-track:nth-child(2)::before {inset-block-start:50%}
  .mr-track:last-child::before {inset-block-end:50%}
  .mr-track:not(:first-child)::after {content:"";position:absolute;inset-inline-start:-6px;inline-size:12px;block-size:12px;border-radius:50%;background:var(--ms-accent);border:2px solid var(--ms-accent)}
  .mr-track[data-outside=true]::after {background:var(--ms-well);border-color:var(--ms-border);border-radius:2px}
  .mr-track b {color:var(--ms-accent)}
  .mr-track[data-outside=true] b {color:var(--ms-ink-muted);font-weight:500}
  .mr-lab small {display:block}
  .mr-state::before {content:" · "}
  .mr-detail [data-status=Done] {color:var(--ms-ok)}
  .mr-detail [data-status=Escalated],.mr-defect {color:var(--ms-error)}
  .mr-detail [data-status=Running] {color:var(--ms-accent)}
  .mr-refusal,.mr-verdict {padding:10px 14px;border-inline-start:3px solid var(--ms-error);background:var(--ms-error-soft);color:var(--ms-error);border-radius:var(--ms-key);gap:4px 10px}
  .mr-result,.mr-verdict {display:grid;align-content:start;gap:12px;min-inline-size:0}
  .mr-result {padding:16px;background:var(--ms-surface);border:1px solid var(--ms-hairline);border-radius:var(--ms-inner);font-size:14px}
  .mr-result > * + * {padding-block-start:12px;border-block-start:1px solid var(--ms-hairline)}
  .mr-lab :is(code,pre) {white-space:pre-wrap;overflow-wrap:anywhere;font:500 13px/1.6 var(--ms-mono);font-variant-numeric:lining-nums tabular-nums}
  .mr-report {margin-block-start:10px;color:var(--ms-ok)}
  .mr-report pre {margin:4px 0 0;color:var(--ms-ink)}
  .mr-verdict {gap:4px}
  .mr-call {color:var(--ms-ink);margin-block-end:6px}
  .mr-probes .mr-buttons {display:grid;grid-template-columns:repeat(5,auto)}
  .mr-probes button[aria-pressed] {padding-inline:2px;font-size:13px}
  .mr-probes button[aria-pressed=true]::before {inline-size:10px;margin-inline-end:2px}
  .mr-probes button[aria-pressed=false] {padding-inline:8px}
  .mr-probes,.mr-verdict {grid-template-columns:minmax(0,1fr)}
  @container mr (width < 710px) {
    .mr-output {grid-template-columns:minmax(0,1fr)}
    .mr-choices > strong {flex-basis:100%}
    .mr-choices .mr-buttons {flex:1}
    .mr-buttons button {flex:auto}
  }
  @container mr (width < 650px) {
    .mr-probes .mr-buttons {grid-template-columns:repeat(6,minmax(0,1fr))}
    .mr-probes button {grid-column:span 2}
    .mr-probes button:nth-last-child(-n+2) {grid-column:span 3}
  }
  @container mr (width < 460px) {
    .mr-choices .mr-buttons,.mr-bar .mr-buttons {flex-basis:100%}
    .mr-choices .mr-buttons {display:grid;grid-template-columns:minmax(0,1fr)}
    .mr-track > :first-child {padding-inline-start:12px}
    .mr-detail span {display:block}
    .mr-state::before {content:none}
    .mr-choices:has([data-command="sub-0"]) .mr-buttons {grid-template-columns:repeat(3,auto)}
    .mr-choices button[data-command^="sub-"] {font-size:13px;padding-inline:0}
    .mr-choices button[data-command^="sub-"][aria-pressed=true]::before {inline-size:10px;margin-inline-end:2px}
    .mr-choices button[data-command^="sub-"][aria-pressed=false] {padding-inline:6px}
    .mr-bar .mr-buttons:has([data-command="step"]) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
    .mr-bar button[data-command="Reset"] {grid-column:1/-1}
    .mr-bar button:not([aria-pressed]) {padding-inline:4px}
    .mr-result {padding:12px}
    .mr-report pre {font-size:12px}
    .mr-probes .mr-buttons {grid-template-columns:minmax(0,1fr)}
    .mr-probes .mr-buttons button {grid-column:auto}
  }
  @container mr (width < 360px) {
    .mr-choices:has([data-command="sub-0"]) .mr-buttons {gap:2px}
    .mr-choices button[data-command^="sub-"] {font-size:12px}
  }
  @media (prefers-reduced-motion:no-preference) {
    .mr-lab button {transition:background-color .12s ease,color .12s ease}
  }
  @media (forced-colors:active) {
    .mr-lab button[aria-pressed=true]:enabled {background:ButtonFace;color:ButtonText;outline:2px solid Highlight;outline-offset:-3px}
    .mr-lab button:enabled:focus-visible {outline:2px solid Highlight;outline-offset:2px}
    .mr-track:not(:first-child)::after {border-color:CanvasText;background:Canvas;forced-color-adjust:none}
    .mr-track:not(:first-child)::before,.mr-lab button {border-color:CanvasText}
  }
 }
}`
