export const styles = `
@layer site-components {
  @scope ([data-lesson="supervision/modeled-error-and-defect"]) {
    .ms-lesson-article { --ms-measure: 760px; }
    .ms-lesson-article .ms-lesson { max-inline-size: 760px; }
    .ms-lesson-article > :is(.ms-lesson-intro,div:has(> .ms-lesson-prose),.ms-pagination) {
      max-inline-size: 760px; margin-inline: auto;
    }
    .ms-lesson-article .ms-lesson-prose { margin-block-start: 30px; }
    .ms-lesson-prose .ms-prose h2 { line-height: 1.23; text-wrap: balance; }
    .ms-lesson-prose .ms-prose :is(p,li) { line-height: 1.62; text-wrap: pretty; }
    .ms-lesson-prose .ms-prose li + li { margin-block-start: .9em; }
    .ms-lesson-prose .ms-prose :is(.ms-inline-code,th,td) { overflow-wrap: anywhere; white-space: normal; }
    .ms-lesson-prose .ms-prose [data-long-identifier] { display: inline-block; max-inline-size: 100%; }
    @media (width >= 420px) {
      .ms-lesson-prose .ms-prose .ms-inline-code[data-long-identifier] { white-space: nowrap; }
    }
    .ms-lesson-prose .ms-prose a { padding-block: 4px; }
    #classification li::marker { color: var(--ms-ink-muted); font-weight: 600; }
    #classification li:first-child strong code, #payload tbody tr:first-child td:first-child code { color: var(--ms-warn); }
    #classification li:nth-child(2) strong code, #payload tbody tr:last-child td:first-child code { color: var(--ms-error); }
    .ms-lesson-prose .ms-prose .ms-table-scroll { max-inline-size: 100%; }
    .ms-lesson-prose .ms-table-scroll table { width: 100%; table-layout: fixed; font-size: 14px; }
    .ms-lesson-prose .ms-table-scroll :is(td,th) { min-width: 0; line-height: 1.55; }
    .ms-lesson-prose .ms-table-scroll th { vertical-align: bottom; }
    .ms-lesson-prose .ms-table-scroll :is(td,th):last-child { padding-inline-end: 6px; }
    .ms-lesson-prose .ms-table-scroll .ms-inline-code { display: inline-block; max-inline-size: 100%; line-height: 1.36; }
    #payload td:nth-child(3) .ms-inline-code { display: inline; }
    #payload th:nth-child(1) { width: 22%; }
    #payload th:nth-child(2) { width: 25%; }
    #payload th:nth-child(3) { width: 28%; }
    #listeners th:nth-child(1) { width: 19%; }
    #listeners th:nth-child(2) { width: 27%; }
    #listeners th:nth-child(3) { width: 20%; }
    @media (width < 560px) {
      .ms-lesson-prose .ms-table-scroll table { display: block; }
      .ms-lesson-prose .ms-table-scroll td:first-child { font-weight: 620; }
    }
    .me-lab {
      container: review / inline-size; margin-block: 24px; scroll-margin-block-start: var(--ms-header);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      background: var(--ms-surface); box-shadow: var(--ms-shadow);
      font: 470 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
    }
    .me-lab > * { --pad: clamp(12px, 3cqi, 20px); }
    .me-head, .me-rule, .me-order, .me-strip, .me-choices {
      display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px;
    }
    .me-head, .me-rule, .me-order, .me-choices, .me-wait, .me-lab [role="alert"] { padding: 0 var(--pad) var(--pad); }
    .me-head { padding-block-start: var(--pad); justify-content: space-between; }
    .ms-prose .me-head h3 { margin: 0; font-size: 18px; line-height: 1.25; }
    .me-lab code { font: 500 13px/1.55 var(--ms-mono); overflow-wrap: anywhere; }
    .me-head code, .me-field span, .me-strip span, .me-order span, .me-entries span {
      color: var(--ms-ink-muted); font-size: 13px;
    }
    .me-choices { gap: 6px; }
    .me-lab button {
      min-block-size: 40px; padding: 7px 10px; background: var(--ms-surface-raised);
      border: 1px solid var(--ms-border); box-shadow: var(--ms-key-shadow);
      scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .me-choices button { flex: 1 0 auto; }
    .me-lab button:hover { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); }
    .me-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .me-lab button:active { box-shadow: none; }
    .me-lab button:is([aria-pressed="true"],[data-command="cancel"]) {
      color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
    }
    .me-lab button:hover { text-decoration: underline; text-underline-offset: 3px; }
    .me-modes {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 4px;
      margin: 0 var(--pad) var(--pad); background: var(--ms-well); border-radius: var(--ms-inner);
    }
    .me-modes button { background: transparent; box-shadow: none; border-color: transparent; }
    .me-lab .me-modes button[aria-pressed="true"] {
      background: var(--ms-surface-raised); color: var(--ms-ink); border-color: var(--ms-border);
      font-weight: 650; box-shadow: var(--ms-key-shadow);
    }
    :where(:scope[data-polarity="dark"]) .me-lab .me-modes button[aria-pressed="true"] {
      background: color-mix(in srgb, var(--ms-surface-raised), var(--ms-ink) 10%);
      border-color: color-mix(in srgb, var(--ms-border), var(--ms-ink) 20%);
    }
    .me-rule { display: grid; grid-template-columns: 1fr auto; gap: 14px; }
    .me-rule code { min-block-size: 2lh; text-wrap: pretty; }
    .me-transition { font: 500 15px/1.55 var(--ms-mono); }
    .me-transition code { font-size: 15px; font-weight: 600; }
    .me-transition code:last-child { color: var(--ms-accent); }
    [data-explorable="review-listeners"] .me-summary { grid-template-columns: 1fr 1fr 1.2fr; }
    :scope[data-polarity="dark"] .me-entries span { color: var(--ms-ink); }
    :scope[data-polarity="dark"] .me-summary {
      background: color-mix(in srgb, var(--ms-surface), var(--ms-ink) 6%);
    }
    .me-order { gap: 6px; }
    .me-order span { margin-inline-end: 6px; }
    .me-order button { min-block-size: 34px; font-family: var(--ms-mono); }
    .me-result { --tone: var(--ms-accent); border-block-start: 1px solid var(--ms-hairline); }
    [data-state="Halted"] { --tone: var(--ms-error); }
    [data-state="Halted"] .me-entries div:last-child code { color: var(--tone); }
    [data-state="NeedsManualReview"] { --tone: var(--ms-warn); }
    [data-explorable="review-listeners"] .me-result { --tone: var(--ms-ink); }
    [data-state="Cancelled"] { --tone: var(--ms-ok); }
    [data-state="Parked"] :is(.me-transition code:last-child,.me-summary .me-field:nth-child(2) code) { color: var(--ms-error); }
    .me-summary, .me-payload, .me-incident {
      display: grid; align-items: baseline; grid-template-columns: 1fr 1fr;
      padding: var(--pad); gap: 12px 18px;
    }
    .me-summary { grid-template-columns: .52fr 1fr 1fr; background: var(--ms-well); }
    .me-field { display: grid; gap: 3px; }
    .me-summary code { font-size: 15px; font-weight: 610; color: var(--tone); }
    .me-strip { padding: 12px var(--pad); justify-content: space-between; }
    .me-strip code { font-weight: 620; }
    .me-entries { display: flex; flex-wrap: wrap; gap: 10px 0; margin-inline: var(--pad); padding-block-end: var(--pad); }
    .me-entries div { flex: 1 0 auto; display: grid; gap: 4px; }
    .me-entries span { display: flex; align-items: center; gap: 5px; }
    .me-entries span::before { content: ""; border: 4px solid var(--ms-border); border-radius: 50%; }
    .me-entries div:not(:last-child) span::after { content: ""; flex: 1; margin-inline-end: 6px; border-top: 1px solid var(--ms-hairline); }
    .me-entries div:last-child span::before { border-color: var(--tone); }
    .me-entries [data-event="WaitRetry"] span::before { border-color: var(--ms-warn); border-radius: 1px; }
    .me-entries code { padding-inline-end: 6px; }
    .me-payload, .me-incident { border-block-start: 1px solid var(--ms-hairline); }
    .me-payload code { color: var(--tone); }
    .me-payload .me-field span, .me-incident span { font: 12px/1.5 var(--ms-mono); }
    .me-message { font-weight: 400; margin-block-start: 4px; }
    .me-incident { grid-template-columns: 1fr 2fr; }
    @container review (width < 620px) {
      .me-choices:not(.me-modes) { display: grid; grid-template-columns: 1fr 1fr; }
      .me-choices:not(.me-modes) button:last-child { grid-column: 1/-1; }
      .me-modes button { padding: 5px 2px; line-height: 1.25; text-wrap: balance; }
      .me-rule { grid-template-columns: 1fr; justify-items: start; gap: 8px; }
      .me-rule code { min-block-size: 3lh; }
      .me-transition, .me-transition code { font-size: 13px; }
      [data-explorable="review-listeners"] .me-summary { grid-template-columns: 1fr; }
      [data-explorable="review-listeners"] .me-summary .me-field { display: flex; justify-content: space-between; align-items: baseline; }
      .me-entries div:nth-child(3n) span::after { display: none; }
      .me-summary { grid-template-columns: 1fr 1fr; gap: 8px; }
      .me-summary .me-field:first-child { grid-column: 1/-1; display: flex; align-items: baseline; gap: 8px; }
      .me-summary code { font-size: 13px; }
      .me-payload, .me-incident { grid-template-columns: 1fr; }
      .me-entries { display: grid; grid-template-columns: repeat(3, 1fr); }
      .me-entries:has(> :nth-child(2):last-child) { grid-template-columns: 1fr 1fr; }
      .me-order button { flex: 1 0 auto; }
      .me-order span { flex-basis: 100%; }
    }
    @container review (width < 345px) {
      .me-summary { grid-template-columns: 1fr; }
      .me-summary .me-field { display: flex; justify-content: space-between; align-items: baseline; }
      .me-summary code { text-align: end; }
    }
    @media (forced-colors: active) {
      .me-result { --ms-accent: CanvasText; }
      :scope a[href] { color: LinkText; }
      :scope :is(.ms-doc-section,.ms-outline,.ms-doc-nav) a[aria-current] {
        forced-color-adjust: none; color: HighlightText; background: Highlight;
        border-color: Highlight; text-decoration: underline; text-underline-offset: 3px;
      }
      .me-lab button { color: ButtonText; background: ButtonFace; border-color: ButtonText; }
      .me-lab button[data-command="cancel"],
      .me-lab :is(.me-choices,.me-order) button[aria-pressed="true"] {
        forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText;
        box-shadow: none;
      }
      .me-lab button[aria-pressed="true"] { text-decoration: underline 2px; text-underline-offset: 3px; }
      .me-lab button:focus-visible { outline: 3px solid ButtonText; outline-offset: 2px; }
    }
    @media (prefers-reduced-motion: reduce) { .me-lab button { transition: none; } }
  }
}
`
