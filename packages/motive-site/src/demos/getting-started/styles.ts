/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="start/getting-started"]) {
  .gs-call, .gs-hierarchy { container: gs / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .gs-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .gs-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .gs-chips .ms-chip:not([data-accepted]) {
    background: transparent; box-shadow: none; backdrop-filter: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .gs-chips .ms-chip[aria-disabled="true"] { scale: none; }
  .gs-chips .ms-chip[data-refused="once"] { animation: gs-refuse-once 380ms ease; }
  .gs-chips .ms-chip[data-refused="again"] { animation: gs-refuse-again 380ms ease; }
  .gs-readout {
    display: flex; justify-content: space-between; gap: 16px; max-inline-size: none; block-size: 20px;
    margin-block: 14px 0; font: 450 13px/20px var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .gs-readout > span + span { color: var(--ms-ink-muted); }

  .gs-edge { fill: transparent; stroke: transparent; stroke-width: 1.6; transition: stroke 320ms ease, fill 320ms ease; }
  .gs-edge[data-on] { stroke: var(--ms-accent); fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  .gs-edge[data-state="Call"][data-on] { fill: transparent; }
  .iso .gs-on-brass { fill: #2c220e; font-weight: 640; }
  .gs-dot { fill: var(--ms-accent); }
  .gs-final { fill: none; stroke: light-dark(#81786a, #a3a8b1); stroke-width: 1.5; }
  .gs-trace { fill: none; stroke: var(--ms-accent); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 1; opacity: 0; }
  .gs-trace[data-fired] { animation: gs-trace 900ms ease-out; }
  .iso .iso-ball { transition: none; }

  .gs-hierarchy > div { display: grid; grid-template-columns: 1fr 1fr; }
  .gs-hierarchy .iso { inline-size: 100%; padding-inline-end: 14px; }
  .gs-hierarchy .iso + .iso { border-inline-start: 1px solid var(--ms-hairline); padding-inline: 14px 0; }
  .gs-missing { fill: none; stroke: var(--ms-warn); stroke-width: 1.8; stroke-dasharray: 5 4; }
  .iso .gs-missing-name { fill: var(--ms-warn); }

  @container gs (width < 560px) {
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .gs-call .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .gs-chips { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .gs-chips .ms-chip { padding-inline: 8px; }
    .gs-hierarchy > div { grid-template-columns: minmax(0, 400px); justify-content: center; row-gap: 18px; }
    .gs-hierarchy .iso, .gs-hierarchy .iso + .iso { padding: 0; border: 0; }
    .gs-hierarchy .iso + .iso { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 18px; }
  }

  @media (forced-colors: active) {
    .iso .gs-on-brass, .iso-flat { fill: CanvasText; }
    .gs-dot { fill: CanvasText; }
    .gs-edge[data-on], .gs-trace { fill: none; stroke: Highlight; }
    .gs-edge[data-on] { stroke-width: 3; }
    .gs-edge[data-on]:not([data-state="Call"]) { fill: color-mix(in srgb, Highlight 30%, Canvas); }
    .gs-final { stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .gs-missing { stroke: CanvasText; }
    .iso .gs-missing-name { fill: CanvasText; }
    .gs-chips .ms-chip:not([data-accepted]) { color: GrayText; border-color: GrayText; }
  }
}
@keyframes gs-refuse-once { 20%, 60% { translate: -3px; border-color: var(--ms-error); } 40%, 80% { translate: 3px; border-color: var(--ms-error); } }
@keyframes gs-refuse-again { 20%, 60% { translate: -3px; border-color: var(--ms-error); } 40%, 80% { translate: 3px; border-color: var(--ms-error); } }
@keyframes gs-trace { from { opacity: 1; stroke-dashoffset: 1; } 60% { opacity: 1; stroke-dashoffset: 0; } to { opacity: 0; stroke-dashoffset: 0; } }
`
