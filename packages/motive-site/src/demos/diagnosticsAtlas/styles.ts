export const styles = `
@scope ([data-lesson="understand/laws"]) {
  .ms-lesson-article { container: laws / inline-size; }
  .ms-lesson-prose { margin-block-start: 18px; }
  .ms-lesson-prose p a { display: inline-block; min-block-size: 24px; min-inline-size: 24px; }
  #reading-errors figure { max-inline-size: none; }
  .ms-lesson-prose .ms-code-scroll { overflow-x: auto; }
  .ms-lesson-prose .ms-code-scroll pre { inline-size: max-content; }
  .ms-lesson-prose .ms-source { white-space: pre; overflow-wrap: normal; padding: 0; text-indent: 0; }
  .ms-lesson-intro .ms-deck { max-inline-size: 88ch; }
  .ms-lesson-prose .ms-inline-code, .ms-deck .ms-inline-code {
    display: inline-block; max-inline-size: 100%; line-height: 1.35; white-space: break-spaces; overflow-wrap: anywhere; word-break: normal;
  }
  @container laws (width < 360px) {
    .ms-lesson-prose { margin-block-start: 12px; }
    .ms-lesson-prose .ms-inline-code { font-size: min(.9em, 4.1cqi); }
  }
  #stages > p .ms-inline-code { display: inline; }
  #stages ul { max-inline-size: none; padding-inline-start: 0; list-style: none; }
  #stages li { min-inline-size: 0; font-size: 15px; line-height: 1.55; text-wrap: pretty; }
  #stages li + li { margin-block-start: 14px; }
  #stages li strong::after { content: ""; display: block; margin-block-end: 6px; }
  @container laws (min-width: 720px) {
    #stages ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px 26px; }
    #stages li { margin: 0; border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; }
    #stages ul > li + li { margin-block-start: 0; }
  }
  .da {
    container: atlas / inline-size; border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    font: 400 14px/1.5 var(--ms-font); color: var(--ms-ink); background: var(--ms-surface);
    box-shadow: var(--ms-shadow); overflow-wrap: normal; text-wrap: wrap;
  }
  .da-controls { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: clamp(12px, 1.5cqi, 16px); }
  .da-search {
    display: flex; align-items: center; gap: 10px; position: relative; padding-inline: 12px 6px;
    border-radius: var(--ms-inner); border: 1px solid var(--ms-border); color: var(--ms-ink-muted);
    background: var(--ms-canvas);
  }
  .da-search input {
    min-inline-size: 0; flex: 1; min-block-size: 44px; padding: 0; padding-inline-end: 38px; border: 0;
    color: var(--ms-ink); font: 450 16px/1.4 var(--ms-font); background: transparent;
  }
  .da-search input:placeholder-shown { padding-inline-end: 0; }
  .da-search input::placeholder { color: var(--ms-ink-muted); font-size: clamp(12px, 4cqi, 16px); }
  .da-search input::-webkit-search-cancel-button { display: none; }
  .da-search:focus-within, .da :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .da-search input:focus { outline: 0; }
  .da-search button { position: absolute; inset-inline-end: 4px; font-size: 22px; line-height: 1; min-inline-size: 36px; min-block-size: 36px; }
  .da-filters, .da-status, .da-meta, .da-related { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .da-filters button {
    transition-property: border-color, transform;
    font-size: 13px; padding-inline: 11px; min-block-size: 36px; border-radius: 2rem;
    font-weight: 550; background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-hairline); white-space: nowrap;
  }
  .da-filters button span { font-variant-numeric: tabular-nums; }
  .da-filters button:enabled:hover, .da-related button:hover { border-color: var(--ms-accent); }
  .da-filters button[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .da-filters button:disabled {
    cursor: not-allowed; background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; opacity: 1;
  }
  :scope[data-polarity="dark"] .da-filters button:disabled { color: color-mix(in srgb, var(--ms-ink-muted) 70%, var(--ms-ink)); }
  .da-status { justify-content: space-between; min-block-size: 32px; font-variant-numeric: tabular-nums; color: var(--ms-ink-muted); font-size: 13px; }
  .da-status button, .da-empty button, .da-related button { color: var(--ms-accent); min-block-size: 32px; }
  .da-empty { padding: 32px 16px; display: grid; justify-items: center; gap: 8px; border-top: 1px solid var(--ms-hairline); }
  .da-grid { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; }
  .da [role=listbox] {
    min-inline-size: 0; margin-inline: clamp(12px, 2cqi, 20px); margin-block-end: 8px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-inner); overflow: clip;
  }
  .da-list {
    --da-shade: var(--ms-surface);
    position: relative; display: block; max-block-size: clamp(168px, 25svh, 216px); overflow: auto;
    scrollbar-width: thin; overflow-anchor: none;
    background:
      linear-gradient(var(--ms-surface) 30%, transparent) top / 100% 36px local,
      linear-gradient(transparent, var(--ms-surface) 70%) bottom / 100% 36px local,
      linear-gradient(var(--da-shade), transparent) top / 100% 12px scroll,
      linear-gradient(transparent, var(--da-shade)) bottom / 100% 24px scroll;
    background-repeat: no-repeat;
  }
  :scope[data-polarity="dark"] .da-list { --da-shade: color-mix(in srgb, var(--ms-ink) 12%, transparent); }
  .da [role=listbox]:focus-visible, .da-signature:focus-visible { outline-offset: -2px; }
  .da-list [role=option] {
    display: grid; gap: 4px; grid-template-columns: minmax(0,1fr);
    cursor: pointer; padding: 12px; border-inline-start: 3px solid transparent;
  }
  .da-list [role=option] + [role=option] { border-block-start: 1px solid var(--ms-hairline); }
  .da-list [role=option]:hover { background: var(--ms-well); }
  .da-list [aria-selected=true], .da-list [aria-selected=true]:hover { background: var(--ms-accent-subtle); border-inline-start-color: var(--ms-accent); }
  .da-list code, .da-related code, .da-detail h2 code {
    display: block; white-space: normal; overflow-wrap: anywhere; font: 580 13px/1.5 var(--ms-mono);
  }
  .da-list [aria-selected=true] code { color: var(--ms-accent); }
  .da-stage { display: inline-block; font: 560 11px/1.45 var(--ms-font); padding: 2px 6px; border-radius: 5px; color: var(--ms-ink); background: var(--ms-well); }
  .da-cause .da-stage { margin-inline-end: 6px; padding-block: 1px; vertical-align: 1px; }
  .da-cause {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
    overflow-wrap: anywhere; color: var(--ms-ink-muted); font-size: 13px; line-height: 1.45;
  }
  .da-detail { min-inline-size: 0; align-self: start; padding: clamp(12px,2cqi,22px); display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; }
  .da-meta, .da-related { color: var(--ms-ink-muted); font-size: 13px; gap: 6px 10px; }
  .da-meta .da-stage { color: var(--ms-accent); background: var(--ms-accent-soft); font-size: 12px; }
  .da-meta code { font: 550 12px/1.5 var(--ms-mono); color: var(--ms-ink); }
  .da-detail h2 { margin: 0; scroll-margin-block: calc(var(--ms-header) + 64px) 200px; }
  .da-detail h2 code { font-size: clamp(17px,2.3cqi,20px); line-height: 1.3; text-wrap: balance; }
  .da-signature {
    background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: var(--ms-key);
    color: var(--ms-ink); white-space: pre-wrap; overflow-wrap: anywhere;
    margin: 0; padding: 10px 12px; font: 500 13px/1.6 var(--ms-mono);
  }
  .da-guarantee { display: grid; gap: 3px; }
  .da-guarantee strong { color: var(--ms-accent); }
  .da-guarantee span { min-inline-size: 0; }
  .da-detail > p { font-size: 14px; margin: 0; text-wrap: pretty; }
  .da-samples { display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; }
  .da-samples > div { display: grid; min-inline-size: 0; grid-template-columns: minmax(0,1fr); }
  .da-samples .ms-code-frame { margin: 0; min-inline-size: 0; }
  .da-samples .ms-code-head { background: var(--da-soft); color: var(--da-ink); gap: 2px; min-height: 40px; padding: 4px 6px 4px 10px; }
  .da-samples .ms-file { flex: 1; white-space: normal; font: 590 13px/1.3 var(--ms-font); }
  .da-samples .ms-file-type, .da-samples .ms-copy > span { display: none; }
  .da-samples .ms-code-line { block-size: auto; min-block-size: 1lh; padding-inline: 3px 8px; gap: 7px; }
  .da-samples .ms-code-line[data-highlight] {
    background: color-mix(in srgb, var(--da-ink) 9%, transparent); border-inline-start-color: var(--da-ink);
  }
  .da-samples .ms-code-scroll { font-size: 12px; padding-block: 8px; }
  .da-samples [data-example=broken] { --da-soft: var(--ms-error-soft); --da-ink: var(--ms-error); }
  .da-samples [data-example=fixed] { --da-soft: var(--ms-ok-soft); --da-ink: var(--ms-ok); }
  .da-detail > a { justify-self: start; padding-block: 4px; min-block-size: 32px; }
  .da-related { padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
  .da-related button { max-inline-size: 100%; padding-inline: 6px; }
  .da-related code { font-size: 12px; }
  @container atlas (min-width: 860px) {
    .da-controls { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    .da-search { grid-column: 1/-1; }
    .da-status { gap: 12px; }
  }
  @container atlas (min-width: 640px) {
    .da-grid { grid-template-columns: minmax(254px,34%) minmax(0,1fr); }
    .da [role=listbox] {
      position: sticky; inset-block-start: calc(var(--ms-header) + 12px);
      margin: 0 0 16px clamp(12px, 1.5cqi, 16px);
    }
    .da-list { max-block-size: min(75svh, 680px); }
    .da-detail { padding-block-start: 0; }
  }
  @container atlas (width < 860px) {
    .da-controls { gap: 6px; padding-block-end: 8px; }
    .da-list [role=option] { padding: 8px 9px; gap: 2px; }
    .da-list code { font-size: 12px; }
  }
  @container atlas (width < 440px) {
    .da-filters { gap: 6px 4px; }
    .da-filters button { padding-inline: 7px; font-size: 12px; }
    .da-meta { font-size: 12px; }
    .da-detail { gap: 9px; }
    .da-detail .ms-inline-code { font-size: 12px; }
    .da-signature { font-size: 12px; padding: 8px; }
  }
  @container atlas (width < 330px) {
    .da-search svg { display: none; }
    .da-status, .da-status button { min-block-size: 26px; font-size: 12px; }
    .da-status button { padding-block: 2px; }
    .da [role=listbox] { margin-block-end: 0; }
    .da-detail { padding-block-start: 9px; }
    .da-search input::placeholder { font-size: 13px; }
    .da-filters button { padding-inline: 5px; gap: 2px; }
  }
}
`
