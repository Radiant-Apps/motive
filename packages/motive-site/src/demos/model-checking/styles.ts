/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="run-and-observe/model-checking"]) {
  .mc-plate { container: mc / inline-size; max-inline-size: 820px; margin: 24px 0 32px; }
  .mc-plate .iso { display: block; inline-size: 100%; block-size: auto; overflow: visible; }
  .mc-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .mc-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .mc-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  /* As wide as the longer of its two names, so that Reset stays where it is. */
  .mc-chips .ms-chip[data-command="Toggle"] { display: inline-grid; align-content: center; gap: 0; }
  .mc-chips .ms-chip[data-command="Toggle"]::after {
    content: "Remove Frozen exit"; block-size: 0; overflow: hidden; visibility: hidden;
  }
  .mc-plate figcaption { margin-block-start: 14px; max-inline-size: 68ch; line-height: 1.55; text-wrap: pretty; }

  /* An outline that only clips is never painted. */
  .iso clipPath path { fill: none; }
  /* Names stand beside pockets and across their shade, so they take the darker ink. */
  .iso .mc-name { fill: light-dark(#40392d, #dde2ea); opacity: 1; }
  .iso .iso-ball { transition: none; }

  [data-tone="fault"] { --mc-lit: var(--ms-error); }
  [data-tone="ok"] { --mc-lit: light-dark(#2f4cc6, #7d97ff); }
  .mc-glow[data-tone] stop { stop-color: var(--mc-lit); }
  .mc-halo { opacity: 0; transition: opacity 320ms ease; }
  .mc-lamp .iso-lamp { fill: light-dark(#70757f, #17191d); transition: fill 260ms ease; }
  .mc-lamp[data-on] .mc-halo { opacity: 1; }
  .mc-lamp[data-on] .iso-lamp { fill: var(--mc-lit); }
  .iso :is(.mc-verdict, .mc-on-brass) { fill: #2c220d; }
  .iso .mc-quiet { fill: light-dark(#40392d, #dde2ea); }

  /* The exit that is not there yet, and the brass that brings it. */
  .iso .iso-ghost { opacity: 1; stroke-width: 1.3; }
  .iso .mc-on-steel { stroke: light-dark(#4a4f58, #24272d); }
  .mc-missing { transition: opacity 260ms ease; }
  .mc-missing[data-in="false"] { opacity: 0; }
  .mc-brass { fill: #b59a66; stroke: #dcc490; stroke-width: 1.1; }
  .mc-exit .iso-lip { fill: #ecd9ac; opacity: 1; }

  /* The lamp waits for the marble. */
  .mc-late [data-on] :is(.mc-halo, .iso-lamp) { transition-delay: 620ms; }

  .mc-panels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  @container mc (width < 640px) {
    .mc-panels { grid-template-columns: minmax(0, 1fr); max-inline-size: 460px; margin-inline: auto; }
  }
  @container mc (width < 560px) {
    /* The bed leaves room at both sides of its sheet, and a narrow page has none to spare. */
    .mc-crop { overflow: clip; margin-inline: -10px; }
    .mc-crop .iso { inline-size: 129%; margin-inline: -14.5%; }
    .mc-panels { margin-inline: -4px; }
    .iso .mc-event { font-size: 16px; }
    .mc-chips { gap: 6px; }
    .mc-chips .ms-chip { padding-inline: 12px; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (forced-colors: active) {
    .iso :is(.mc-name, .mc-verdict, .mc-on-brass, .iso-on-steel) { fill: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso :is(.iso-ghost, .iso-wire) { stroke: CanvasText; }
    .iso-key, .mc-brass { fill: Canvas; stroke: CanvasText; }
    .iso-stamp { stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot) { fill: CanvasText; }
    .mc-halo { display: none; }
    .mc-lamp .iso-lamp { fill: Canvas; stroke: GrayText; }
    .mc-lamp[data-on] .iso-lamp { fill: Highlight; stroke: CanvasText; }
    .mc-lamp[data-on] .iso-bezel { stroke: Highlight; stroke-width: 3; }
    .mc-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
`
