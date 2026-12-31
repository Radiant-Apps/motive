/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="resource-boundaries/overview"]) {
  .rb-crossing, .rb-lifetimes { container: rb / inline-size; min-inline-size: 0; max-inline-size: 820px; margin: 24px 0 32px; }
  .rb-crossing > figcaption, .rb-lifetimes > figcaption { margin-block-start: 14px; max-inline-size: 72ch; line-height: 1.55; text-wrap: pretty; }
  .iso { display: block; inline-size: 100%; block-size: auto; overflow: visible; }
  .rb-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .rb-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .rb-chips .ms-chip:disabled {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none; opacity: 1; cursor: default;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }

  [data-tone="accent"] { --rb-tone: var(--ms-accent); }
  [data-tone="ok"] { --rb-tone: var(--ms-ok); }
  [data-tone="warn"] { --rb-tone: var(--ms-warn); }
  [data-tone="error"] { --rb-tone: var(--ms-error); }

  /* An outline that only clips is never painted, so nothing should read it as a colour. */
  .iso clipPath * { fill: none; }

  .rb-piston { transition: transform 240ms cubic-bezier(.3, 1.2, .5, 1); }
  .rb-piston:not([data-on]) {
    transform: translateY(var(--rb-sunk));
    --iso-top: light-dark(#d9d2c4, #34363b); --iso-edge: light-dark(#c3baa9, #5b5f67);
  }
  .rb-cast { transition: opacity 240ms ease; }
  .rb-cast:not([data-on]) { opacity: 0; }
  .rb-rim { fill: none; stroke: var(--rb-tone, var(--ms-accent)); stroke-width: 1.75; }
  .rb-settled { --rb-tone: var(--ms-ok); }
  .rb-piston .rb-rim { fill: color-mix(in srgb, var(--rb-tone) 10%, transparent); transition: opacity 200ms ease; }
  .rb-piston:not([data-on]) .rb-rim { opacity: 0; }
  .iso .iso-engraving { fill: light-dark(#40392d, #dfe3e9); opacity: 1; }
  .iso .rb-name { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .rb-piston[data-on] .rb-name { fill: light-dark(#2b2720, #fff); }
  .iso .rb-badge { fill: color-mix(in oklab, var(--ms-warn) 82%, light-dark(#000, #fff)); }

  .iso .rb-part { transition: opacity 180ms ease 40ms, transform 240ms cubic-bezier(.3, 1.2, .5, 1); }
  .iso .rb-part[data-in="false"] { transform: translateY(-14px); transition: opacity 160ms ease, transform 200ms ease-in; }
  /* A submission goes down into its place as it is erased. Nothing lifts it out. */
  .iso .rb-part[data-part^="draft"][data-in="false"] { transform: translateY(13px); }
  .iso .iso-ball { transition: transform 240ms cubic-bezier(.4, 0, .2, 1); }

  .iso .rb-on-enamel { fill: #f1f3ff; }
  .iso .rb-on-steel { fill: #1f2329; }
  .iso .rb-on-wall { fill: light-dark(#30343b, #fff); }
  .iso .rb-on-brass { fill: #33270f; }
  .rb-redacted { fill: #3a3f48; stroke: none; }
  .rb-divide { fill: none; stroke: color-mix(in srgb, var(--iso-cut-d) 45%, transparent); stroke-width: 1; }

  .rb-line { fill: none; stroke: color-mix(in srgb, var(--ms-ink-muted) 60%, transparent); stroke-width: 1.4; transition: stroke 200ms ease; }
  .rb-flow[data-lit] .rb-line { stroke: var(--rb-tone); stroke-width: 2.6; }
  .rb-flow[data-owed] .rb-line { stroke-dasharray: 5 5; }
  .rb-flow[data-owed] .rb-head { stroke-dasharray: none; }
  .rb-port { fill: none; stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.2; }
  .rb-port[data-lit] { stroke: var(--ms-accent); stroke-width: 2.2; }
  .rb-pipe { fill: none; stroke: light-dark(#e2ddd2, #34363b); stroke-width: 8; stroke-linejoin: round; }
  .rb-pipe-edge { stroke: light-dark(#a89f8e, #8b9099); stroke-width: 10; }
  .rb-crack { fill: none; stroke: var(--ms-error); stroke-width: 1.5; }

  .rb-stacked { display: none; max-inline-size: 440px; margin-inline: auto; }
  @container rb (width < 600px) {
    .rb-wide { display: none; }
    .rb-stacked { display: block; }
    .rb-chips { gap: 6px; }
    .rb-chips .ms-chip { min-block-size: 36px; padding: 5px 11px; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (prefers-reduced-motion: reduce) {
    .iso :is(.rb-piston, .rb-cast, .rb-rim, .rb-part, .rb-line, .iso-ball) { transition: none; }
  }
  @media (forced-colors: active) {
    .iso text[class] { fill: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 20%, Canvas); }
    .iso-glass { fill: none; stroke: CanvasText; stroke-width: 1.5; }
    .rb-port, .rb-port[data-lit] { stroke: Highlight; }
    .rb-rim { stroke: CanvasText; }
    .rb-piston .rb-rim { fill: none; stroke: Highlight; stroke-width: 3; }
    .iso-wire, .rb-flow[data-lit] .rb-line { stroke: Highlight; }
    .rb-line, .rb-divide { stroke: CanvasText; }
    .rb-pipe { stroke: Canvas; }
    .rb-pipe-edge, .rb-crack { stroke: CanvasText; }
    .rb-redacted { fill: CanvasText; }
    .rb-chips .ms-chip { background: ButtonFace; color: ButtonText; border-color: ButtonText; }
    .rb-chips .ms-chip:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .rb-chips .ms-chip:disabled { background: transparent; color: GrayText; border-color: GrayText; }
  }
}
`
