/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="state-modeling/compound-states"]) {
  .cs-session, .cs-cutaway { container: cs / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .cs-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .cs-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .cs-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .cs-readout {
    display: flex; justify-content: space-between; gap: 2px 24px; max-inline-size: none;
    margin-block: 14px 0; font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .cs-readout > span > span { color: var(--ms-ink-muted); }

  /* A block on its way out rises past the top of the drawing. */
  .cs-session .iso { overflow: visible; }
  .cs-score {
    fill: transparent; stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); stroke-width: 1.2;
    transition: stroke 260ms ease, fill 260ms ease;
  }
  /* A state lights as the marble comes to it. */
  .cs-score[data-on] { transition-delay: calc(var(--cs-land, 0ms) * .6); stroke: var(--ms-accent); stroke-width: 1.7; fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  /* The compound round an active leaf is active too, and says so more quietly. */
  .cs-outer[data-on] {
    stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.3;
    fill: color-mix(in srgb, var(--ms-accent) 5%, transparent);
  }
  /* In the cutaway, Channel's own walls draw its edge. */
  .cs-cutaway .cs-outer { stroke: none; }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  .iso .cs-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso .cs-value { fill: #f1f3ff; font-weight: 600; }
  /* What a state owns leaves before the marble does, and the next state's drops in once it is there. */
  .iso .cs-field {
    transition: opacity 180ms ease var(--cs-land, 0ms), transform 460ms cubic-bezier(.3, 1.35, .5, 1) var(--cs-land, 0ms);
  }
  .iso .cs-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 200ms ease 40ms, transform 260ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }

  .cs-glow stop { stop-color: var(--ms-accent); }
  .cs-halo { transition: opacity 320ms ease var(--cs-land, 0ms); }
  .cs-timer .iso-lamp { transition: fill 260ms ease var(--cs-land, 0ms); }
  .cs-timer:not([data-armed]) :is(.cs-halo, .iso-lamp) { transition-delay: 40ms; }
  .cs-timer:not([data-armed]) .cs-halo { opacity: 0; }
  .cs-timer:not([data-armed]) .iso-lamp { fill: light-dark(#70757f, #17191d); }
  .cs-dial { fill: light-dark(#eceded, #24272d); stroke: light-dark(#6f747d, #0f1114); stroke-width: 1.1; }
  .cs-tick, .cs-hand { fill: none; stroke: light-dark(#4a4f58, #b9bdc4); stroke-width: 1.1; }
  .cs-hand { stroke-width: 1.7; }

  .cs-line { fill: none; stroke: var(--ms-accent); stroke-width: 2.2; }
  .cs-dotted { stroke-dasharray: .1 5.4; stroke-width: 3; }
  .iso .cs-on-brass { fill: #2c220e; font-weight: 640; }
  .cs-on-brass-line { stroke: #1f379c; }
  .cs-stop { fill: none; stroke: #6d5a37; stroke-width: 1.2; }
  .cs-hairline { fill: none; stroke: light-dark(#a1885a, #8d744a); stroke-width: 1.2; }

  .cs-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container cs (width < 560px) {
    .cs-wide { display: none; }
    .cs-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .cs-session .iso { inline-size: calc(100% + 20px); margin-inline: -10px; overflow: visible; }
    .cs-chips { gap: 6px; }
    .cs-chips .ms-chip { padding-inline: 11px; }
  }
  /* Room for the longest read, so neither half moves when the other changes. */
  @container cs (width >= 740px) {
    .cs-readout > span + span { min-inline-size: 49ch; }
  }
  @container cs (width < 740px) {
    .cs-readout { flex-direction: column; }
  }
  @container cs (width < 390px) {
    .cs-readout { white-space: normal; font-size: 12px; }
  }
  @container cs (width < 356px) {
    /* Some takes two lines here and None takes one. Keep both, so nothing below them moves. */
    .cs-readout > span + span { min-block-size: 3.1em; }
  }
  @container cs (width < 360px) {
    .cs-chips { display: grid; grid-template-columns: repeat(3, 1fr); }
    .cs-chips .ms-chip { min-block-size: 44px; padding-inline: 4px; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .iso .iso-ball { animation: none; }
    .iso :is(.cs-field, .iso-lamp), .cs-halo, .cs-score { transition: none; }
  }

  @media (forced-colors: active) {
    .iso :is(.cs-value, .cs-on-brass, .iso-flat, .iso-on-enamel, .iso-on-steel), .iso-engraving, .iso-ink { fill: CanvasText; }
    .cs-dial, .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .cs-tick, .cs-hand, .cs-hairline { stroke: CanvasText; }
    .cs-score { fill: none; stroke: color-mix(in srgb, CanvasText 45%, Canvas); }
    .cs-score[data-on], .cs-line, .cs-stop { fill: none; stroke: Highlight; stroke-width: 3; }
    .cs-outer[data-on] { stroke: Highlight; stroke-width: 2.5; }
    .cs-cutaway .cs-outer { stroke: none; }
    .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .cs-timer:not([data-armed]) .iso-lamp { fill: Canvas; stroke: GrayText; }
    .cs-halo { display: none; }
    .cs-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
`
