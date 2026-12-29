export const seamStyles = `
@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  @scope ([data-lesson="resource-boundaries/overview"]) {
    .ms-lesson-article { max-inline-size: 68rem; }
    .ms-lesson-intro .ms-deck, .ms-lesson-prose .ms-prose > section > p { max-inline-size: 72ch; }
    .ms-table-scroll :is(td, th), .ms-lesson-article .ms-lesson-prose .ms-prose code.ms-inline-code {
      overflow-wrap: normal; word-break: normal; hyphens: none;
    }
    @media (width < 400px) {
      .ms-lesson-prose #three-shapes .ms-inline-code { font-size: min(.905em, 3.6vw); }
    }
    .ms-table-scroll td:first-child { font-weight: 540; }
    .ms-prose figure .ms-code-scroll pre { white-space: pre; overflow-x: auto; }
    .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; word-break: normal; tab-size: 2;
      padding-inline-start: 0; text-indent: 0;
    }
    .ms-prose figure figcaption { text-align: end; }
    .ms-prose :is(p, figcaption) a {
      display: inline-flex; align-items: center; min-inline-size: 24px; min-block-size: 24px;
    }
    .cs {
      --line: 1px solid var(--ms-hairline);
      --pad: clamp(14px, 2.1vw, 24px);
      container: seam / inline-size;
      background: var(--ms-surface); border: var(--line); border-radius: var(--ms-radius);
      box-shadow: var(--ms-shadow); overflow: clip;
      font: 450 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
      text-wrap: pretty; overflow-wrap: normal;
    }
    .cs button { min-block-size: 36px; text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px) 16px; }
    .cs button:focus-visible { position: relative; z-index: 1; }
    .cs-bar, .cs-controls, .cs-foot, .cs-label, .cs-scan, .cs-rows > div, .cs h3 {
      display: flex; align-items: center; gap: 8px; justify-content: space-between;
    }
    .cs-top { padding: 14px var(--pad); }
    .cs-track {
      display: inline-grid; grid-auto-flow: column; grid-auto-columns: 1fr;
      border: 1px solid var(--ms-border); padding: 3px;
      background: var(--ms-well); border-radius: 10px;
    }
    .cs-top .cs-track { width: 24em; grid-template-columns: .93fr 1.07fr; }
    .cs-lens .cs-track { width: 23em; }
    .cs-track button {
      border: 0; border-radius: 6px; line-height: 1.25; min-block-size: 32px;
      color: var(--ms-ink-muted); padding-inline: 12px; gap: 5px;
    }
    .cs-track button:hover { color: var(--ms-accent); }
    .cs-track button[aria-pressed="true"] { background: var(--ms-accent); color: var(--ms-on-accent); }
    .cs-track button span { flex: none; font: 700 14px/1 var(--ms-font); }
    .cs-rail {
      display: grid; grid-template-columns: repeat(6,minmax(0,1fr));
      padding: 6px 8px 12px; isolation: isolate;
    }
    .cs-rail button {
      position: relative; flex-direction: column; gap: 6px; padding: 4px 0;
      color: var(--ms-ink-muted); border: 0; font-weight: 510; font-size: 13px;
    }
    .cs-rail button span {
      display: grid; place-items: center; color: inherit; background: var(--ms-surface);
      inline-size: 27px; block-size: 27px; border: 1px solid var(--ms-border); border-radius: 50%;
      font: 550 13px/1 var(--ms-mono); box-shadow: 0 0 0 4px var(--ms-surface);
    }
    .cs-rail button:not(:first-child)::before {
      content: ""; position: absolute; z-index: -1; inset: 17px 50% auto -50%; border-block-start: 1px solid var(--ms-hairline);
    }
    .cs-rail button:is([data-past="true"],[aria-current])::before { border-color: var(--ms-accent); }
    .cs-rail button[data-past="true"] span { color: var(--ms-accent); border-color: currentColor; }
    .cs-rail button[aria-current] { color: var(--ms-accent); font-weight: 670; }
    .cs-rail button[aria-current] span { border: 2px solid currentColor; background: var(--ms-accent-soft); }
    .cs-rail button:enabled:hover { background: none; color: var(--ms-accent); }
    .cs-rail button:enabled:hover span { background: var(--ms-accent-subtle); }
    .cs-rail button[data-blocked][aria-current] { color: var(--ms-error); }
    .cs-rail button[data-blocked][aria-current] span { background: var(--ms-error-soft); }
    .cs-rail button[data-exited][aria-current] { color: var(--ms-warn); }
    .cs-rail button[data-exited][aria-current] span { background: var(--ms-warn-soft); }
    .cs-rail button:is([data-blocked],[data-exited])[aria-current]::before { border-color: currentColor; }
    .cs-controls { justify-content: start; flex-wrap: wrap; padding: 0 var(--pad) 14px; }
    .cs-controls button { border-color: var(--ms-border); padding-inline: 14px; }
    .cs-controls button:disabled { border-color: var(--ms-hairline); }
    .cs-controls button[data-action="cancel"] { margin-inline-start: 4px; }
    .cs-controls button[data-action="power"] {
      margin-inline-start: auto; color: var(--ms-error); border-color: currentColor; background: var(--ms-error-soft);
    }
    .cs[data-killed="true"] .cs-controls button[data-action="power"] { color: var(--ms-ok); background: var(--ms-ok-soft); }
    .cs-controls button[data-action="power"]:enabled:hover { box-shadow: inset 0 0 0 1px currentColor; }
    .cs-controls button[data-action="power"]:disabled {
      color: var(--ms-ink-muted); background: transparent; border-color: var(--ms-hairline); opacity: .55;
    }
    .cs-status {
      padding: 11px var(--pad); background: var(--ms-accent-subtle); color: var(--ms-ink);
      border-block: var(--line); font-size: 14px;
      display: grid; align-items: center;
    }
    .cs-status[data-warning="true"] { background: var(--ms-warn-soft); }
    .cs-worlds { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); }
    .cs-world, .cs-worker { display: flex; flex-direction: column; padding: 16px var(--pad); gap: 12px; }
    .cs h3 { justify-content: start; font-size: 16px; font-weight: 660; letter-spacing: -.015em; }
    .cs-world h3 svg { color: var(--ms-accent); }
    .cs-worker h3 svg { color: var(--ms-warn); }
    .cs-process { border-inline-start: var(--line); }
    .cs-worker {
      background-color: var(--ms-well);
      background-image: radial-gradient(color-mix(in srgb,var(--ms-border) 19%,transparent) .65px,transparent .75px);
      background-size: 12px 12px;
    }
    .cs-label {
      font: 555 11px/1.4 var(--ms-mono); text-transform: uppercase; letter-spacing: .065em;
      color: var(--ms-ink-muted); margin-block-end: 5px;
    }
    .cs-label code { font-size: 12px; letter-spacing: 0; }
    .cs-memory .cs-label span { color: var(--ms-ok); display: inline-flex; align-items: center; gap: 5px; }
    .cs-memory .cs-label span::before { content: ""; display: block; inline-size: 7px; block-size: 7px; border-radius: 50%; background: currentColor; }
    .cs-rows { display: grid; gap: 3px; font-size: 13px; }
    .cs-rows code { font-size: 12px; color: var(--ms-ink-muted); }
    .cs-rows span { text-align: end; }
    .cs-checkpoint, .cs-memory { padding: 2px 0; }
    .cs-store, .cs-outbox, .cs-calls { border-block-start: var(--line); padding-block-start: 12px; }
    .cs-store { padding-block-end: 12px; }
    .cs-store .cs-rows > div:nth-child(2) span { font-weight: 630; color: var(--ms-accent); }
    .cs-store .cs-rows > div[data-unsafe] span { color: var(--ms-error); }
    .cs-outbox { min-block-size: 78px; }
    .cs-outbox > span, .cs-calls > div > span { color: var(--ms-ink-muted); font-size: 13px; }
    .cs-duties { display: grid; gap: 5px; font-size: 13px; }
    .cs-duties code { font-size: 12px; }
    .cs-duties code:last-of-type { color: var(--ms-accent); }
    .cs-calls { padding: 12px var(--pad); }
    .cs-batch { display: grid; gap: 5px; margin-block-start: 8px; font-size: 13px; }
    .cs-batch > div { display: grid; grid-template-columns: auto auto 1fr; gap: 8px; align-items: center; }
    .cs-batch span:first-child {
      background: var(--ms-well); color: var(--ms-ink-muted); padding: 2px 5px;
      border-radius: 4px; font: 600 11px/1.4 var(--ms-mono);
    }
    .cs-batch span:last-child { text-align: end; color: var(--ms-ink-muted); }
    .cs-divider {
      display: flex; align-items: center; gap: 10px; margin-block: 10px 4px;
      font: 550 12px/1.4 var(--ms-mono); color: var(--ms-error);
    }
    .cs-divider::before, .cs-divider::after { content: ""; flex: 1; border-block-start: 1px dashed currentColor; }
    .cs-scan {
      width: 100%; gap: 4px; margin-top: 7px; font-size: 12px; color: var(--ms-accent);
      padding: 6px 8px; flex-wrap: wrap; background: var(--ms-well); border: var(--line);
    }
    .cs-scan span:last-child { color: var(--ms-ok); }
    .cs-scan span[data-leak="true"] { color: var(--ms-error); }
    .cs-cut, .cs-value {
      display: grid; place-content: center; text-align: center; gap: 5px;
      min-block-size: 100px; padding: 12px; border: 1px dashed var(--ms-border);
      color: var(--ms-ink-muted); background: var(--ms-surface); border-radius: 8px; font-size: 13px;
    }
    .cs-value[data-open="true"] { color: var(--ms-warn); background: var(--ms-warn-soft); border: 1px solid currentColor; }
    .cs-value:has(svg) { grid-template-columns: auto auto; align-items: center; column-gap: 16px; text-align: start; }
    .cs-value svg { grid-row: 1/3; }
    .cs-value code { font: 550 14px/1.4 var(--ms-mono); }
    .cs-cut { justify-items: center; background: var(--ms-well); }
    .cs-worker:not([data-status="Live"]) .cs-label span, .cs-cut { color: var(--ms-error); }
    .cs-worker[data-status="Terminated"] { background-image: repeating-linear-gradient(135deg,transparent 0 6px,color-mix(in srgb,var(--ms-border) 6%,transparent) 6px 7px); }
    .cs-json pre {
      font: 400 12px/1.6 var(--ms-mono); background: var(--ms-code-bg); white-space: pre-wrap;
      padding: 12px; overflow-wrap: normal; word-break: normal;
      margin-block-start: 8px; border: var(--line); border-radius: 6px;
    }
    .cs-json pre:focus-visible { outline-offset: -3px; }
    .cs-lens, .cs-service { padding: 14px var(--pad); border-block-start: var(--line); min-block-size: 220px; }
    .cs-service { font-size: 13px; color: var(--ms-ink-muted); }
    @container seam (width >= 700px) {
      .cs-json pre { max-block-size: 260px; overflow: auto; }
      .cs-service h3 { min-block-size: 40px; }
    }
    .cs-service :is(h3,code) { color: var(--ms-ink); }
    .cs-types { display: grid; gap: 6px; margin-block: 12px 6px; }
    .cs-types > div { display: grid; grid-template-columns: 28ch 1ch 1fr; gap: 12px; font: 450 13px/1.55 var(--ms-mono); }
    .cs-types code { overflow-wrap: normal; white-space: normal; }
    .cs-types > div > span { color: var(--ms-accent); }
    .cs-explain, .cs-foot { color: var(--ms-ink-muted); font-size: 13px; }
    .cs-explain code { font-size: 12px; }
    .cs-foot { padding: 10px var(--pad); border-block-start: var(--line); flex-wrap: wrap; font-size: 12px; }
    .cs[data-lens="Durable"] .cs-checkpoint, .cs[data-lens="Handler"] .cs-memory,
    .cs[data-lens="Producer"] .cs-types > div:first-child {
      box-shadow: -3px 0 var(--ms-accent); padding-inline-start: 10px; margin-inline-start: -10px;
    }
    @media (prefers-reduced-motion:no-preference) {
      .cs-json [data-changed="true"], .cs-types code:last-child { animation: cs-change 480ms ease-out; }
      .cs-value[data-open="true"], .cs-cut { animation: cs-reveal 180ms ease-out; }
    }
    @media (width >= 560px) {
      .ms-table-scroll :is(th,td) { padding-inline: 10px; min-width: 0; overflow-wrap: normal; }
    }
    @container seam (width < 700px) {
      .cs-status { min-block-size: calc(2lh + 24px); }
      .cs-rail { grid-template-columns: repeat(3,1fr); gap: 6px 0; }
      .cs-rail button:nth-child(4)::before { display: none; }
      .cs-worlds { grid-template-columns: minmax(0,1fr); }
      .cs-process { border-inline-start: none; border-block-start: var(--line); }
      .cs-controls { display: grid; grid-template-columns: repeat(2,1fr); }
      .cs-controls button[data-action] { margin-inline-start: 0; }
      .cs-controls button[data-action="power"]:nth-child(3) { grid-column: 1 / -1; }
      .cs-controls button { padding-inline: 6px; }
      .cs-bar { flex-wrap: wrap; }
      .cs-bar .cs-track { width: 100%; }
      .cs-track button { padding-inline: 4px; font-size: 12px; }
      .cs-lens .cs-track { margin-block-start: 4px; }
      .cs-types > div { grid-template-columns: 1fr; gap: 2px; }
      .cs-types > div > span { display: none; }
      .cs-top { padding-block-end: 0; }
      .cs-top > button { margin-inline-start: auto; min-block-size: 30px; }
      .cs-calls { min-block-size: 124px; }
      .cs[data-phase="6"] .cs-calls { min-block-size: 190px; }
      .cs-lens, .cs-service { min-block-size: 314px; }
      .cs-foot span { display: none; }
      .cs-value, .cs-cut { min-block-size: 82px; }
    }
    @container seam (width < 360px) {
      .cs-status { min-block-size: calc(3lh + 24px); }
      .cs-rail { padding-inline: 3px; }
      .cs-rail button { font-size: 11px; }
      .cs-rail button:last-child { font-size: 10.5px; }
      .cs-track button { gap: 3px; padding-inline: 1px; }
      .cs-value svg { width: 40px; height: 36px; }
      .cs-value:has(svg) { column-gap: 8px; }
      .cs-value code, .cs-value span { font-size: 12px; }
      .cs-rows { font-size: 12px; }
      .cs h3 { font-size: 15px; }
      .cs-controls button { font-size: 12px; }
      .cs-types > div { font-size: 12px; }
      .cs-batch, .cs-duties, .cs-duties code { font-size: 11px; }
      .cs-batch > div { column-gap: 5px; }
      .cs-lens, .cs-service { min-block-size: 348px; }
      .cs-json pre { font-size: 11px; }
    }
  }
}
@keyframes cs-change { from { background-color: var(--ms-accent-soft); } }
@keyframes cs-reveal { from { opacity: .4; transform: translateY(2px); } }
`
