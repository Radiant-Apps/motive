/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="side-effects/activities-and-invoke"]) {
  .sc-plate, .sc-cutaway { container: sc / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .sc-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .sc-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .sc-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .sc-readout {
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 24px; max-inline-size: none;
    margin-block: 14px 0; font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .sc-readout > span > span { color: var(--ms-ink-muted); }

  /* A block on its way out rises past the top of the drawing. */
  .sc-plate .iso { overflow: visible; }
  .sc-score { fill: transparent; stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); stroke-width: 1.2; transition: stroke 260ms ease, fill 260ms ease; }
  .sc-score[data-on] { stroke: var(--ms-accent); stroke-width: 1.5; fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  .iso .sc-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso clipPath path { fill: none; }
  .iso .sc-value { fill: #f1f3ff; font-weight: 600; }
  /* The marble gets there first, and then the field drops into its socket. */
  .iso .sc-field { transition: opacity 180ms ease 260ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 240ms; }
  .iso .sc-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }

  .sc-glow stop { stop-color: var(--ms-accent); }
  .sc-halo { transition: opacity 320ms ease; }
  .sc-pod:not([data-armed]) .sc-halo { opacity: 0; }
  .sc-pod:not([data-armed]) .iso-lamp { fill: light-dark(#70757f, #17191d); }
  .iso .sc-on-brass { fill: #3b2e14; }

  /* A brass conduit let into the tile, and the shutter where it meets the well. */
  .sc-conduit-bed, .sc-conduit, .sc-pulse { fill: none; stroke-linejoin: round; stroke-linecap: round; }
  .sc-conduit-bed { stroke: #5f4d30; stroke-width: 5; }
  .sc-conduit { stroke: #c9ad75; stroke-width: 2.6; }
  .sc-pulse { stroke: var(--ms-accent); stroke-width: 3.4; stroke-dasharray: 26 200; stroke-dashoffset: 27; opacity: 0; }
  .sc-pod[data-tick="0"] .sc-pulse { animation: sc-tick-0 320ms ease-in-out; }
  .sc-pod[data-tick="1"] .sc-pulse { animation: sc-tick-1 320ms ease-in-out; }
  .sc-port { fill: var(--iso-cut-d); stroke: #b59a66; stroke-width: 2.2; }
  .sc-shutter { fill: none; stroke: light-dark(#8b6f35, #c9a85c); stroke-width: 2; opacity: 0; transition: opacity 260ms ease; }
  .sc-pod[data-retired] .sc-shutter { opacity: 1; }
  .sc-pod[data-retired] ellipse.sc-shutter { fill: #d9bf87; }
  .sc-refusal { fill: none; stroke: light-dark(#b42318, #f97066); stroke-width: 2.6; opacity: 0; transform-box: fill-box; transform-origin: center; }
  .sc-pod[data-stale="0"] .sc-refusal { animation: sc-stale-0 420ms ease-out; }
  .sc-pod[data-stale="1"] .sc-refusal { animation: sc-stale-1 420ms ease-out; }

  /* Defect is the one outcome that needs no rule, so its cap is a darker steel in a broken ring. */
  .sc-cap[data-outcome="Defect"] .iso-steel {
    --iso-top: light-dark(#4e545e, #4a5059); --iso-left: light-dark(#434851, #3a3f47); --iso-right: light-dark(#30343b, #23262c);
    --iso-edge: light-dark(#a4a9b2, #8b9099);
  }
  .iso .sc-on-gunmetal { fill: light-dark(#f4f6fa, #eef1f6); }
  .sc-optional-ring { fill: none; stroke: light-dark(#6c727d, #8d94a0); stroke-width: 1.4; stroke-dasharray: 3 4; }

  .sc-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container sc (width < 560px) {
    .sc-wide { display: none; }
    .sc-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .sc-plate .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .sc-chips { gap: 6px; }
    .sc-chips .ms-chip { padding-inline: 11px; }
    .sc-readout { flex-direction: column; white-space: normal; }
  }
  @container sc (width < 340px) {
    .sc-chips { display: grid; grid-template-columns: repeat(3, 1fr); }
    /* A refusal takes a third line here, so its room is kept. */
    .sc-readout { justify-content: flex-start; min-block-size: calc(3lh + 2px); }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .iso :is(.iso-ball, .sc-field, .sc-halo, .sc-score, .sc-pulse, .sc-shutter, .sc-refusal) {
      animation: none !important; transition: none !important;
    }
  }

  @media (forced-colors: active) {
    .iso :is(.iso-engraving, .iso-flat, .iso-ink, .iso-on-enamel, .iso-on-steel, .sc-value, .sc-on-brass, .sc-on-gunmetal, .sc-vacant) { fill: CanvasText; }
    .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso :is(.iso-hole, .iso-stamp-dot) { fill: CanvasText; }
    .iso-stamp, .iso-wire, .iso-seam, .sc-conduit, .sc-shutter, .sc-optional-ring { stroke: CanvasText; }
    .sc-conduit-bed { stroke: Canvas; }
    .sc-port, .sc-pod[data-retired] ellipse.sc-shutter { fill: Canvas; stroke: CanvasText; }
    .sc-score { fill: none; stroke: color-mix(in srgb, CanvasText 45%, Canvas); }
    .sc-score[data-on] { fill: none; stroke: Highlight; stroke-width: 3; }
    .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .sc-pod:not([data-armed]) .iso-lamp { fill: Canvas; stroke: GrayText; }
    .sc-pulse, .sc-refusal { stroke: Highlight; }
    .iso-glass { fill: none; stroke: CanvasText; stroke-dasharray: 6 4; }
    .sc-halo { display: none; }
    .sc-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
@keyframes sc-tick-0 { 0% { stroke-dashoffset: 27; opacity: 1; } 100% { stroke-dashoffset: -100; opacity: 1; } }
@keyframes sc-tick-1 { 0% { stroke-dashoffset: 27; opacity: 1; } 100% { stroke-dashoffset: -100; opacity: 1; } }
@keyframes sc-stale-0 { 0% { opacity: 1; scale: .7; } 35% { opacity: 1; scale: 1.15; } 100% { opacity: 0; scale: 1.35; } }
@keyframes sc-stale-1 { 0% { opacity: 1; scale: .7; } 35% { opacity: 1; scale: 1.15; } 100% { opacity: 0; scale: 1.35; } }
`
