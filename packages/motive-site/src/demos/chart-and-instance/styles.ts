/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="state-modeling/chart-and-instance"]) {
  .ci-instances, .ci-cutaway { container: ci / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .ci-chips { display: flex; flex-wrap: wrap; gap: 8px 6px; margin-block-start: 6px; }
  .ci-chips .ms-chip { padding-inline: 10.5px; justify-content: center; }
  .ci-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .ci-readout {
    display: flex; justify-content: space-between; gap: 2px 20px; max-inline-size: none;
    margin-block: 14px 0; font: 450 12.5px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  /* Each gate keeps its own half, on two lines, so nothing it says ever moves the rest. */
  .ci-readout > span { flex: 1 1 0; }
  .ci-readout > span > span { display: block; }
  .ci-readout b { font-weight: inherit; color: var(--ms-ink-muted); }

  /* A block on its way out rises past the top of the drawing. */
  .ci-instances .iso { overflow: visible; }
  /* What a clip lets through is not painted, whatever its shape would be filled with. */
  .iso clipPath path { fill: none; }
  .ci-plan { fill: none; stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.2; }
  .ci-score { fill: transparent; stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); stroke-width: 1.2; transition: stroke 260ms ease, fill 260ms ease; }
  .ci-score[data-on] { stroke: var(--ms-accent); stroke-width: 1.5; fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  .ci-detent { fill: none; stroke: var(--ms-error); stroke-width: 2; stroke-dasharray: 5 4; opacity: 0; }
  .ci-detent[data-refused="once"] { animation: ci-refuse-once 620ms ease-out; }
  .ci-detent[data-refused="again"] { animation: ci-refuse-again 620ms ease-out; }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  /* The glass and the lit zones tint what is under them, so the names on a deck are cut deeper. */
  .iso .iso-flat { fill: light-dark(#4b4539, #eceff4); opacity: 1; }
  .iso .iso-on-steel { fill: light-dark(#1b1f27, #fff); opacity: 1; }
  .iso .ci-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso .ci-value { font-weight: 600; }
  .iso .ci-top-enamel { fill: #fff; opacity: 1; }
  .iso .ci-top-steel { fill: #1b1f27; opacity: 1; }
  .iso .ci-on-brass { fill: #2c220e; font-weight: 640; }
  /* The marble gets there first, and then the field drops into its socket. */
  .iso .ci-field { transition: opacity 180ms ease 260ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 240ms; }
  .iso .ci-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }

  .ci-glow stop { stop-color: var(--ms-accent); }
  .ci-lead { stroke: light-dark(#7a6237, #cfb078); }
  .ci-pin { fill: light-dark(#7a6237, #cfb078); }
  .ci-lit { fill: #f1f3ff; }
  .ci-cross { fill: none; stroke: light-dark(#a5301c, #7d1d0d); stroke-width: 2; }

  .ci-stacked { display: none; max-inline-size: 420px; margin-inline: auto; }
  @container ci (width < 560px) {
    .ci-wide { display: none; }
    .ci-stacked { display: block; }
    .ci-chips { gap: 6px; }
    .ci-chips .ms-chip { padding-inline: 11px; }
    .ci-readout { flex-direction: column; }
    .ci-readout > span { flex: none; }
  }
  @container ci (width < 340px) {
    .ci-chips { display: grid; grid-template-columns: repeat(2, 1fr); }
    .ci-chips .ms-chip { padding-inline: 4px; font-size: 12.5px; }
    .ci-chips .ms-chip:last-child { grid-column: 1 / -1; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .ci-instances .iso :is(.iso-ball, .ci-detent) { animation: none; }
    .ci-instances .iso .ci-field, .ci-score { transition: none; }
  }

  @media (forced-colors: active) {
    .iso :is(.ci-value, .ci-top-enamel, .ci-top-steel, .ci-vacant, .ci-on-brass, .iso-ink, .iso-flat, .iso-on-enamel, .iso-on-steel) { fill: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso :is(.iso-rod, .iso-stamp, .iso-wire, .ci-plan, .ci-cross) { stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot, .ci-pin) { fill: CanvasText; }
    .ci-lit { fill: Highlight; stroke: CanvasText; }
    .iso-glass { fill: none; stroke: CanvasText; stroke-dasharray: 6 4; }
    .ci-score { fill: none; stroke: GrayText; }
    .ci-score[data-on] { fill: none; stroke: Highlight; stroke-width: 3px; }
    .ci-detent { stroke: Highlight; }
    .ci-halo { display: none; }
    .ci-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
@keyframes ci-refuse-once { 15%, 55% { opacity: 1; } 35% { opacity: .35; } }
@keyframes ci-refuse-again { 15%, 55% { opacity: 1; } 35% { opacity: .35; } }
`
