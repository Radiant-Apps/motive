export const homeStyles = `
@keyframes ms-host-in { from { transform: translate(74px, 40px); opacity: 0; } }
@keyframes ms-check-lit { from { opacity: 0; } }
@keyframes ms-check-roll {
  from { transform: var(--from); }
  33% { transform: var(--via); }
  67% { transform: var(--then); }
}
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-home { position: relative; }
    .ms-display-serif { font: italic 400 1.14em/0 var(--ms-serif); letter-spacing: -.025em; }
    .ms-hero-actions .ms-button, .ms-install {
      min-block-size: 40px; padding-inline: 17px; font-size: 14px; font-weight: 600;
      border-radius: var(--ms-inner); text-decoration: none;
    }
    .ms-hero-actions .ms-button { white-space: nowrap; }
    .ms-hero-actions .ms-clipboard { contain: inline-size; }
    .ms-hero-actions .ms-button:not(.ms-primary), .ms-install {
      background: var(--ms-surface); border: 1px solid var(--ms-hairline); box-shadow: var(--ms-key-shadow);
    }
    .ms-install {
      inline-size: 100%; justify-content: space-between; text-align: start; color: var(--ms-ink-muted);
      font: 450 13px/1.4 var(--ms-mono); padding-inline: 14px;
    }
    .ms-install code { color: var(--ms-ink); }
    .ms-install code::before { content: "$ "; color: var(--ms-ink-muted); }
    .ms-hero-actions :is(.ms-button:not(.ms-primary),.ms-install):hover {
      color: var(--ms-accent); border-color: var(--ms-accent);
    }
    /* Below the machine, one page edge, one heading size and one measure. */
    /* What changes inside one section is laid out there and nowhere else. */
    .ms-beat { margin-block-start: clamp(88px, 11vw, 176px); contain: layout style; }
    .ms-home > .ms-beat:first-child { margin-block-start: clamp(64px, 8vw, 120px); }
    .ms-beat h2 {
      font-size: clamp(28px, 3vw, 44px); line-height: 1.1; letter-spacing: -.04em; text-wrap: balance;
    }
    .ms-beat-head { display: grid; gap: 14px; justify-items: start; align-content: start; }
    .ms-beat-head p {
      max-inline-size: 58ch; font-size: clamp(15px, 1.15vw, 16.5px); line-height: 1.55;
      color: var(--ms-ink-muted); text-wrap: pretty;
    }
    .ms-beat :is(.ms-beat-head, .ms-beat-foot, .ms-types-verdict) p code, .ms-beat-foot code {
      font-size: .92em; color: var(--ms-ink);
    }
    .ms-beat-foot { font-size: 14px; line-height: 1.55; color: var(--ms-ink-muted); text-wrap: pretty; }
    .ms-beat-foot a {
      display: inline-block; padding-block: 5px; margin-block: -5px;
      font-weight: 600; white-space: nowrap; text-decoration: none;
    }
    .ms-beat-foot a:hover { text-decoration: underline; }

    /* Tabbing back up the page must not stop underneath the header. */
    .ms-beat :is(a, button) { scroll-margin-block: calc(var(--ms-header) + 16px) 16px; }

    /* The drawing and the compiler stand side by side, because each one explains the other. */
    .ms-types {
      display: grid; grid-template: auto auto auto / minmax(0, 58fr) minmax(0, 42fr);
      column-gap: clamp(20px, 2.6vw, 40px);
    }
    .ms-types > * { grid-column: 1; }
    .ms-types-figure { margin-block: clamp(8px, 1.6vw, 24px); }
    .ms-types-bench { grid-area: 1 / 2 / -1 / auto; align-self: center; }
    .ms-types .ms-tabs { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-block-start: 0; }
    .ms-types .ms-tabs button { justify-content: start; text-align: start; min-block-size: 54px; padding-inline: 12px; line-height: 1.25; }
    .ms-types-number {
      flex: none; inline-size: 21px; block-size: 21px; display: grid; place-items: center; border-radius: 50%;
      border: 1.5px solid currentColor; font-size: 11.5px; font-weight: 650;
    }
    .ms-types-panel {
      border: 1px solid var(--ms-hairline); border-radius: 0 0 var(--ms-inner) var(--ms-inner);
      background: var(--ms-code-bg); overflow: hidden;
    }
    /* Eight lines is the longest passage. Every check keeps that room, so nothing below it moves. */
    .ms-types-panel pre { overflow-x: auto; padding-block: 12px; min-block-size: calc(8 * 1.6 * 12.5px + 24px); }
    .ms-types-panel pre > code { display: block; inline-size: fit-content; min-inline-size: 100%; }
    .ms-types .ms-row {
      font-size: 12.5px; padding-inline: 14px; text-indent: 0; white-space: pre; min-block-size: 1.6em;
      font-variant-ligatures: none;
      border-inline-start: 2px solid transparent;
    }
    .ms-types .ms-row[data-line="wrong"] { background: color-mix(in srgb, var(--ms-error) 11%, transparent); border-color: var(--ms-error); }
    .ms-types .ms-row[data-line="fresh"] { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
    .ms-types u { text-decoration: underline wavy var(--ms-error) 1.25px; text-underline-offset: 4px; text-decoration-skip-ink: none; }
    .ms-types-verdict {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 16px; align-items: start; align-content: start;
      padding: 14px 14px 14px 16px; min-block-size: 118px; border-block-start: 1px solid var(--ms-hairline);
      background: var(--ms-surface); font-size: 14px; line-height: 1.5; color: var(--ms-ink-muted);
    }
    .ms-types-count { display: flex; align-items: center; gap: 9px; margin-block-end: 3px; }
    .ms-types-count::before { content: ""; flex: none; inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--ms-error); }
    [data-fixed] > .ms-types-verdict .ms-types-count::before { background: var(--ms-accent); }
    .ms-types-count strong { font-weight: 650; color: var(--ms-ink); }
    .ms-types-law { grid-column: 1 / -1; font-size: 12px; line-height: 1.5; color: var(--ms-error); overflow-wrap: anywhere; }
    .ms-types-verdict .ms-chip { grid-area: 1 / 2; }

    /* The plate runs up to the right, so the words take the corner above it and the answer the one below. */
    .ms-check { display: grid; grid-template: auto auto 1fr / minmax(0, 46fr) minmax(0, 54fr); column-gap: 32px; }
    .ms-check h2 span { display: inline-block; }
    .ms-check .ms-beat-head { grid-area: 1 / 1 / auto / -1; position: relative; z-index: 1; justify-self: start; }
    .ms-check .ms-beat-head p { max-inline-size: 50ch; }
    .ms-check-figure { grid-area: 1 / 1 / 4 / -1; justify-self: end; inline-size: 76%; position: relative; margin-block: 36px 20px; }
    .ms-check-live { position: absolute; inset: 0; will-change: transform; }
    .ms-check-report {
      grid-area: 3 / 2; align-self: end; justify-self: end; inline-size: min(100%, 500px); position: relative; z-index: 1;
      display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px 20px; align-items: end;
      font-size: 14px; line-height: 1.5; color: var(--ms-ink-muted);
    }
    .ms-check-report > div { min-block-size: 92px; }
    .ms-check-report p code { font-size: 12.5px; }
    .ms-check-count { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 10px; margin-block-end: 6px; }
    .ms-check-count strong { display: inline-flex; align-items: center; gap: 9px; font-weight: 650; color: var(--ms-ink); }
    .ms-check-count strong::before { content: ""; flex: none; inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--ms-accent); }
    [data-phase="Stuck"] .ms-check-count strong::before { background: var(--ms-error); }
    :is([data-phase="Ready"], [data-phase="Checking"]) .ms-check-count strong::before { background: var(--ms-ink-muted); }
    .ms-check .ms-beat-foot { grid-area: 3 / 1; align-self: end; max-inline-size: 44ch; position: relative; z-index: 1; }
    .ms-check .ms-beat-foot a { white-space: nowrap; }
    .ms-check .ms-beat-foot a:not(:last-child) { margin-inline-end: 14px; }
    .ms-check-lit { animation: ms-check-lit 200ms ease-out calc(var(--at) * 45ms) backwards; }
    .ms-check-lit[data-stuck] { --ms-check-glow: var(--ms-error); }
    .ms-check-halo { fill: var(--ms-check-glow, var(--ms-accent)); opacity: .42; }
    [data-stuck] > .ms-check-halo { opacity: .7; }
    .ms-check-rim { fill: none; stroke: var(--ms-check-glow, var(--ms-accent)); stroke-width: 2.5; }
    .ms-check-run, .ms-check-trough { fill: none; stroke: var(--ms-accent); stroke-width: 3; }
    .ms-check-trough { stroke-width: 10; opacity: .55; }
    .ms-check-brass { fill: #b59a66; stroke: #dcc490; stroke-width: 1.1; }
    .ms-check-ball { animation: ms-check-roll 1200ms cubic-bezier(.5, 0, .3, 1) calc(var(--after) * 45ms + 120ms) backwards; }
    .ms-check-ball[data-stops="1"] { animation: none; }

    .ms-boundary {
      display: grid; grid-template: auto auto 1fr / minmax(0, 46fr) minmax(0, 54fr);
      column-gap: clamp(24px, 4vw, 64px);
    }
    .ms-boundary > * { grid-column: 1; }
    .ms-boundary-figure { grid-area: 1 / 2 / -1 / auto; align-self: center; }
    /* The drawing runs down to the right, so its ledger stands in the corner that leaves. */
    .ms-boundary-ledger {
      display: grid; grid-template-columns: 1fr auto; gap: 12px 24px; align-items: end;
      margin-block-start: clamp(-96px, -6.4vw, -40px); font-size: 14px; line-height: 1.35;
    }
    .ms-boundary-ledger p { display: grid; gap: 2px; justify-self: start; grid-column: 1; }
    .ms-boundary-ledger p:first-child { grid-column: 1 / -1; }
    .ms-boundary-ledger strong { font-weight: 640; letter-spacing: -.01em; }
    .ms-boundary-ledger code { font-size: 12.5px; color: var(--ms-ink-muted); white-space: nowrap; }
    .ms-boundary-ledger code[data-open] { color: var(--ms-accent); }
    .ms-boundary-ledger .ms-chip { grid-area: 2 / 2; }
    .ms-boundary .ms-outcomes { margin-block-start: 20px; }
    .ms-boundary .ms-beat-foot { margin-block-start: 14px; }
    .ms-boundary .ms-outcomes > div { grid-template-columns: minmax(0, 25ch) minmax(0, 1fr); gap: 14px; }

    .ms-engines {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 32px; align-items: end;
    }
    .ms-engine-bench { display: contents; }
    .ms-engine-switch { grid-area: 1 / 2; }
    /* Set to the drawings' own widths, so all three machines are cut to one scale. */
    .ms-engine-list {
      grid-area: 2 / 1 / auto / -1; display: grid; grid-template-columns: 368fr 423fr 534fr;
      list-style: none; padding: 0; margin-block-start: clamp(8px, 2vw, 28px);
    }
    .ms-engine-list > li {
      --pad: clamp(14px, 2vw, 30px); display: flex; flex-direction: column; margin: 0;
      font-size: 14.5px; line-height: 1.5; color: var(--ms-ink-muted);
    }
    .ms-engine-list > li > :not(svg) { margin-inline: var(--pad); }
    .ms-engine-list > li:first-child > :not(svg) { margin-inline-start: 0; }
    .ms-engine-list > li + li { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-engine-state {
      display: flex; align-items: center; gap: 9px; min-block-size: 24px; margin-block: 2px 22px;
      font: 450 13px/1.4 var(--ms-mono);
    }
    .ms-engine-state::before {
      content: ""; flex: none; inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--ms-accent);
    }
    [data-phase="Stopped"] .ms-engine-state::before { background: transparent; box-shadow: inset 0 0 0 1.5px var(--ms-ink-muted); }
    .ms-engine-state[data-lost]::before { background: var(--ms-warn); }
    .ms-engine-state strong { font-weight: 600; color: var(--ms-ink); }
    .ms-engine-list h3 { font-size: 21px; letter-spacing: -.03em; color: var(--ms-ink); }
    .ms-engine-list .ms-engine-survives { margin-block: 5px 8px; font-weight: 600; color: var(--ms-ink); }
    .ms-engine-list p { max-inline-size: 40ch; text-wrap: pretty; }
    .ms-engine-list p a, .ms-metric-detail a { display: inline-block; min-block-size: 24px; padding-block: 3px; }
    .ms-engine-list code {
      margin-block-start: auto; padding-block-start: 16px; font-size: 12.5px; overflow-wrap: anywhere;
    }
    .ms-engines .ms-beat-foot {
      grid-area: 3 / 1 / auto / -1; margin-block-start: clamp(24px, 3vw, 40px); padding-block-start: 18px;
      border-block-start: 1px solid var(--ms-hairline);
    }

    /* The heading is two claims. On a wide page each one stands over its own pair of numbers. */
    .ms-speed h2 { display: grid; grid-template-columns: 1fr 1fr; }
    .ms-speed h2 span + span, .ms-metrics > div:nth-child(3) { padding-inline-start: clamp(20px, 2.6vw, 40px); }
    .ms-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin-block-start: clamp(20px, 2.4vw, 34px); }
    .ms-metrics > div {
      display: grid; grid-template-rows: auto auto 1fr; padding-inline-end: clamp(16px, 2vw, 32px);
      padding-block-start: 20px; border-block-start: 1px solid var(--ms-hairline);
    }
    .ms-metrics > div:nth-child(3) { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-metrics dt { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
    .ms-metric-value {
      margin-block: 10px 18px; font-size: clamp(46px, 5.4vw, 78px); font-weight: 640; line-height: 1;
      letter-spacing: -.055em; white-space: nowrap;
    }
    .ms-metric-value span { font-size: .42em; font-weight: 600; letter-spacing: -.02em; color: var(--ms-ink-muted); }
    .ms-metric-detail { font-size: 14px; line-height: 1.5; color: var(--ms-ink-muted); text-wrap: pretty; }
    .ms-gauge {
      inline-size: min(100%, 241px); block-size: auto; margin-block-end: 14px; overflow: visible;
      fill: none; stroke: color-mix(in oklab, var(--ms-ink-muted) 72%, transparent); stroke-width: 1;
    }
    .ms-gauge-dots { stroke-width: 4; stroke-linecap: round; }
    .ms-gauge-bars { stroke-width: 34; stroke: color-mix(in oklab, var(--ms-ink-muted) 34%, transparent); }
    .ms-gauge path.ms-gauge-mark { stroke: var(--ms-accent); stroke-width: 2.5; }
    .ms-gauge rect.ms-gauge-mark { stroke: none; fill: var(--ms-accent); }

    .ms-host {
      display: grid; grid-template: auto auto auto 1fr / minmax(0, 46fr) minmax(0, 54fr);
      column-gap: clamp(24px, 4vw, 64px);
    }
    .ms-host > * { grid-column: 1; }
    .ms-host-figure { grid-area: 1 / 2 / -1 / auto; align-self: center; position: relative; }
    .ms-tabs {
      display: grid; grid-template-columns: repeat(4, auto); margin-block-start: 28px; overflow: hidden;
      border: 1px solid var(--ms-hairline); border-block-end: 0; background: var(--ms-surface);
      border-radius: var(--ms-inner) var(--ms-inner) 0 0;
    }
    .ms-tabs button {
      min-block-size: 42px; padding: 6px 10px 4px; border: 0; border-radius: 0; color: var(--ms-ink-muted);
      border-block-end: 2px solid transparent; font: 600 13px/1.25 var(--ms-font); letter-spacing: -.01em;
    }
    .ms-tabs button + button { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-tabs button:hover { background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .ms-tabs button[aria-selected="true"] {
      color: var(--ms-accent); border-block-end-color: var(--ms-accent);
      background: color-mix(in srgb, var(--ms-accent-subtle) 65%, var(--ms-code-bg));
    }
    .ms-tabs button:focus-visible { outline-offset: -3px; }
    .ms-host .ms-excerpt { border-radius: 0 0 var(--ms-inner) var(--ms-inner); }
    .ms-host .ms-excerpt figcaption { display: block; }
    /* Six lines is the longest host. Every target keeps that room, so nothing below it moves. */
    .ms-host .ms-excerpt pre { max-block-size: none; padding-block: 12px; }
    .ms-host .ms-row { font-size: 13px; }
    .ms-host .ms-passage[data-lit] { min-block-size: calc(6 * 1.6 * 13px + 16px); padding-block: 8px; margin-block-end: 8px; }
    .ms-host .ms-passage:not([data-lit]) { opacity: .82; }
    .ms-outcomes { margin-block-start: 14px; font-size: 14.5px; line-height: 1.45; }
    .ms-outcomes > div {
      display: grid; grid-template-columns: 11ch 1fr; gap: 12px; padding-block: 9px;
      border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-outcomes dt { color: var(--ms-ink-muted); }
    .ms-outcomes dd { font-weight: 600; letter-spacing: -.01em; }
    .ms-host .ms-beat-foot { margin-block-start: 14px; }
    .ms-host-tag {
      position: absolute; inset-inline-end: 0; display: grid; gap: 1px; text-align: end;
      font-size: 14px; line-height: 1.35;
    }
    .ms-host-tag strong { font-weight: 640; letter-spacing: -.01em; }
    .ms-host-tag span { font: 450 12.5px/1.4 var(--ms-mono); color: var(--ms-ink-muted); }
    .ms-host-stays { inset-block-start: 3%; }
    .ms-host-stays span { color: var(--ms-accent); }
    .ms-host-swaps { inset-block-end: 3%; }
    .ms-host-swap[data-moved] > * { animation: ms-host-in 480ms cubic-bezier(.2, .75, .2, 1) both; }
    .ms-host-swap[data-moved] > :first-child { animation-delay: 70ms; }

    /* The machine's materials, for drawings. Light falls from the left, as it does upstairs. */
    .iso {
      --iso-top: light-dark(#efebe2, #47494f); --iso-left: light-dark(#dcd6c9, #2c2e33);
      --iso-right: light-dark(#b4ab9b, #1a1b1f); --iso-edge: light-dark(#fffdf8, #8b9099);
      --iso-cut-a: light-dark(#d9d2c4, #34363b); --iso-cut-b: light-dark(#c3baa9, #232529);
      --iso-cut-c: light-dark(#a89f8e, #17181b); --iso-cut-d: light-dark(#8d8474, #0d0e10);
      --iso-lit: var(--ms-accent);
      display: block; inline-size: 100%; block-size: auto; overflow: visible;
      stroke-linejoin: round; stroke-linecap: round;
    }
    .iso-brass { --iso-top: #b59a66; --iso-left: #8d744a; --iso-right: #5f4d30; --iso-edge: #dcc490; }
    .iso-steel {
      --iso-top: light-dark(#d3d5d8, #a4a8af); --iso-left: light-dark(#aeb2b8, #6e737c);
      --iso-right: light-dark(#7d828b, #3c4048); --iso-edge: #f1f2f4;
    }
    .iso-enamel { --iso-top: #2f4cc6; --iso-left: #203699; --iso-right: #101f70; --iso-edge: #8ea5f4; }
    .iso-paper { --iso-top: #f1eadb; --iso-left: #d6cdb9; --iso-right: #a99f8a; --iso-edge: #fffdf6; }
    .iso-process[data-lit="false"] {
      --iso-top: light-dark(#f4f1ea, #17191d); --iso-left: light-dark(#ece7dd, #111215);
      --iso-right: light-dark(#e0dacd, #0c0d10); --iso-edge: light-dark(#d8d1c3, #3a3e46);
      --iso-cut-a: light-dark(#ece7dc, #141518); --iso-cut-b: light-dark(#e6e0d4, #111214);
      --iso-cut-c: light-dark(#e0d9cb, #0e0f11); --iso-cut-d: light-dark(#d9d1c2, #0b0c0d);
      --iso-lit: var(--iso-cut-d);
    }
    .iso :is(.iso-wall, .iso-top, .iso-cut-1, .iso-cut-2, .iso-cut-3, .iso-cut-4, .iso-lamp, .iso-signal, .iso-glaze, .iso-pane, .iso-screen) {
      transition: fill 260ms ease, stroke 260ms ease, opacity 260ms ease;
    }
    .iso-wall { fill: var(--iso-wall); stroke: var(--iso-wall); stroke-width: .7; }
    ${[0, 1, 2, 3, 4, 5, 6]
      .map(
        (tone) =>
          `.iso-tone-${tone} { --iso-wall: color-mix(in oklab, var(--iso-left) ${Math.round((tone / 6) * 100)}%, var(--iso-right)); }`,
      )
      .join("\n    ")}
    .iso-top { fill: var(--iso-top); stroke: var(--iso-edge); stroke-width: 1.1; }
    .iso-soft stop { stop-color: light-dark(#4a403466, #000000a8); }
    .iso-lip { fill: var(--iso-edge); opacity: .7; }
    .iso-cut-1 { fill: var(--iso-cut-a); }
    .iso-cut-2 { fill: var(--iso-cut-b); }
    .iso-cut-3 { fill: var(--iso-cut-c); }
    .iso-cut-4 { fill: var(--iso-cut-d); }
    .iso-rim { fill: light-dark(#aeb2b8, #b9bdc4); stroke: #f4f5f7; stroke-width: .8; }
    .iso-drain { fill: #05070d; }
    .iso-process[data-lit="false"] .iso-glaze { opacity: .28; }
    .iso-process[data-lit="false"] .iso-sheen { opacity: .35; }
    .iso-process[data-lit="false"] .iso-dot { fill: var(--iso-edge); }
    .iso-process[data-lit="false"] .iso-rim { fill: var(--iso-cut-d); stroke: var(--iso-edge); }
    .iso-bezel { fill: var(--iso-cut-d); stroke: var(--iso-edge); stroke-width: .8; }
    .iso-lamp, .iso-signal { fill: var(--iso-lit); }
    .iso-screw { fill: #a1885a; stroke: #6d5a37; stroke-width: .7; }
    .iso-slot { stroke: #40341d; stroke-width: 1.3; }
    .iso-paper-top { fill: #f3ecdd; stroke: light-dark(#c9bfa8, #f3ecdd); stroke-width: .8; }
    .iso-paper-side { fill: #cfc6b1; }
    .iso-hole { fill: #4b463b; }
    .iso-stamp { fill: none; stroke: #2a3fa8; stroke-width: 1.7; }
    .iso-stamp-dot { fill: #2a3fa8; }
    .iso-print { stroke: #847b69; stroke-width: 1.6; }
    .iso-engraving {
      font-family: var(--ms-font); font-weight: 650; letter-spacing: -.02em;
      fill: light-dark(#5b5446, #a4aab4);
    }
    .iso-flat { fill: light-dark(#5b5446, #ccd1d9); }
    .iso-on-enamel { fill: #f1f3ff; }
    .iso-on-steel { fill: light-dark(#30343b, #fff); }
    .iso-ghost { fill: none; stroke: var(--ms-ink-muted); stroke-width: 1.1; stroke-dasharray: 3 5; opacity: .75; }
    .iso-pane-edge { fill: var(--iso-right); }
    .iso-pane { fill: var(--iso-left); stroke: var(--iso-edge); stroke-width: 1; }
    .iso-screen { fill: light-dark(#fbf9f4, #0c0e12); }
    .iso-dot { fill: light-dark(#a39a89, #6b717b); }
    .iso-vent { fill: none; stroke: color-mix(in srgb, var(--iso-cut-d) 70%, transparent); stroke-width: 1.6; }
    .iso-seam { fill: none; stroke: var(--iso-edge); stroke-width: 1; opacity: .6; }
    .iso-scribe { fill: none; stroke: var(--iso-edge); stroke-width: .9; opacity: .5; }
    .iso-lead { stroke: var(--ms-accent); stroke-width: 1.6; }
    .iso-rod { stroke: color-mix(in srgb, var(--ms-ink-muted) 75%, transparent); stroke-width: 1; stroke-dasharray: 2 5; }
    .iso-callout { fill: none; stroke: color-mix(in srgb, var(--ms-ink) 52%, transparent); stroke-width: 1; stroke-linecap: butt; }
    .iso-wire { fill: none; stroke: var(--ms-accent); stroke-width: 2; }
    .iso[data-fixed="false"] .iso-wire { stroke: var(--ms-error); }
    .iso-stop { fill: none; stroke: var(--ms-error); stroke-width: 2.4; }
    .iso-key { fill: #b59a66; stroke: #dcc490; stroke-width: 1; }
    .iso[data-phase]:not([data-phase="Running"]) .iso-wire { stroke: color-mix(in srgb, var(--ms-ink) 45%, transparent); stroke-dasharray: 2 5; }
    .iso-ink { font-family: var(--ms-mono); font-weight: 650; fill: #2b3a8f; }
    .iso-glass { fill: color-mix(in srgb, var(--ms-accent) 9%, transparent); stroke: color-mix(in srgb, var(--ms-accent) 62%, transparent); stroke-width: 1.2; }
    .iso-gate circle { fill: var(--ms-canvas); stroke: color-mix(in srgb, var(--ms-ink) 52%, transparent); stroke-width: 1.2; }
    .iso-gate text { font-family: var(--ms-font); font-weight: 650; fill: var(--ms-ink-muted); }
    .iso-gate[data-on] circle { stroke: var(--ms-error); stroke-width: 2.4; }
    .iso-gate[data-on] text { fill: var(--ms-ink); }
    .iso[data-fixed="true"] .iso-gate[data-on] circle { stroke: var(--ms-accent); }
    .iso-part { transition: opacity 260ms ease, transform 420ms cubic-bezier(.3, .7, .2, 1); }
    .iso-part[data-in="false"] { opacity: 0; transform: translateY(10px); }
    .iso-tip { fill: var(--ms-canvas); stroke: var(--ms-accent); stroke-width: 2; }
    .iso-under { opacity: .38; }
    .iso-ball { transition: transform 620ms cubic-bezier(.5, 0, .2, 1), opacity 240ms ease; }
    /* Power goes at once. It comes back slowly. */
    .iso-ball[data-live="false"] { opacity: 0; transition: none; }

    .ms-start { display: grid; grid-template-columns: minmax(0, 46fr) minmax(0, 54fr); column-gap: clamp(24px, 4vw, 64px); }
    .ms-start .ms-clipboard { inline-size: min(100%, 360px); margin-block-start: 8px; }
    .ms-start ul { list-style: none; padding: 0; margin: 0; border-block-start: 1px solid var(--ms-hairline); }
    .ms-start li { margin: 0; border-block-end: 1px solid var(--ms-hairline); }
    .ms-start li a {
      display: grid; grid-template-columns: minmax(0, 22ch) minmax(0, 1fr) auto; align-items: baseline;
      gap: 4px 20px; padding-block: 17px; color: var(--ms-ink); text-decoration: none; font-size: 14.5px;
    }
    .ms-start li strong { font-size: 16px; font-weight: 640; letter-spacing: -.02em; }
    .ms-start li span { color: var(--ms-ink-muted); }
    .ms-start li .ms-arrow { color: var(--ms-accent); }
    .ms-start li a:hover { color: var(--ms-accent); }
    .ms-start li a:hover .ms-arrow { translate: 3px 0; }
    .ms-footer {
      width: min(var(--ms-page), 100% - 2 * var(--ms-gutter)); margin-inline: auto; margin-block-start: 64px;
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 24px;
      border-block-start: 1px solid var(--ms-hairline); padding-block: 36px 48px;
      color: var(--ms-ink-muted); font-size: 13px;
    }
    .ms-signature, .ms-footer nav { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; }
    .ms-signature small { font: 12px var(--ms-mono); }
    .ms-footer nav a { display: inline-flex; align-items: center; min-height: 32px; color: inherit; text-decoration: none; }
    .ms-footer a:hover { color: var(--ms-accent); text-decoration: underline; }

    @media (max-width: 1080px) {
      .ms-metrics { grid-template-columns: 1fr 1fr; row-gap: 40px; }
      .ms-speed h2 { display: block; }
      .ms-speed h2 span + span { padding-inline-start: 0; }
      .ms-metrics > div:nth-child(3) { padding-inline-start: 0; border-inline-start: 0; }
      :is(.ms-host, .ms-boundary) { grid-template: none / minmax(0, 1fr); }
      :is(.ms-host, .ms-boundary) > *, .ms-host-figure, .ms-boundary-figure { grid-area: auto; }
      .ms-host-figure, .ms-boundary-figure { inline-size: min(100%, 640px); margin: 24px auto; }
      .ms-check { grid-template: none / minmax(0, 1fr); }
      .ms-check > :is(.ms-beat-head, .ms-beat-foot), .ms-check-figure, .ms-check-report { grid-area: auto; }
      .ms-check-figure { inline-size: min(100%, 760px); margin: 12px auto; }
      .ms-check-report { inline-size: min(100%, 520px); justify-self: start; }
      .ms-check .ms-beat-foot { margin-block-start: 20px; max-inline-size: 60ch; }
      .ms-types { grid-template: none / minmax(0, 1fr); }
      .ms-types > *, .ms-types-bench { grid-area: auto; }
      .ms-types-bench { margin-block-end: 20px; }
      .ms-host .ms-tabs { border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); }
      .ms-host .ms-excerpt { border-radius: var(--ms-inner); }
    }
    @media (max-width: 860px) {
      .ms-engines { grid-template-columns: minmax(0, 1fr); }
      .ms-engines > *, .ms-engine-bench > * { grid-area: auto; }
      .ms-engine-bench { display: grid; }
      .ms-engine-list { grid-template-columns: minmax(0, 1fr); }
      .ms-engine-list > li { padding-block: 20px 28px; }
      .ms-engine-list > li + li { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
      .ms-engine-list > li > :not(svg) { margin-inline: 0; }
      .ms-engine-list svg { margin-inline: auto; }
      .ms-engine-list [data-engine="memory"] svg { inline-size: 69%; margin-block: -28px -20px; }
      .ms-engine-list [data-engine="browser"] svg { inline-size: 79%; }
      /* The switch rides along the bottom of the window while its three machines go by. */
      .ms-engine-switch { position: sticky; inset-block-end: 16px; z-index: 2; justify-self: end; }
      .ms-engines h2 span { display: block; }
      .ms-start { grid-template-columns: minmax(0, 1fr); row-gap: 32px; }
    }
    @media (max-width: 700px) {
      .ms-footer { margin-block-start: 44px; padding-block: 24px 40px; }
      .ms-footer nav { display: grid; grid-template-columns: repeat(3, max-content); gap: 2px 28px; }
    }
    @media (max-width: 400px) {
      .ms-footer { display: grid; gap: 16px; }
      .ms-signature { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; }
      .ms-signature .ms-brand { grid-column: 1 / -1; justify-self: start; }
      .ms-footer nav { justify-content: space-between; column-gap: 10px; }
    }
    @media (max-width: 560px) {
      .ms-metrics { grid-template-columns: minmax(0, 1fr); row-gap: 32px; }
      .ms-metrics > div { padding-inline-end: 0; }
      .ms-metric-value { font-size: 58px; }
      .ms-tabs button { min-block-size: 44px; }
      .ms-host .ms-tabs { grid-template-columns: 1fr 1fr; }
      .ms-host .ms-tabs button:nth-child(3) { border-inline-start: 0; }
      .ms-host .ms-tabs button:nth-child(n + 3) { border-block-start: 1px solid var(--ms-hairline); }
      .ms-types .ms-tabs button { flex-direction: column; align-items: start; gap: 6px; padding: 10px; font-size: 12.5px; }
      .ms-types .ms-row { font-size: 12px; padding-inline: 10px; }
      .ms-types-panel pre { min-block-size: calc(8 * 1.6 * 12px + 24px); }
      .ms-types-verdict { min-block-size: 158px; }
      .ms-check-figure { inline-size: auto; margin-inline: 0 -10px; justify-self: stretch; }
      .ms-check-figure .iso-flat { font-size: 30px; }
      .ms-check-report { grid-template-columns: minmax(0, 1fr); }
      .ms-check-report > div { min-block-size: 120px; }
      .ms-check-report .ms-chip { justify-self: start; }
      .ms-boundary-ledger { margin-block-start: 0; }
      .ms-boundary .ms-outcomes > div { grid-template-columns: minmax(0, 1fr); gap: 2px; }
      .ms-host .ms-row { font-size: 12px; }
      .iso-callout-reach { display: none; }
      .ms-host-figure { padding-block: 14px 12px; }
      .ms-host-stays { inset-block-start: 0; }
      .ms-host-swaps { inset-block-end: 0; }
      .ms-host-tag { font-size: 13px; }
      .ms-host-tag span { font-size: 12px; }
      .ms-start li a { grid-template-columns: minmax(0, 1fr) auto; }
      .ms-start li a > span:nth-child(2) { grid-row: 2; }
    }
    @media (forced-colors: active) {
      .ms-install, .ms-hero-actions .ms-button { border-color: ButtonText; }
      .ms-footer nav a { color: LinkText; text-decoration: underline; }
      .iso :is(.iso-wall, .iso-top, .iso-pane, .iso-screen, .iso-paper-top, .iso-paper-side) { fill: Canvas; stroke: CanvasText; }
      .iso :is(.iso-sheen, .iso-shadow, .iso-under, .iso-lip) { display: none; }
      .iso-engraving { fill: CanvasText; }
      .ms-tabs [aria-selected="true"] { text-decoration: underline 2px; }
    }
  }
}
`
