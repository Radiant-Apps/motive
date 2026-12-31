/** Shared by both plates. Their materials and their light are the homepage's own. */
export const plateStyles = `
@scope ([data-lesson="start/crash-course"]) {
  .cr-order, .cr-fork { container: cr / inline-size; max-inline-size: 820px; margin-block: 24px 32px; }
  .cr-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 6px; }
  .cr-chips .ms-chip { padding-inline: 16px; justify-content: center; }
  .cr-chips .ms-chip[aria-disabled="true"] {
    background: transparent; box-shadow: none; backdrop-filter: none; scale: none;
    border-color: var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .cr-readout {
    display: flex; justify-content: space-between; gap: 24px; max-inline-size: none; margin-block: 14px 0;
    font: 450 13px/1.55 var(--ms-mono); color: var(--ms-ink); font-variant-ligatures: none; white-space: nowrap;
  }
  .cr-readout > span > span { color: var(--ms-ink-muted); }

  .iso { overflow: visible; }
  [data-outcome="Paid"] { --cr-outcome: var(--ms-ok); }
  [data-outcome="Cancelled"] { --cr-outcome: var(--ms-ink-muted); }
  [data-outcome="Failed"] { --cr-outcome: var(--ms-error); }
  .cr-score { --cr-lit: var(--cr-outcome, var(--ms-accent)); fill: transparent; stroke: transparent; stroke-width: 1.5; transition: stroke 260ms ease 160ms, fill 260ms ease 160ms; }
  .cr-score[data-on] { stroke: var(--cr-lit); fill: color-mix(in srgb, var(--cr-lit) 9%, transparent); }
  .cr-badge-plate { fill: color-mix(in srgb, var(--cr-outcome) 10%, transparent); stroke: color-mix(in srgb, var(--cr-outcome) 70%, transparent); stroke-width: 1; }
  .iso .cr-badge-text { fill: color-mix(in oklab, var(--cr-outcome) 80%, light-dark(#000, #fff)); font-weight: 650; }
  .iso .cr-vacant { fill: light-dark(#4a4438, #ccd1d9); }
  .iso .cr-value { fill: #f1f3ff; font-weight: 600; }
  .cr-last { opacity: 0; }
  /* The marble gets there first, and then what the state owns drops into its sockets. */
  .iso .cr-part { transition: opacity 180ms ease 300ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 280ms; }
  .iso .cr-part[data-in="false"] {
    transform: translateY(-26px); transition: opacity 220ms ease 60ms, transform 300ms cubic-bezier(.5, 0, .8, .5);
  }
  .iso .iso-ball { transition: none; }

  .cr-glow stop { stop-color: var(--ms-accent); }
  .cr-halo { transition: opacity 320ms ease; }
  .cr-glass { fill: color-mix(in srgb, var(--ms-accent) 10%, transparent); stroke: color-mix(in srgb, var(--ms-accent) 55%, light-dark(#fff, #cfd6e2)); stroke-width: 1; }
  .cr-retry { fill: none; stroke: #2a45bd; stroke-width: 1.5; }
  .iso .cr-etched { fill: #1f2329; }
  .cr-bolt { transform: none; transition: transform 300ms cubic-bezier(.4, 0, .2, 1) 420ms; }
  .cr-gate[data-open] .cr-bolt { transform: translate(-31.7px, 17.3px); transition-delay: 60ms; }
  .cr-gate .cr-lamp { fill: var(--iso-cut-d); transition: fill 260ms ease; }
  .cr-gate[data-open] .cr-lamp { fill: var(--ms-accent); }
  .cr-foot { fill: light-dark(#c8ccd2, #565b64); stroke: light-dark(#7d828b, #9aa0aa); stroke-width: .8; }
  .cr-post { stroke: light-dark(#7d828b, #9aa0aa); stroke-width: 2.4; }
  .cr-rail { fill: none; stroke: light-dark(#d9dbdf, #c3c7ce); stroke-width: 1.8; }
  .cr-rail-under { stroke: light-dark(#6f747d, #3c4048); stroke-width: 3.6; }

  .cr-stacked { display: none; max-inline-size: 400px; margin-inline: auto; }
  @container cr (width < 560px) {
    .cr-wide { display: none; }
    .cr-stacked { display: block; }
    /* The drawing takes the page's gutters too, so its words stay as large as they can. */
    .cr-order .iso { inline-size: calc(100% + 20px); margin-inline: -10px; }
    .cr-chips { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; }
    .cr-chips .ms-chip { grid-column: span 2; padding-inline: 6px; }
    .cr-chips .ms-chip:nth-child(n + 4) { grid-column: span 3; }
  }
  @container cr (width < 340px) {
    .cr-readout { font-size: 12px; gap: 8px; }
  }

  @media (forced-colors: active) {
    .iso :is(.cr-value, .cr-etched, .cr-badge-text), .iso-ink, .iso .iso-flat, .iso-on-enamel, .iso-on-steel { fill: CanvasText; }
    .iso :is(.iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4) { fill: color-mix(in srgb, CanvasText 34%, Canvas); }
    .iso .iso-glaze { fill: Canvas; stroke: CanvasText; stroke-width: 2; }
    .iso-key { fill: Canvas; stroke: CanvasText; }
    .iso :is(.iso-hole, .iso-stamp-dot) { fill: CanvasText; }
    .iso-wire, .iso-rod, .iso-stamp, .iso-ghost, .cr-retry, .cr-post, .cr-rail { stroke: CanvasText; }
    .cr-rail-under { stroke: Canvas; }
    .cr-foot, .cr-badge-plate { fill: Canvas; stroke: CanvasText; }
    .cr-glass { fill: none; stroke: CanvasText; stroke-dasharray: 6 4; }
    .cr-halo { display: none; }
    .cr-score[data-on] { fill: none; stroke: Highlight; stroke-width: 3; }
    .iso-lamp, .cr-gate[data-open] .cr-lamp { fill: Highlight; stroke: CanvasText; }
    .cr-gate:not([data-open]) .cr-lamp { fill: Canvas; stroke: GrayText; }
    .cr-chips .ms-chip[aria-disabled="true"] { color: GrayText; border-color: GrayText; }
  }

  /* More to aim at, in the space the cells already leave. */
  td a { padding-block: 10px; margin-block: -10px; }
  @media (width < 700px) { td a { padding-block: 12px; margin-block: -12px; } }
}
`
