export const styles = `
@scope ([data-lesson="resource-boundaries/delegating-resource-authority-with-attenuation"]) {
  .ms-lesson-article { --ms-measure: 47rem; max-inline-size: 62rem; }
  .ms-prose > section > :is(p,ol,ul) { max-inline-size: 64ch; line-height: 1.6; text-wrap: pretty; }
  .ms-prose :is(h2,h3,h4) { text-wrap: balance; line-height: 1.25; }
  .ms-prose :is(.ms-inline-code, summary, th, td) { overflow-wrap:anywhere; }
  .ms-prose .ms-inline-code { padding-inline:.13em; box-decoration-break:slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold) { max-inline-size:none; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; font-variant-numeric: lining-nums tabular-nums; }
  .ms-prose .ms-table-scroll table :is(td,th):nth-child(n) { min-width:0; }
  .ms-table-scroll th:first-child { width: 40%; }
  .ms-table-scroll .ms-inline-code { background: transparent; padding:0; }
  .ms-source-fold summary span { color:var(--ms-ink); }
  .da-lab {
    container: authority / inline-size; border:1px solid var(--ms-border);
    border-radius:var(--ms-radius); margin-block:20px 32px; box-shadow:var(--ms-shadow);
    background:var(--ms-surface); color:var(--ms-ink); overflow-wrap:anywhere;
    font-size:14px; line-height:1.45; font-variant-numeric: lining-nums tabular-nums;
    scroll-margin-block:calc(var(--ms-header) + 12px);
  }
  .da-lab * { min-inline-size:0; }
  .da-lab > * { --pad:clamp(12px,3cqi,22px); padding-inline:var(--pad); }
  .da-lab h4 { font-size:clamp(18px,3cqi,21px); margin:0; padding-block-start:var(--pad); }
  .da-lab :is(code,input,button), .da-lab[data-explorable="admission"] .da-outcome span {
    font:500 13px/1.5 var(--ms-mono); font-variant-ligatures:none; font-variant-numeric:lining-nums tabular-nums; white-space:pre-wrap;
  }
  .da-lab :is(dl,dd) { margin:0; }
  .da-controls, .da-controls label, .da-choice, .da-outcome, .da-scope { display:grid; gap:6px; }
  .da-scope { margin-block-start:12px; }
  .da-lab > .da-choice { padding-block:16px; }
  .da-controls { margin:0; border:0; padding-block:16px var(--pad); gap:12px; }
  .da-controls:disabled, .da-controls :disabled { color:var(--ms-ink-muted); cursor:default; }
  .da-controls :disabled { background:transparent; border-color:var(--ms-border); }
  .da-skipped { font-weight:600; }
  .da-options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
  .da-lab[data-explorable="admission"] .da-options { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .da-choice > div { display:flex; flex-wrap:wrap; gap:6px; }
  .da-presets > strong { display:none; }
  .da-lab :is(button,input) {
    padding:8px; min-block-size:40px; color:var(--ms-ink); background:var(--ms-surface-raised);
    border:1px solid currentColor; border-radius:var(--ms-inner); scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .da-lab input { font-size:16px; inline-size:100%; }
  .da-lab button { flex:1 1 auto; min-inline-size:32px; cursor:pointer; }
  .da-presets button {
    flex:0 1 auto; min-block-size:30px; padding:4px 9px; border-radius:99px;
    font-size:12px; background:transparent; border-color:var(--ms-ink-muted);
  }
  .da-lab button[aria-pressed="true"]:enabled {
    background:var(--ms-accent-subtle); box-shadow:inset 0 0 0 1px currentColor;
    border-color:currentColor;
  }
  .da-lab button:enabled:hover { border-style:dashed; }
  .da-lab :is(input,button):focus-visible { outline:2px solid currentColor; outline-offset:2px; }
  .da-chain, .da-facts { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:24px; }
  .da-chain, .da-checks, .da-facts { padding-block:14px; border-block-start:1px solid var(--ms-border); }
  .da-chain, .da-facts { background:var(--ms-well); }
  .da-chain > div { position:relative; display:grid; align-content:start; gap:5px; }
  .da-chain > div + div::before { content:"→"; position:absolute; inset-inline-start:-21px; font-weight:650; }
  .da-facts > div { display:grid; align-content:space-between; gap:4px; }
  .da-lab dd { font-weight:650; }
  .da-checks dl { margin-block-start:6px; }
  .da-checks dl > div { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:10px; padding-block:4px; align-items:baseline; }
  .da-outcome { padding-block:16px; border-block-start:2px solid currentColor; }
  .da-outcome strong { font-size:16px; }
  .da-lab [data-pass="true"] { color:var(--ms-ok); }
  .da-lab [data-pass="false"] { color:var(--ms-error); }
  .da-outcome span { color:var(--ms-ink); }
  @container authority (width < 38rem) {
    .da-lab .da-options, .da-lab[data-explorable] .da-options, .da-chain, .da-facts { grid-template-columns:minmax(0,1fr); }
    .da-presets > div { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .da-presets button { padding-inline:3px; }
    .da-lab[data-explorable="admission"] .da-presets > div { grid-template-columns:minmax(0,1fr); }
    .da-lab[data-explorable="admission"] .da-outcome span { font-size:12px; }
    .da-chain { gap:14px; }
    .da-chain > div { padding-inline-start:20px; gap:2px; }
    .da-chain > div + div::before { content:"↓"; inset-inline-start:0; }
    .da-facts { gap:6px; }
    .da-facts > div { grid-template-columns:minmax(0,1fr) auto; }
  }
  @media (forced-colors: active) {
    .da-controls :disabled { border-style:dotted; }
    .da-lab button[aria-pressed="true"]:enabled {
      outline:2px solid Highlight; outline-offset:-4px;
      text-decoration:underline 2px; text-underline-offset:3px;
    }
    .da-lab :is(button,input):focus-visible { outline:3px solid CanvasText; outline-offset:2px; }
  }
}
`
