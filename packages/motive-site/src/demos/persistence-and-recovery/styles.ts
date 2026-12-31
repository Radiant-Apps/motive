/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="run-and-observe/persistence-and-recovery"]) {
  .pr-crash, .pr-runtimes { container: pr / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .pr-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .pr-chips .ms-chip { padding-inline: 16px; justify-content: center; min-block-size: 36px; }
  .pr-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .pr-readout {
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 24px; max-inline-size: none;
    margin-block: 14px 0; font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink);
    font-variant-ligatures: none; white-space: nowrap;
  }
  .pr-readout > span > :not(.pr-fact) { color: var(--ms-ink-muted); }

  /* A part on its way out rises past the top of the drawing. */
  .pr-crash .iso { overflow: visible; }
  .pr-score { fill: transparent; stroke: color-mix(in srgb, var(--iso-cut-c) 45%, transparent); stroke-width: 1.2; transition: stroke 260ms ease, fill 260ms ease; }
  .pr-score[data-on] { stroke: var(--ms-accent); stroke-width: 1.5; fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); }
  .iso .pr-value { fill: #f1f3ff; font-weight: 600; }
  .iso .pr-on-brass { fill: #3b2e14; }
  /* The glass takes some light from the brass behind it. */
  .iso .pr-behind-glass { fill: #241a05; }
  .iso .pr-etched { fill: #1f2329; }
  .iso .pr-printed { fill: #2b3a8f; }
  .iso .pr-tab { fill: light-dark(#40392d, #ccd1d9); }

  /* The marble gets there first, and then everything that the step committed drops in together. */
  .iso .pr-part { transition: opacity 180ms ease 320ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 300ms; }
  .iso .pr-part[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .pr-stamp[data-in="false"] { transform: none; }
  .iso .iso-ball { transition: none; }

  .pr-glow stop { stop-color: var(--ms-accent); }
  .pr-halo { transition: opacity 320ms ease; }
  .pr-dial { fill: light-dark(#eceded, #24272d); stroke: light-dark(#6f747d, #0f1114); stroke-width: 1.1; }
  .pr-tick, .pr-hand { fill: none; stroke: light-dark(#4a4f58, #b9bdc4); stroke-width: 1.1; }
  .pr-hand { stroke-width: 1.5; }
  .pr-hour { stroke-width: 3; }
  .pr-hand, .pr-due { transition: opacity 220ms ease 320ms; }
  .pr-deadline:not([data-on]) :is(.pr-halo, .pr-hand, .pr-due) { opacity: 0; transition-delay: 0ms; }
  .pr-deadline:not([data-on]) .iso-lamp { fill: light-dark(#70757f, #17191d); }

  /* An empty stand keeps the outline of the runner that may stand there. */
  .pr-seat { fill: color-mix(in srgb, var(--iso-cut-c) 14%, transparent); stroke: none; }
  .iso .pr-standby { fill: light-dark(#5b5446, #ccd1d9); }
  .pr-vacancy { transition: opacity 260ms ease; }
  .pr-vacancy:not([data-on]) { opacity: 0; }

  .pr-feed, .pr-call, .pr-stale { transition: opacity 260ms ease 520ms; }
  :is(.pr-feed, .pr-call, .pr-stale):not([data-on]) { opacity: 0; transition-delay: 0ms; }
  .pr-casing { fill: none; stroke: var(--iso-top); stroke-width: 7; }
  .pr-late { fill: none; stroke: var(--ms-ink-muted); stroke-width: 1.8; stroke-dasharray: 4 5; }
  .pr-stop { fill: color-mix(in srgb, var(--ms-error) 34%, transparent); stroke: var(--ms-error); stroke-width: 2; }
  .iso .pr-blocked { fill: color-mix(in oklab, var(--ms-error) 70%, light-dark(#000, #fff)); }
  .pr-epoch { transition: opacity 260ms ease 200ms; }
  .pr-epoch:not([data-on]) { opacity: 0; }

  .pr-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container pr (width < 560px) {
    .pr-wide { display: none; }
    .pr-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .pr-crash .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .pr-chips { gap: 6px; }
    .pr-chips .ms-chip { padding-inline: 11px; }
    .pr-readout { flex-direction: column; }
  }
  @container pr (width < 340px) {
    .pr-chips { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .pr-chips .ms-chip { white-space: normal; text-align: center; }
    /* The longest answer takes two lines here. Its room is always kept, so no answer moves the page. */
    .pr-readout > span:last-child { display: flex; flex-wrap: wrap; column-gap: 1ch; }
    .pr-readout { white-space: normal; justify-content: start; min-block-size: calc(3lh + 2px); }
  }

  /* More to aim at, in the space the lines and the cells already leave. */
  .ms-lesson-prose :is(p, li) a { padding-block: 3px; }
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .iso .iso-ball { animation: none; }
    .iso :is(.pr-part, .pr-stamp), .iso .pr-part[data-in="false"],
    .pr-score, .pr-halo, .pr-hand, .pr-due, .pr-vacancy, .pr-feed, .pr-call, .pr-stale, .pr-epoch { transition: none; }
  }

  @media (forced-colors: active) {
    .iso :is(.pr-value, .pr-on-brass, .pr-behind-glass, .pr-etched, .pr-printed, .pr-standby, .pr-tab, .pr-blocked),
    .iso-ink, .iso .iso-flat, .iso-on-enamel, .iso-on-steel { fill: CanvasText; }
    .pr-dial, .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .pr-tick, .pr-hand, .iso-rod, .iso-stamp, .iso-ghost, .pr-late { stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot, .iso-dot) { fill: CanvasText; }
    .pr-score { fill: none; stroke: color-mix(in srgb, CanvasText 45%, Canvas); }
    .pr-score[data-on] { fill: none; stroke: Highlight; stroke-width: 3; }
    .iso-wire { stroke: CanvasText; }
    .iso[data-epoch="2"] .pr-feed .iso-wire { stroke: Highlight; stroke-width: 3; }
    .iso .pr-stop { fill: Canvas; stroke: Highlight; stroke-width: 3; }
    .pr-casing { stroke: Canvas; }
    .pr-seat { fill: none; }
    .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .pr-deadline:not([data-on]) .iso-lamp { fill: Canvas; stroke: GrayText; }
    .iso .iso-glass { fill: none; stroke: CanvasText; stroke-dasharray: 6 4; }
    .pr-halo { display: none; }
    .pr-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
`
