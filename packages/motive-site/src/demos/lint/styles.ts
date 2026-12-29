export const styles = `@layer site-components {
 @scope ([data-lesson="lint/overview"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-prose { max-inline-size: 1110px; }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(44px,5vw,72px); }
  .ms-lesson-prose h2 { font-size: clamp(22px,2.2vw,28px); letter-spacing: -.022em; }
  .ms-lesson-article .ms-lesson-intro .ms-deck { max-inline-size: 80ch; }
  .ms-lesson-prose .ms-prose > section > p { max-inline-size: 68ch; font-size: clamp(16px,1.25vw,17px); }
  .ms-prose .ms-callout { font-size: 16px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-prose .ms-inline-code[data-short-code] { white-space: nowrap; }
  .ms-prose .ms-inline-code[data-short-code] wbr { display: none; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: 82ch; }
  .ms-table-scroll { container: lint-table / inline-size; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-width: 0; overflow-wrap: anywhere; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: none; }
  #style-rules td:first-child { color: var(--ms-accent); font: 610 14px/1.5 var(--ms-mono); }
  #style-rules td:nth-child(n+4) { font: 500 13px/1.6 var(--ms-mono); }
  #style-rules td:nth-child(6) { color: var(--ms-warn); }
  #advisories td:last-child { width: 32%; }
  #oxlint-and-cli .ms-table-scroll { max-inline-size: 76ch; }
  #oxlint-and-cli th:first-child { width: 6rem; }
  @container lint-table (width >= 820px) {
    #style-rules th:nth-child(2) { width: 28%; }
    #style-rules th:nth-child(3) { width: 40%; }
    #style-rules :is(th,td):nth-child(n+4) { text-align: center; }
  }
  @container lint-table (width < 820px) {
    :is(#style-rules,#advisories) table { display: block; font-size: 14px; }
    :is(#style-rules,#advisories) thead {
      position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%);
    }
    :is(#style-rules,#advisories) tbody { display: block; }
    :is(#style-rules,#advisories) tr {
      display: grid; gap: 8px 12px; padding-block: 16px; border-block-start: 1px solid var(--ms-hairline);
    }
    :is(#style-rules,#advisories) td[data-column] { display: block; width: auto; padding: 0; border: 0; grid-column: 1 / -1; }
    #style-rules tr { grid-template-columns: 1.28fr 1fr 1fr; }
    #style-rules td[data-column]:nth-child(n+4) { grid-column: auto; }
    :is(#style-rules,#advisories) td::before {
      display: block; content: attr(data-column) / ""; font: 530 12px/1.5 var(--ms-font); color: var(--ms-ink-muted);
    }
    #style-rules td:nth-child(-n+3)::before { display: none; }
  }

  .lint-lab {
    container: lint / inline-size; margin-block-start: 24px; border: 1px solid var(--ms-hairline);
    background: var(--ms-surface); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
  }
  .lint-lab :is(button,[tabindex]) { scroll-margin-block: calc(var(--ms-header) + 12px) 16px; }
  .lint-controls,.lint-controls > div,.lint-files,.lint-command,.lint-location {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  }
  .lint-controls,.lint-command { justify-content: space-between; padding: 14px 16px; gap: 12px; }
  .lint-controls > div { padding: 3px; border-radius: var(--ms-inner); background: var(--ms-well); border: 1px solid var(--ms-hairline); }
  :is(.lint-controls,.lint-files) button {
    flex: auto; min-block-size: 36px; padding: 6px 11px; font: 560 13px/1.4 var(--ms-mono);
  }
  :is(.lint-controls,.lint-files) button:enabled:hover { border-color: var(--ms-accent); }
  :is(.lint-controls,.lint-files) button[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); }
  .lint-controls [aria-label="Fix authority"] [aria-pressed]::before {
    content: "" / ""; flex: none; inline-size: 14px; block-size: 14px; border: 1px solid currentColor; border-radius: 3px;
    display: grid; place-content: center;
  }
  .lint-controls [aria-label="Fix authority"] [aria-pressed=true]::before { content: "✓" / ""; }
  .lint-command { font: 500 13px/1.6 var(--ms-mono); background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .lint-command strong { font: 590 14px/1.5 var(--ms-font); }
  .lint-command code span { white-space: nowrap; }
  .lint-command > span { color: var(--ms-accent); background: var(--ms-accent-subtle); border-radius: var(--ms-key); padding: 2px 7px; }
  .lint-panes { display: grid; grid-template-columns: minmax(0,1.55fr) minmax(0,1fr); }
  .lint-source { border-inline-end: 1px solid var(--ms-hairline); }
  .lint-files,.lint-findings > strong { padding: 12px; min-block-size: 60px; display: flex; align-items: center; }
  .lint-files button { flex: 0 1 auto; }
  .lint-files button[data-changed]::after {
    content: "" / ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor;
  }
  .lint-files small { margin-inline-start: auto; color: var(--ms-ink-muted); font-size: 13px; }
  .lint-code,.lint-list {
    position: relative; display: block; overflow-y: auto;
    scrollbar-width: thin; border-block-start: 1px solid var(--ms-hairline);
  }
  .lint-code { background: var(--ms-code-bg); font: 500 13px/1.65 var(--ms-mono); max-block-size: calc(30lh + 1px); }
  .lint-list { max-block-size: 46em; }
  .lint-consumer { border-block-start: 1px solid var(--ms-hairline); padding: 16px; }
  .lint-line { display: grid; grid-template-columns: 3ch 2ch minmax(0,1fr); padding-inline: 5px 12px; }
  .lint-line > span { color: var(--ms-ink-muted); text-align: end; user-select: none; }
  .lint-line b { text-align: center; color: var(--ms-error); }
  .lint-list .lint-finding:hover { background: var(--ms-accent-subtle); }
  .lint-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; padding-inline-start: 2ch; text-indent: -2ch; }
  .lint-line[data-mark="+"] { background: var(--ms-ok-soft); }
  .lint-line[data-mark="+"] b { color: var(--ms-ok); }
  .lint-line[data-mark="-"] { background: var(--ms-error-soft); }
  .lint-line[data-current] { background: var(--ms-accent-soft); box-shadow: inset 3px 0 var(--ms-accent); }
  .lint-findings .lint-finding {
    width: 100%; display: grid; justify-content: stretch; gap: 5px; text-align: start; padding: 14px 16px;
    font: 440 14px/1.45 var(--ms-font); border-radius: 0; border: 0; border-block-end: 1px solid var(--ms-hairline);
  }
  .lint-location,.lint-finding code,.lint-report code { font: 510 13px/1.5 var(--ms-mono); }
  .lint-location span { color: var(--ms-ink-muted); margin-inline-start: auto; }
  .lint-location b { border-radius: 4px; padding: 1px 6px; font-size: 12px; background: var(--ms-well); }
  [data-severity=error] b { background: var(--ms-error-soft); color: var(--ms-error); }
  [data-severity=warn] b { background: var(--ms-warn-soft); color: var(--ms-warn); }
  [data-severity=off] { color: var(--ms-ink-muted); }
  .lint-finding[aria-pressed=true] { background: var(--ms-accent-subtle); box-shadow: inset 3px 0 var(--ms-accent); }
  .lint-excerpt { display: none; }
  .lint-lab :is(.lint-finding,.lint-code):focus-visible { outline-offset: -3px; }
  .lint-report > div { display: grid; gap: 12px; padding: 16px; }
  .lint-report > div + div { border-block-start: 1px solid var(--ms-hairline); }
  .lint-report > div > div { display: grid; gap: 4px; }
  .lint-report code { color: var(--ms-accent); }
  .lint-report .lint-totals { grid-template-columns: repeat(auto-fit,minmax(72px,1fr)); gap: 8px; }
  .lint-totals span { display: grid; font-size: 13px; color: var(--ms-ink-muted); }
  .lint-totals strong { font-size: 20px; color: var(--ms-ink); }
  .lint-checkpoints { background: var(--ms-warn-soft); color: var(--ms-warn); padding: 10px; border-radius: var(--ms-key); }
  @container lint (width < 800px) {
    .lint-panes { grid-template-columns: minmax(0,1fr); }
    .lint-source { border: 0; border-block-end: 1px solid var(--ms-hairline); }
    .lint-excerpt { display: block; color: var(--ms-accent); }
    .lint-code { max-block-size: calc(16lh + 1px); max-block-size: calc(round(down, min(42dvh,18lh), 1lh) + 1px); }
    .lint-list { max-block-size: min(52dvh,480px); }
  }
  @container lint (width < 490px) {
    .lint-controls,.lint-command,.lint-files { padding: 10px; }
    .lint-controls > div { width: 100%; }
    .lint-controls [aria-label="Oxlint preset"] { display: grid; grid-template-columns: repeat(3,1fr); gap: 2px; }
    .lint-controls [aria-label="Oxlint preset"] button { padding-inline: 1px; font-size: 12px; }
    .lint-controls [aria-label="Fix authority"] button { flex-basis: 100%; }
    .lint-command { gap: 6px 12px; }
    .lint-command strong { flex-basis: 100%; }
    .lint-files button { flex: auto; padding-inline: 4px; gap: 4px; }
    .lint-files small { font-size: 12px; }
    .lint-line { padding-inline: 0 6px; }
  }
  @media (forced-colors: active) {
    :scope a { --ms-accent: LinkText; }
    .ms-file-type { color: CanvasText; }
    .lint-lab,.lint-lab button,.lint-line[data-current],.lint-checkpoints {
      color: CanvasText; background: Canvas; border-color: CanvasText;
    }
    #style-rules td:first-child,.lint-command span,.lint-report code,.lint-excerpt { color: CanvasText; }
    .lint-checkpoints,.lint-command > span,.lint-location b { border: 1px solid CanvasText; }
    .lint-line[data-mark="+"] { border-inline-start: 2px solid CanvasText; }
    .lint-line[data-mark="-"] { border-inline-start: 2px dashed CanvasText; }
    .lint-controls button:disabled { color: GrayText; border-color: GrayText; }
    .lint-line[data-current] { outline: 2px solid CanvasText; outline-offset: -2px; }
    .lint-lab button[aria-pressed=true],.lint-lab button[aria-pressed=true] * {
      forced-color-adjust: none; color: SelectedItemText; background: SelectedItem; border-color: SelectedItemText;
    }
    .lint-lab .lint-finding[aria-pressed=true] .lint-excerpt { color: CanvasText; background: Canvas; }
    .lint-files button[data-changed]::after { forced-color-adjust: none; background: currentColor; }
    .lint-lab :focus-visible { outline: 2px solid CanvasText; }
  }
 }
}`
