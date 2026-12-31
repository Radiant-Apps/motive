/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="understand/introduction"]) {
  .in-twin, .in-position { container: in / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  /* As tall as the first screen has room for, with its commands under it. */
  .in-twin .iso { max-inline-size: 650px; margin-inline: auto; }
  .in-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .in-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .in-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .in-readout {
    display: flex; gap: 0 28px; max-inline-size: none; margin-block: 14px 0;
    font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink); font-variant-ligatures: none; white-space: nowrap;
  }
  .in-readout > span > span { color: var(--ms-ink-muted); }

  /* An outline that only clips is never painted. */
  .iso .in-clip { fill: none; }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  .iso .in-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .iso .in-value { fill: #f1f3ff; font-weight: 600; }
  .iso .in-code { font-family: var(--ms-mono); font-weight: 600; letter-spacing: -.04em; }
  .iso .in-word { fill: var(--ms-ink-muted); }

  /* A status has one colour in both drawings. */
  [data-status] { --in-tint: var(--ms-ink-muted); }
  [data-status="Running"], .in-pad { --in-tint: var(--ms-accent); }
  [data-status="Done"], .in-pad[data-state="Promoted"] { --in-tint: var(--ms-ok); }
  [data-status="Error"], .in-pad[data-state="Halted"] { --in-tint: var(--ms-error); }
  [data-status="Escalated"] { --in-tint: var(--ms-warn); }
  /* The stamp is ink on paper, which stays light in the dark. */
  .in-stamp[data-status] { --in-tint: #2b3a8f; }
  .in-stamp[data-status="Done"] { --in-tint: #1d6b48; }
  .in-stamp[data-status="Error"] { --in-tint: #a5301c; }
  .in-line, .in-cut { fill: none; stroke: var(--in-tint); stroke-width: 2.4; }
  .in-solid { fill: var(--in-tint); }
  .in-cut { stroke: var(--ms-canvas); }
  .in-stamp .in-cut { stroke: #f3ecdd; }
  .in-position [data-status] .iso-top { fill: color-mix(in oklab, var(--in-tint) 10%, var(--iso-top)); }

  /* The active pad comes up out of its bay. The other two sit level with it. */
  .in-pad { transform: translateY(var(--in-lift)); transition: transform 420ms cubic-bezier(.3, .7, .2, 1); }
  .in-pad[data-on] { transform: none; }
  .in-pad[data-on] > .iso-body .iso-top {
    fill: color-mix(in oklab, var(--in-tint) 14%, var(--iso-top)); stroke: var(--in-tint); stroke-width: 1.5;
  }
  .iso .in-field { transition: opacity 180ms ease 200ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 180ms; }
  .iso .in-field[data-in="false"] {
    transform: translateY(-26px); transition: opacity 200ms ease, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .in-track, .in-traffic { fill: none; stroke-width: 2.6; }
  .in-track { stroke: color-mix(in srgb, var(--iso-cut-c) 60%, transparent); }
  .in-traffic { stroke: var(--ms-accent); transition: stroke-dasharray 460ms cubic-bezier(.3, .7, .2, 1); }
  .in-pad:not([data-on]) .in-traffic { opacity: 0; }

  .in-sheet {
    fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent);
    stroke-width: 1.2; stroke-dasharray: 5 4;
  }
  .in-plan { fill: none; stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.2; }
  .in-drop { fill: none; stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.2; stroke-dasharray: 2 5; }
  .in-pin { fill: var(--ms-accent); }

  .in-hop { fill: none; stroke: var(--ms-accent); stroke-width: 2; }
  .in-bounce { fill: none; stroke: var(--ms-ink-muted); stroke-width: 1.6; stroke-dasharray: 2 6; }
  .in-hit { fill: var(--ms-ink-muted); }
  .in-hairline { fill: none; stroke: var(--ms-hairline); stroke-width: 1.2; }

  .in-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container in (width < 560px) {
    .in-wide { display: none; }
    .in-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .in-twin .iso { inline-size: calc(100% + 20px); max-inline-size: none; margin-inline: -10px; }
    .in-chips { gap: 6px; }
    .in-chips .ms-chip { padding-inline: 11px; }
    .in-readout { justify-content: space-between; gap: 0 12px; }
  }
  @container in (width < 340px) {
    .in-chips { display: grid; grid-template-columns: repeat(3, auto); }
    .in-chips .ms-chip { padding-inline: 6px; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }

  @media (forced-colors: active) {
    .iso :is(.in-value, .iso-flat, .iso-on-enamel, .iso-ink) { fill: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso :is(.in-line, .in-hop, .in-bounce, .in-sheet, .in-plan, .in-drop, .in-hairline, .in-traffic) { stroke: CanvasText; }
    .iso :is(.in-solid, .in-pin, .in-hit) { fill: CanvasText; }
    .iso .in-cut { stroke: Canvas; }
    .in-sheet { fill: none; }
    .in-track { stroke: GrayText; stroke-width: 1; }
    .in-pad[data-on] > .iso-body .iso-top { fill: Canvas; stroke: Highlight; stroke-width: 3; }
    .in-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }
}
`
