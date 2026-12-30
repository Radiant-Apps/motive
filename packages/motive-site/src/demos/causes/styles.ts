export const styles = `@layer site-components {
  @scope ([data-lesson="supervision/causes-and-defect-channels"]) {
    .ms-lesson-article > :is(.ms-lesson-intro,div:has(> .ms-lesson-prose),.ms-pagination) {
      max-inline-size: 832px; margin-inline: auto;
    }
    .ms-lesson-article .ms-lesson-prose { margin-block-start: 20px; }
    .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size: none; }
    .ms-prose :is(p,li) a, .ms-table-scroll td a { padding-block: 3px; }
    .ms-prose .ms-inline-code { box-decoration-break: slice; white-space: normal; overflow-wrap: anywhere; }
    .ms-lesson-prose .ms-table-scroll :is(th,td):first-child { min-inline-size: 13rem; }
    .ms-source-fold summary { min-block-size: 40px; gap: 8px; flex-wrap: wrap; }
    .ms-code-head .ms-copy { min-block-size: 32px; min-inline-size: 32px; }
    .cd-lab {
      container: cause / inline-size; margin-block: 20px; border-radius: var(--ms-radius);
      color: var(--ms-ink); background: var(--ms-surface); border: 1px solid var(--ms-border);
      font: 470 14px/1.5 var(--ms-font); overflow-wrap: anywhere; text-wrap: wrap;
      box-shadow: var(--ms-shadow); scroll-margin-block: calc(var(--ms-header) + 12px);
    }
    .cd-lab > * { --pad: clamp(12px, 3cqi, 20px); }
    .ms-prose .cd-lab h3 { font: 620 18px/1.3 var(--ms-font); margin: 0; padding: var(--pad) var(--pad) 12px; text-wrap: balance; }
    .cd-lab code, .cd-lab dt { font: 500 13px/1.5 var(--ms-mono); }
    .cd-choices {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;
      padding: 0 var(--pad) var(--pad);
    }
    .cd-lab button {
      transition: none;
      border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-key);
      background: var(--ms-surface-raised); color: var(--ms-ink); font: 550 14px/1.35 var(--ms-font);
      min-block-size: 42px; padding: 7px; text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 14px);
    }
    .cd-lab button:hover { text-decoration: underline; text-underline-offset: 3px; }
    .cd-lab button[aria-pressed=true] {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
      text-decoration: underline 2px; text-underline-offset: 3px;
    }
    .cd-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .cd-reasons, .cd-schema {
      display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
      padding: 12px var(--pad); background: var(--ms-well);
      border-block: 1px solid var(--ms-hairline);
    }
    .cd-reasons code, .cd-object [data-tag] {
      background: var(--ms-surface); padding: 3px 7px; border-radius: var(--ms-key);
      border: 1px solid currentColor; color: var(--ms-accent);
    }
    .cd-reasons [data-kind=Die], .cd-object [data-tag=absent], [data-state=Halted] { --tone: var(--ms-error); }
    .cd-reasons [data-kind=Die], .cd-object [data-tag=absent] { color: var(--tone); }
    .cd-columns { display: grid; grid-template-columns: 1fr 1fr; }
    .cd-columns > div, .cd-incident { display: grid; min-inline-size: 0; align-content: start; gap: 10px; padding: var(--pad); }
    .cd-columns > div + div { border-inline-start: 1px solid var(--ms-hairline); }
    .cd-lab dl, .cd-lab dd { margin: 0; }
    .cd-lab dl { display: grid; gap: 10px; }
    .cd-lab dt { color: var(--ms-ink-muted); }
    .cd-columns dd code { font-weight: 610; font-size: 14px; }
    .cd-columns > div:first-child dl > div:last-child code { color: var(--ms-accent); }
    .cd-columns > div:last-child dl > div:first-child code { color: var(--tone,var(--ms-accent)); }
    .cd-incident { border-block-start: 1px solid var(--ms-hairline); }
    .cd-incident dl { grid-template-columns: 2.6fr 1fr 1.6fr; }
    .cd-incident dl > div { min-inline-size: 0; }
    .cd-codec { grid-template-columns: 1fr 1.32fr 1fr; }
    .cd-schema strong { display: none; }
    .cd-codec pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; font: 500 13px/1.45 var(--ms-mono); }
    .cd-codec pre code { font-size: 12px; }
    .cd-object { display: grid; justify-items: start; gap: 6px; }
    .cd-object + .cd-object { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; }
    .cd-object code:first-child { font-weight: 650; }
    @container cause (width < 720px) {
      .cd-codec { grid-template-columns: 1fr; }
      .cd-schema strong { display: block; flex-basis: 100%; }
      .cd-schema strong code { color: var(--ms-accent); }
      [data-schema=Halted] .cd-schema strong code { color: var(--ms-error); }
      .cd-codec > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
      .cd-incident dl { grid-template-columns: 1fr 1.65fr; }
      .cd-incident dl > div:first-child { grid-column: 1/-1; }
    }
    @container cause (width < 530px) {
      .cd-columns { grid-template-columns: 1fr; }
      .cd-columns > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
      .cd-lab button { font-size: 13px; padding-inline: 4px; }
      .cd-columns dl > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; justify-content: space-between; }
      .cd-lab dd { min-inline-size: 0; }
      .cd-lab dl { gap: 6px; }
      .cd-reasons strong { flex-basis: 100%; }
    }
    @media (width < 560px) {
      .ms-pagination a[rel=prev] { flex-shrink: 0; }
      .ms-lesson-prose .ms-prose .ms-inline-code[data-long-identifier] { display: inline-block; max-inline-size: 100%; }
      .ms-lesson-prose .ms-table-scroll table { display: block; }
      .ms-lesson-prose .ms-table-scroll tbody tr {
        border: 1px solid var(--ms-border); border-radius: var(--ms-inner); margin-block: 10px; padding: 8px 12px;
      }
      .ms-lesson-prose .ms-table-scroll :is(th,td):first-child { min-inline-size: 0; }
    }
    @media (forced-colors: active) {
      .cd-lab { --ms-accent: CanvasText; --ms-error: CanvasText; }
      .cd-lab .cd-object { padding: 6px; }
      .cd-lab, .cd-lab :is(.cd-reasons,.cd-schema,.cd-columns > div,.cd-object,.cd-incident),
      .cd-lab :is(.cd-reasons code,[data-tag]), .ms-table-scroll tbody tr, .ms-source-fold {
        border-color: CanvasText;
      }
      .cd-lab :is(.cd-object,.cd-columns > div,.cd-incident) { border: 1px solid CanvasText; }
      .ms-lesson-article button, .ms-source-fold summary { border: 1px solid ButtonText; }
      .cd-lab button[aria-pressed=true] {
        forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText;
        box-shadow: none; text-decoration: underline 2px; text-underline-offset: 3px;
      }
      .cd-lab button:focus-visible { outline: 3px solid ButtonText; }
      .cd-lab [data-tag=absent] { border-style: dashed; }
    }
  }
}`
