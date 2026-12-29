import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `@layer site-components {
@scope ([data-lesson="observability/overview"]) {
  .ms-lesson-body .ms-lesson-prose, .ms-lesson-prose .ms-prose { max-inline-size: 900px }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(40px, 5vw, 68px) }
  .ms-lesson-prose .ms-prose h2 { max-inline-size: 38ch; font-size: clamp(22px, 2.2vw, 29px) }
  .ms-lesson-prose .ms-prose > section > :is(p,ul) { max-inline-size: 66ch; line-height: 1.6 }
  .ms-lesson-prose li + li { margin-block-start: .9em }
  .ms-lesson-article .ms-lesson-prose .ms-inline-code {
    overflow-wrap: break-word; word-break: normal; box-decoration-break: slice;
  }
  @media (width <= 520px) {
    .ms-lesson-prose .ms-prose .ms-inline-code { font-size: .85em }
  }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold) { max-inline-size: 100% }
  ${hubSourceFold}
  .ms-lesson-prose figure .ms-code-head { flex-wrap: nowrap }
  .ms-lesson-prose figure .ms-code-actions { margin-inline-start: auto }
  .ms-lesson-prose .ms-prose .ms-table-scroll { max-inline-size: none; container: ob-table / inline-size; margin-block: 28px }
  .ms-prose .ms-table-scroll table { table-layout: fixed; width: 100%; font-size: 14px }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) {
    min-width: 0; overflow-wrap: anywhere; padding: 14px 9px; line-height: 1.55; text-wrap: pretty;
  }
  #evidence-chain th:first-child { width: 17% }
  #evidence-chain th:nth-child(2) { width: 26% }
  #where-to-go-next th:nth-child(2) { width: 24% }
  .ms-lesson-prose .ms-table-scroll td a { display: inline; padding-block: 5px; font-weight: 600 }
  @container ob-table (width < 760px) {
    .ms-prose .ms-table-scroll table:has(td[data-column]):not(:has(thead a)) {
      display: block;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
      & tbody, & tr { display: block }
      & tr { padding-block: 12px; border-block-start: 1px solid var(--ms-border) }
      & td[data-column]:nth-child(n) { display: block; width: auto; padding: 5px 0; border: 0 }
      & td::before { display: none }
      & td:first-child { font-size: 16px; font-weight: 590 }
    }
    :is(#evidence-chain,#correlation-and-spans) .ms-table-scroll table tr td[data-column]:not(:first-child)::before {
      display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px; font-weight: 600;
    }
  }

  .ob-chain {
    --pad: clamp(12px, 2vw, 22px);
    --line: 1px solid var(--ms-hairline);
    container: ob / inline-size; margin-block: 26px; border-radius: var(--ms-radius);
    background: var(--ms-surface); border: var(--line); box-shadow: var(--ms-shadow);
    font: 480 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
    overflow-wrap: anywhere; text-wrap: pretty;
  }
  .ob-top, .ob-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-inline: var(--pad) }
  .ob-top { justify-content: space-between; padding-block-start: var(--pad) }
  .ob-top h3 { font: 620 18px/1.4 var(--ms-mono); letter-spacing: normal }
  .ob-caption { padding: 5px var(--pad) 0; color: var(--ms-ink-muted); font-size: 13px }
  .ob-state, .ob-result {
    display: inline-block; border-radius: 4px; padding: 3px 8px;
    font: 580 13px/1.45 var(--ms-mono); color: var(--ms-ok); background: var(--ms-ok-soft);
  }
  .ob-state:not([data-phase=Live]) { color: var(--ms-ink-muted); background: var(--ms-well) }
  .ob-detail dd:has(.ob-result) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px 9px }
  .ob-result[data-lost=true], .ob-state[data-phase=Failed] { color: var(--ms-warn); background: var(--ms-warn-soft) }
  .ob-controls { padding-block: 14px var(--pad) }
  .ob-chain button { min-block-size: 42px; font-size: 14px; font-weight: 570; scroll-margin-block: calc(var(--ms-header) + 10px) }
  .ob-controls button { padding: 8px 12px; border: 1px solid var(--ms-border); text-wrap: balance }
  .ob-controls button span {
    display: grid; place-items: center; flex: none; width: 16px; height: 16px; line-height: 1; border-radius: 3px; border: 1px solid currentColor;
  }
  .ob-controls button[aria-pressed=true] { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor }
  .ob-controls .ob-run[data-phase=Preview], .ob-controls button[aria-pressed=true] span, .ob-hops button[aria-pressed=true] .ob-step {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .ob-controls button:last-child { margin-inline-start: auto }
  .ob-controls button:hover { box-shadow: inset 0 0 0 1px currentColor }
  .ob-hops { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); background: var(--ms-well); border-block: var(--line) }
  .ob-hops button {
    position: relative; display: grid; grid-template-rows: auto auto 1fr; justify-items: center;
    align-items: start; gap: 3px; padding: 14px 6px; border: none; border-radius: 0;
  }
  .ob-hops button:focus-visible { outline-offset: -3px }
  .ob-hops button[aria-pressed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); box-shadow: inset 0 -3px currentColor;
  }
  .ob-step {
    display: grid; place-items: center; width: 28px; height: 28px; border: 1px solid var(--ms-border);
    border-radius: 50%; background: var(--ms-surface); font: 650 14px/1 var(--ms-mono);
  }
  .ob-hops button:not(:last-child)::after, .ob-hops button:not(:first-child)::before {
    content: ""; position: absolute; inset: 28px 0 auto calc(50% + 20px); border-top: 1px solid var(--ms-border); pointer-events: none;
  }
  .ob-hops button:not(:first-child)::before { inset-inline: 0 calc(50% + 20px) }
  .ob-hops button:not(:first-child) .ob-step::before {
    content: ""; position: absolute; inset: 24px auto auto calc(50% - 20px - 9px); width: 9px; height: 9px; transform: rotate(45deg);
    border: solid var(--ms-border); border-width: 1px 1px 0 0;
  }
  .ob-summary { color: var(--ms-ink-muted); font: 490 13px/1.4 var(--ms-mono) }
  .ob-detail { display: flex; flex-direction: column; padding-block-start: var(--pad) }
  .ob-detail > :is(strong,dl) { margin-inline: var(--pad) }
  @container ob (width >= 545px) {
    .ob-detail { min-block-size: 515px }
    .ob-detail dl { display: grid; flex: 1; align-content: stretch }
    .ob-detail dl > div { align-content: center }
  }
  @container ob (width >= 800px) {
    .ob-detail { min-block-size: 465px }
  }
  .ob-detail > strong { display: block; font-size: 17px; line-height: 1.4; text-wrap: balance }
  .ob-detail dl { margin-block: 12px 0; border-block-start: var(--line) }
  .ob-detail dl > div { padding-block: 10px; display: grid; grid-template-columns: 14.25rem minmax(0,1fr); gap: 4px 14px; align-items: baseline }
  .ob-detail dl > div + div { border-block-start: var(--line) }
  .ob-detail dt { color: var(--ms-ink-muted); font-weight: 565 }
  .ob-detail code { display: block; font-size: 13px; line-height: 1.65; white-space: normal; overflow-wrap: anywhere }
  .ob-detail .ob-key {
    display: inline-block; padding: 1px 7px; border-radius: 4px; font-weight: 600;
    background: var(--ms-accent-subtle); color: var(--ms-accent);
  }
  .ob-limit {
    display: flex; align-items: baseline; gap: 4px 14px; padding: 14px var(--pad); border-block-start: var(--line);
    background: var(--ms-well); border-radius: 0 0 var(--ms-radius) var(--ms-radius);
  }
  .ob-limit strong { flex: none; color: var(--ms-warn) }
  @container ob (width < 750px) {
    .ob-controls button:last-child { margin-inline-start: 0 }
    .ob-summary { font: 500 13px/1.45 var(--ms-font) }
  }
  @container ob (width < 545px) {
    .ob-detail dl > div { grid-template-columns: 1fr }
    .ob-limit { flex-direction: column }
    .ob-controls button { flex: 1 1 auto }
    .ob-hops { grid-template-columns: 1fr }
    .ob-hops button {
      grid-template-columns: 28px auto 1fr; grid-template-rows: auto; text-align: start;
      padding: 10px var(--pad); align-items: center; gap: 9px;
    }
    .ob-hops button:not(:last-child)::after { inset: calc(50% + 14px) auto 0 calc(var(--pad) + 14px); border: 0; border-left: 1px solid var(--ms-border) }
    .ob-hops button:not(:first-child)::before { inset: 0 auto calc(50% + 14px) calc(var(--pad) + 14px); border: 0; border-left: 1px solid var(--ms-border) }
    .ob-hops button:not(:first-child) .ob-step::before { display: none }
    .ob-hops button[aria-pressed=true] { box-shadow: inset 3px 0 currentColor }
    .ob-summary { justify-self: end; text-align: end }
  }
  @media (prefers-reduced-motion: reduce) { .ob-chain button { transition: none } }
  @media (forced-colors: active) {
    .ob-chain .ob-controls .ob-run, .ob-chain .ob-controls button[aria-pressed=true] span,
    .ob-chain .ob-hops button[aria-pressed=true] .ob-step {
      background: ButtonFace; color: ButtonText; border-color: ButtonText;
    }
    .ob-chain button, .ob-result, .ob-state, .ob-key { border: 1px solid ButtonText }
    .ob-chain button[aria-pressed=true] { outline: 2px solid Highlight; outline-offset: -3px }
    .ob-chain button:focus-visible { outline: 3px dashed Highlight; outline-offset: -4px }
  }
}
}`
