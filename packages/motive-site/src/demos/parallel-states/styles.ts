/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="state-modeling/parallel-states"]) {
  .ps-gate, .ps-cutaway {
    --ps-error: light-dark(#b44b1e, #f08a5d); --ps-glaze: light-dark(#8c3512, #5a2210);
    container: ps / inline-size; max-inline-size: 820px; margin-block: 24px 32px;
  }
  .ps-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .ps-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .ps-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .ps-readout {
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 24px; max-inline-size: none;
    margin-block: 14px 0; font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .ps-readout > span > span { color: var(--ms-ink-muted); }

  /* A block on its way out rises past the top of the drawing. */
  .ps-gate .iso { overflow: visible; }
  .iso clipPath path { fill: none; }
  .ps-score { --ps-lit: var(--ms-accent); fill: transparent; stroke: transparent; stroke-width: 1.2; transition: stroke 260ms ease, fill 260ms ease; }
  .ps-bay { stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); }
  .ps-rim[data-rim="Blocked"] { --ps-lit: var(--ps-error); stroke: color-mix(in srgb, var(--ps-error) 55%, transparent); }
  /* In the dark a lit region is a deeper shade, so that its light ink still stands out. */
  .ps-score[data-on] {
    stroke: var(--ps-lit); stroke-width: 1.5;
    fill: light-dark(color-mix(in srgb, var(--ps-lit) 9%, transparent), color-mix(in srgb, color-mix(in srgb, var(--ps-lit) 32%, #000) 42%, transparent));
  }
  /* A pocket's floor and a lit region are both in shade, so a name there needs a darker ink. */
  .iso :is(.cc-vacant, .ps-head) { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso .cc-value { fill: #f1f3ff; font-weight: 600; }
  .iso .ps-on-brass { fill: #3b2e14; }

  .ps-octagon { fill: color-mix(in srgb, var(--ps-error) 16%, var(--iso-top)); stroke: var(--ps-error); stroke-width: 1.6; }
  .ps-ring { fill: var(--iso-cut-b); stroke: var(--ps-error); stroke-width: 1.8; }
  .ps-glaze-0 { stop-color: color-mix(in oklab, var(--ps-glaze) 45%, #ffb48f); }
  .ps-glaze-1 { stop-color: color-mix(in oklab, var(--ps-glaze) 78%, #f08a5d); }
  .ps-glaze-2 { stop-color: var(--ps-glaze); }
  .ps-glaze-3 { stop-color: color-mix(in oklab, var(--ps-glaze) 62%, #000); }

  [data-tone="error"] { --ps-lit: var(--ps-error); }
  .ps-lead { --ps-lit: var(--ms-accent); fill: none; stroke: color-mix(in srgb, var(--iso-cut-c) 60%, transparent); stroke-width: 1.4; transition: stroke 200ms ease; }
  .ps-lead[data-tone="error"] { --ps-lit: var(--ps-error); }
  .ps-lead:is([data-on], .ps-lit) { stroke: var(--ps-lit); stroke-width: 2; }
  .cc-glow stop { stop-color: var(--ms-accent); }
  .cc-halo { transition: opacity 320ms ease; }
  .ps-detent .iso-lamp { transition: fill 200ms ease; }
  .ps-detent[data-on][data-tone="error"] .iso-lamp { fill: light-dark(#c2410c, #f08a5d); }
  .ps-detent[data-tone="error"] .cc-halo { filter: hue-rotate(160deg); }
  .ps-detent:not([data-on]) .iso-lamp { fill: #4d3f27; }
  .ps-detent:not([data-on]) .cc-halo { opacity: 0; }

  .ps-was { fill: none; stroke: var(--ms-accent); stroke-width: 1.4; stroke-dasharray: 2 4; }
  .ps-preempted { fill: none; stroke: var(--ms-ink-muted); stroke-width: 1.6; stroke-dasharray: 3 5; }
  .ps-trim, .ps-seal { fill: none; stroke: #8ea5f4; stroke-width: 1.2; }
  .ps-exit[data-exit="Failure"] .iso-enamel {
    --iso-top: light-dark(#8c3512, #5a2210); --iso-left: light-dark(#742a0d, #48190b);
    --iso-right: light-dark(#4f1b07, #2f0f06); --iso-edge: #f08a5d;
  }
  .ps-exit[data-exit="Failure"] :is(.ps-trim, .ps-seal) { stroke: #f7a883; }

  /* Marbles first. What a state owns, and what its marble sets off, follow it. */
  .iso .cc-field { transition: opacity 180ms ease 300ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 280ms; }
  .iso .cc-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }
  .iso .iso-ball[data-live="false"] { transition: opacity 160ms ease; }
  .iso :is(.ps-lead, .ps-detent .iso-lamp)[data-on], .iso .ps-detent[data-on] :is(.iso-lamp, .cc-halo) { transition-delay: 560ms; }
  .iso:is([data-phase-at="Shipped"], [data-phase-at="Blocked"]) :is(.iso-ball[data-live="false"], .ps-score) { transition-delay: 700ms; }
  .iso:is([data-phase-at="Shipped"], [data-phase-at="Blocked"]) .ps-detent .cc-halo { animation: ps-flash 900ms ease-out 620ms backwards; }
  .iso:is([data-phase-at="Shipped"], [data-phase-at="Blocked"]) [data-region="Release"] > * { animation: ps-appear 120ms linear 780ms backwards; }

  .ps-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container ps (width < 560px) {
    .ps-wide { display: none; }
    .ps-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .ps-gate .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .ps-chips { gap: 6px; }
    .ps-chips .ms-chip { padding-inline: 11px; }
    .ps-readout { flex-direction: column; white-space: normal; }
  }
  /* Reset takes a row of its own here, and the longest join a third line. Keep room for both, so the page stays put. */
  @container ps (width < 386px) {
    .ps-readout { min-block-size: calc(3lh + 2px); justify-content: flex-start; }
    .ps-chips:not(:has([data-command="Reset"])) + .ps-readout { min-block-size: calc(3lh + 52px); }
  }
  @container ps (width < 340px) {
    .ps-chips { display: grid; grid-template-columns: repeat(2, 1fr); }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .iso, .iso * { animation: none !important; transition: none !important; }
  }
  @media (forced-colors: active) {
    .iso :is(.cc-value, .cc-vacant, .ps-head, .ps-on-brass, .iso-ink, .iso-flat, .iso-on-enamel) { fill: CanvasText; }
    .iso .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso .ps-octagon, .iso .ps-ring { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso .iso-stamp, .iso .ps-exit[data-exit] :is(.ps-trim, .ps-seal) { stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot) { fill: CanvasText; }
    .iso .ps-score { fill: none; stroke: color-mix(in srgb, CanvasText 45%, Canvas); }
    .iso .ps-score[data-on] { fill: none; stroke: Highlight; stroke-width: 3; }
    .iso .ps-lead { stroke: GrayText; }
    .iso .ps-lead:is([data-on], .ps-lit), .iso .ps-was { stroke: Highlight; stroke-width: 3; }
    .iso .ps-detent[data-on] .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .iso .ps-detent:not([data-on]) .iso-lamp { fill: Canvas; stroke: GrayText; }
    .iso :is(.iso-ghost, .ps-preempted) { fill: none; stroke: GrayText; opacity: 1; }
    .iso .iso-glass { fill: none; stroke: CanvasText; stroke-dasharray: 6 4; }
    .cc-halo { display: none; }
    .ps-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
@keyframes ps-flash { 0% { opacity: 0; scale: 1; } 30% { opacity: 1; } 100% { opacity: 1; } }
@keyframes ps-appear { from { opacity: 0; } }
`
