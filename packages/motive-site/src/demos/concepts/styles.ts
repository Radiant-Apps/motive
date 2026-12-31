/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="understand/concepts"]) {
  .cc-ticket, .cc-cutaway { container: cc / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .cc-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .cc-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .cc-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .cc-readout {
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 24px; max-inline-size: none;
    margin-block: 14px 0; font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .cc-readout > span > span { color: var(--ms-ink-muted); }

  /* A block on its way out rises past the top of the drawing. */
  .cc-ticket .iso { overflow: visible; }
  .cc-score { fill: transparent; stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); stroke-width: 1.2; transition: stroke 260ms ease, fill 260ms ease; }
  .cc-score[data-on] { stroke: var(--ms-accent); stroke-width: 1.5; fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  .iso .cc-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso .cc-value { fill: #f1f3ff; font-weight: 600; }
  /* The marble gets there first, and then the field drops into its socket. */
  .iso .cc-field { transition: opacity 180ms ease 260ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 240ms; }
  .iso .cc-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }

  .cc-glow stop { stop-color: var(--ms-accent); }
  .cc-halo { transition: opacity 320ms ease; }
  :is(.cc-bookmark:not([data-saved]), .cc-timer:not([data-armed])) .cc-halo { opacity: 0; }
  .iso .cc-on-brass { fill: #3b2e14; }
  .cc-detent { fill: none; stroke: #6d5a37; stroke-width: 1.2; transition: stroke 320ms ease; }
  .cc-bookmark[data-saved] .cc-detent { stroke: #2f4cc6; stroke-width: 2.2; }
  .cc-recall { fill: none; stroke: var(--ms-accent); stroke-width: 2; stroke-dasharray: 2 5; opacity: 0; transition: opacity 320ms ease; }
  .cc-bookmark[data-waiting] .cc-recall { opacity: 1; }

  .cc-dial { fill: light-dark(#eceded, #24272d); stroke: light-dark(#6f747d, #0f1114); stroke-width: 1.1; }
  .cc-tick, .cc-hand { fill: none; stroke: light-dark(#4a4f58, #b9bdc4); stroke-width: 1.1; }
  .cc-hand { stroke-width: 1.7; }
  .cc-timer:not([data-armed]) .iso-lamp { fill: light-dark(#70757f, #17191d); }

  .cc-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container cc (width < 560px) {
    .cc-wide { display: none; }
    .cc-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .cc-ticket .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .cc-chips { gap: 6px; }
    .cc-chips .ms-chip { padding-inline: 11px; }
    .cc-readout { flex-direction: column; }
  }
  @container cc (width < 340px) {
    .cc-chips { display: grid; grid-template-columns: repeat(3, 1fr); }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (forced-colors: active) {
    .iso .cc-value, .iso .cc-on-brass, .iso-ink, .iso .iso-flat, .iso-on-enamel, .iso-on-steel { fill: CanvasText; }
    .cc-dial, .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .cc-tick, .cc-hand, .iso-rod, .iso-stamp, .cc-detent { stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot) { fill: CanvasText; }
    .cc-score { fill: none; stroke: color-mix(in srgb, CanvasText 45%, Canvas); }
    .cc-score[data-on], .cc-recall, .cc-bookmark[data-saved] .cc-detent { stroke: Highlight; }
    .iso-wire, .iso-glass { stroke: CanvasText; }
    .cc-score[data-on], .cc-bookmark[data-saved] .cc-detent { fill: none; stroke-width: 3; }
    .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .cc-timer:not([data-armed]) .iso-lamp { fill: Canvas; stroke: GrayText; }
    .iso-glass { fill: none; stroke-dasharray: 6 4; }
    .cc-halo { display: none; }
    .cc-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
`
