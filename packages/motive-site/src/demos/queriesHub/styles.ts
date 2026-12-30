export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/queries"]) {
  .ms-lesson-article .ms-lesson-intro .ms-deck,
  .ms-lesson-article .ms-prose > section > :is(p,ol,ul) {
    max-inline-size: 64ch; font-size: clamp(16px,1.18vw,17px); line-height: 1.62;
  }
  .ms-lesson-article .ms-prose > section > :is(figure,.ms-source-fold) { max-inline-size: 850px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); line-height: 1.2; max-inline-size: 38ch; }
  .ms-lesson-prose .ms-prose > section > h3 { margin-block: 36px 12px; font-size: clamp(18px,1.5vw,21px); }
  .ms-lesson-article .ms-lesson-prose .ms-prose code.ms-inline-code {
    padding-inline: .16em; box-decoration-break: slice; font-size: .87em; overflow-wrap: break-word; word-break: normal;
  }
  .ms-lesson-article .ms-prose strong code.ms-inline-code { font-weight: 650; }
  @media (width < 360px) {
    .ms-lesson-article .ms-lesson-prose .ms-prose li code.ms-inline-code { font-size: 12.5px; }
  }
  #query-perspective-selection > p:first-child { max-inline-size: 850px; }
  #query-perspective-selection p a, #when-to-use-each-piece td a { display: inline-block; min-block-size: 24px; }
  #when-to-use-each-piece .ms-table-scroll { max-inline-size: 850px; }
  #when-to-use-each-piece table :is(th,td) { min-width: 0; text-wrap: pretty; overflow-wrap: normal; }
  #when-to-use-each-piece td a { font-weight: 620; text-wrap: balance; }
  #when-to-use-each-piece td code.ms-inline-code { white-space: nowrap; }
  @media (width >= 560px) {
    #when-to-use-each-piece table { width: 100%; font-size: 15px; }
    #when-to-use-each-piece :is(th,td) { padding: 12px 8px; }
    #when-to-use-each-piece th:first-child { width: 24%; }
    #when-to-use-each-piece th:nth-child(2) { width: 28%; }
  }
  @media (width < 560px) {
    #query-perspective-selection .ms-code-scroll { line-height: 18px; }
    #query-perspective-selection .ms-code-line { min-block-size: 18px; }
    #when-to-use-each-piece table { display: block; }
    #when-to-use-each-piece td[data-column]::before { display: none; }
    #when-to-use-each-piece td a { font-size: 16px; }
    #when-to-use-each-piece td[data-column] { padding-block: 3px; }
  }
  .ms-source-fold summary, .ms-lesson-prose .ms-copy { min-block-size: 38px; }
  @container ms-code (width < 720px) {
    .ms-lesson-prose figure .ms-source { white-space: pre; overflow-wrap: normal; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
  }
  .qh-lab {
    container: qh / inline-size; margin-block: 26px 32px; max-inline-size: 960px;
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font: 480 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
    text-wrap: wrap; overflow-wrap: anywhere;
  }
  .qh-lab > * { --pad: clamp(12px, 2.1cqi, 20px); }
  .qh-lab code, .qh-lab button, .qh-bar, .qh-region strong {
    font: 510 13px/1.55 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: lining-nums tabular-nums;
  }
  .ms-prose .qh-lab h3 { margin: 0 0 12px; font: 620 16px/1.4 var(--ms-font); }
  .qh-lab h3 code { font-size: 15px; font-weight: 625; }
  .qh-bar,.qh-actions,.qh-choices,.qh-region { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .qh-bar { padding: 14px var(--pad) 4px; gap: 6px 18px; }
  .qh-path, .qh-bar > strong { color: var(--ms-accent); font-size: 15px; font-weight: 620; }
  .qh-path::before, .qh-bar > strong::before {
    content: ""; display: inline-block; inline-size: 8px; aspect-ratio: 1; border-radius: 50%;
    background: var(--ms-ok); border: 1px solid var(--ms-ok); margin-inline-end: 8px;
  }
  .qh-actions { padding: 10px var(--pad) var(--pad); }
  .qh-lab button {
    min-block-size: 42px; min-inline-size: 0; padding: 6px 12px; border: 1px solid var(--ms-border);
    border-radius: var(--ms-key); color: var(--ms-ink); background: var(--ms-surface-raised);
    scroll-margin-block-start: calc(var(--ms-header) + 18px);
  }
  .qh-actions button:last-child { margin-inline-start: auto; }
  .qh-actions button:nth-child(3) { min-inline-size: 16ch; }
  .qh-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; opacity: 1; }
  .qh-lab button:enabled:hover:where(:not([role="tab"])) { background: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent); }
  .qh-lab button:focus-visible, .qh-panel:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .qh-lab button[aria-pressed="true"]:enabled {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); font-weight: 650;
  }
  .qh-results, .qh-panel {
    padding: var(--pad); background: var(--ms-well); border-block: 1px solid var(--ms-hairline);
  }
  .qh-lab dl > div {
    display: grid; grid-template-columns: 148px minmax(0,1fr); gap: 3px 12px;
    padding-block: 9px; align-items: first baseline;
  }
  .qh-lab dl > div + div { border-block-start: 1px solid var(--ms-hairline); }
  .qh-lab dl > div:first-child { padding-block-start: 0; }
  .qh-lab dl > div:last-child { padding-block-end: 0; }
  .qh-lab dt { color: var(--ms-ink-muted); }
  .qh-results dl > div { grid-template-columns: 44% minmax(0,1fr); }
  .qh-results dt > code:first-child { color: var(--ms-ink); font-weight: 620; font-size: 14px; }
  .qh-results .qh-expression { display: block; font-size: 12px; }
  .ms-lesson-article .qh-lab dd { text-wrap: wrap; }
  .qh-lab dd code, .qh-proof code { font-size: 14px; }
  .qh-results dd, .qh-answer { color: var(--ms-accent); }
  .qh-perspective { padding: var(--pad); }
  .qh-proof {
    display: grid; gap: 6px; margin-block-start: 14px; padding: 12px 14px;
    background: var(--ms-well); border-inline-start: 3px solid var(--ms-ok);
  }
  .qh-proof > code, .qh-expression, .qh-panel dl > div:first-child code { overflow-wrap: normal; }
  .qh-proof strong { color: var(--ms-ok); }
  .qh-proof[data-valid="false"] { border-color: var(--ms-error); }
  .qh-proof[data-valid="false"] strong { color: var(--ms-error); }
  .qh-proof .qh-answer { font-size: 15px; font-weight: 600; }
  .qh-regions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; padding: 8px var(--pad) var(--pad); }
  .qh-region {
    justify-content: space-between; padding: 10px 12px;
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); background: var(--ms-well);
  }
  .qh-region > div { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
  .qh-region strong { font-weight: 650; }
  .qh-region button { min-inline-size: 16ch; }
  .qh-station .ms-tabs {
    display: flex; flex-wrap: wrap; border: 0; border-radius: 0; margin: 0;
    border-block-start: 1px solid var(--ms-hairline);
  }
  .qh-station .ms-tabs button {
    flex: 1 0 auto; white-space: nowrap; background: transparent; border: 0; border-radius: 0; padding-inline: 8px;
    position: relative; font-weight: 610; text-decoration: none;
  }
  .qh-station .ms-tabs button[aria-selected="false"]:hover { background: var(--ms-well); color: var(--ms-ink); }
  .qh-station .ms-tabs button[aria-selected="true"] {
    background: var(--ms-accent-subtle); color: var(--ms-accent);
  }
  .qh-station .ms-tabs button[aria-selected="true"]::after {
    content: ""; position: absolute; inset: auto 0 0; border-block-end: 3px solid currentColor;
  }
  .qh-station .ms-tabs button:focus-visible { outline-offset: -5px; }
  .qh-panel:focus-visible { outline-offset: -4px; }
  .qh-panel { border-block-end: 0; border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  @container qh (width < 640px) {
    .qh-regions { grid-template-columns: minmax(0,1fr); gap: 8px; }
    .qh-station .ms-tabs { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .qh-station .ms-tabs button { padding-inline: 4px; }
    .qh-station .ms-tabs button:nth-child(even) { border-inline-start: 1px solid var(--ms-hairline); }
    .qh-station .ms-tabs button:nth-child(n + 3) { border-block-start: 1px solid var(--ms-hairline); }
    .qh-station .ms-tabs button:last-child { grid-column: 1 / -1; }
  }
  @container qh (width < 560px) {
    .qh-actions, .qh-choices { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .qh-lab .qh-actions button { min-inline-size: 0; margin: 0; }
    .qh-lab button { padding-inline: 5px; font-size: 12px; min-block-size: 38px; }
    .qh-bar { padding-block: 10px 0; gap: 2px 12px; }
    .qh-path, .qh-bar > strong { flex-basis: 100%; }
    .qh-bar code { font-size: 12px; }
    .qh-lab .qh-actions, .qh-lab .qh-choices { gap: 6px; }
    .ms-lesson-article .qh-results dd[data-read="root"], .qh-proof > code:first-child { text-wrap: balance; }
    .qh-results [data-read="orderStatus"] code { display: block; max-inline-size: 30ch; }
    .ms-prose .qh-lab h3 { margin-block-end: 8px; }
    .qh-proof { margin-block-start: 10px; padding: 8px 10px; gap: 3px; }
    .qh-results, .qh-perspective { padding-block: 10px; }
    .qh-lab dl > div { grid-template-columns: minmax(0,1fr); gap: 2px; padding-block: 5px; }
    .qh-results dl > div { gap: 0; padding-block: 4px; }
    .qh-results dt > code:first-child { margin-inline-end: 10px; }
    .qh-results .qh-expression { display: inline; }
    .qh-lab dd code, .qh-proof code { font-size: 13px; }
    .qh-region { gap: 4px; padding: 6px 8px; }
    .qh-region > div { flex: 1 1 12ch; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .qh-lab button { transition: transform 90ms ease-out; }
    .qh-lab button:enabled:active:where(:not([role="tab"])) { transform: translateY(1px); }
  }
  @media (forced-colors: active) {
    .qh-lab button { border: 1px solid ButtonText; }
    .qh-lab button:disabled { border-color: GrayText; color: GrayText; }
    .qh-lab button[aria-pressed="true"]:enabled {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: HighlightText;
      text-decoration: underline 2px; text-underline-offset: 3px;
    }
    .qh-lab button:focus-visible,.qh-panel:focus-visible { outline-color: CanvasText; }
    .qh-station .ms-tabs button[aria-selected="true"]::after { border-color: Highlight; }
    .qh-proof,.qh-path::before,.qh-bar > strong::before { border-color: CanvasText; }
  }
 }
}`
