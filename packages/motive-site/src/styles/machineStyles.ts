import { loaderStyles } from "./loaderStyles.js"

export const machineStyles = `
${loaderStyles}
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-landing { overflow-x: clip; }
    .ms-machine {
      --stage: calc(100svh - var(--ms-header));
      --edge: max(var(--ms-gutter), calc((100% - var(--ms-page)) / 2));
      display: grid; position: relative; isolation: isolate;
    }
    .ms-machine > .ms-stage, .ms-floors { grid-area: 1 / 1; }
    .ms-machine > .ms-stage {
      position: sticky; inset-block-start: var(--ms-header); block-size: var(--stage); overflow: clip;
      background: var(--ms-canvas); transition: background-color 420ms ease;
    }
    .ms-machine[data-dark] > .ms-stage { transition-duration: 90ms; }
    .ms-stage canvas {
      position: absolute; inset: 0; display: block; inline-size: 100%; block-size: 100%;
    }
    .ms-stage canvas.over { cursor: pointer; }
    .ms-floors {
      display: grid; grid-template: repeat(4, auto) / minmax(0, 1fr); align-content: start;
      pointer-events: none; z-index: 1;
    }
    .ms-floor { position: relative; color: var(--ms-ink); block-size: calc(var(--stage) * 1.5); }
    .ms-hero { block-size: calc(var(--stage) * 1.12); }
    .ms-floor[data-floor="3"] { block-size: calc(var(--stage) * 1.35); }
    .ms-pin {
      position: sticky; inset-block-start: var(--ms-header); block-size: var(--stage);
      display: grid; grid-template-columns: minmax(0, 44fr) minmax(0, 56fr);
    }
    .ms-hero .ms-pin { display: flex; flex-direction: column; }
    /* One layer of instructions for each floor. It spans every row, so it sticks for as long as the
       canvas does, and the browser's own scrolling holds the two together. */
    /* Named rows, because the layers fill every cell and a floor would look for an empty one. */
    .ms-floor[data-floor="0"] { grid-area: 1 / 1; }
    .ms-floor[data-floor="1"] { grid-area: 2 / 1; }
    .ms-floor[data-floor="2"] { grid-area: 3 / 1; }
    .ms-floor[data-floor="3"] { grid-area: 4 / 1; }
    .ms-cues {
      grid-area: 1 / 1 / -1 / 1; align-self: start; justify-self: start; z-index: -1;
      position: sticky; inset-block-start: var(--ms-header); block-size: var(--stage); inline-size: 0;
    }
    .ms-floor :is(.ms-strip-inner > *, .ms-drawer, .ms-side > *, .ms-verdict) { pointer-events: auto; }

    /* The page stands in front of the tower on the left, and clears before the machine. */
    .ms-stage::after {
      content: ""; position: absolute; inset: 0 48% 0 0; pointer-events: none; opacity: var(--scrim, 0);
      background: linear-gradient(90deg, var(--ms-canvas) 74%, transparent);
    }

    .ms-strip {
      container: hero-strip / inline-size;
      padding: clamp(14px, 2.6svh, 30px) var(--edge) 0;
      transition: margin-inline-end 240ms ease, padding-inline 240ms ease;
    }
    .ms-strip-inner {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
      gap: clamp(20px, 4vw, 72px);
    }
    .ms-hero h1 {
      font-size: clamp(34px, 4.3vw, 62px); font-weight: 650; letter-spacing: -.038em; word-spacing: .045em;
      line-height: 1.06; margin: 0;
    }
    .ms-lede p {
      max-inline-size: 66ch; margin-block-start: 10px; font-size: clamp(14px, 1.13vw, 16.5px);
      line-height: 1.5; color: var(--ms-ink-muted); text-wrap: pretty;
    }
    .ms-hero-actions {
      display: grid; grid-template-columns: minmax(max-content, 1.15fr) minmax(max-content, 1fr);
      gap: 8px; inline-size: clamp(304px, 23.5vw, 336px);
    }
    .ms-hero-actions :is(.ms-clipboard, .ms-live-panel) { grid-column: 1 / -1; }
    .ms-window { position: relative; min-block-size: 0; }
    .ms-hero .ms-window { flex: 1; transition: margin 240ms ease; }

    /* Instructions float beside the parts they work. The page moves each card, tip and leader. */
    .ms-chip {
      min-block-size: 36px; padding: 0 14px 0 12px; gap: 9px; border-radius: 99px; white-space: nowrap;
      font: 600 13px/1.2 var(--ms-font); letter-spacing: -.01em; color: var(--ms-ink);
      background: color-mix(in srgb, var(--ms-surface) 78%, transparent);
      border: 1px solid color-mix(in srgb, var(--ms-ink) 17%, transparent);
      backdrop-filter: blur(14px) saturate(1.35);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / .07), 0 6px 22px rgb(0 0 0 / .17);
      transition: opacity 260ms ease, color 110ms ease, background-color 140ms ease,
        border-color 140ms ease, box-shadow 200ms ease, scale 90ms ease;
    }
    /* A finger leaves no hover behind it. */
    @media (hover: hover) {
      .ms-chip:is(button):hover, .ms-cue[data-hot] .ms-chip:not(.ms-extra, .ms-stops) {
        color: var(--ms-ink); border-color: var(--ms-accent);
        background: color-mix(in srgb, var(--ms-accent-subtle) 88%, transparent);
      }
    }
    .ms-chip:is(button):active { scale: .965; }
    .ms-chip[aria-disabled="true"] { cursor: default; color: var(--ms-ink-muted); border-color: var(--ms-hairline); }
    .ms-beacon { flex: none; position: relative; inline-size: 7px; block-size: 7px; border-radius: 50%; color: var(--ms-accent); background: currentColor; }
    .ms-beacon::after { content: ""; position: absolute; inset: 0; border-radius: 50%; background: currentColor; opacity: 0; }
    .ms-cue[data-used] .ms-beacon { color: color-mix(in srgb, var(--ms-accent) 45%, var(--ms-ink-muted)); }
    .ms-extra { padding-inline: 12px; font-weight: 550; color: var(--ms-ink-muted); }
    .ms-cue, .ms-cue > * { position: absolute; inset: 0 auto auto 0; }
    .ms-cue { z-index: 1; }
    .ms-card { display: flex; gap: 6px; inline-size: max-content; will-change: transform; }
    .ms-leader, .ms-tip { transition: opacity 260ms ease; }
    /* One pixel long and drawn out by its transform, so moving it never lays the page out. */
    .ms-leader {
      inline-size: 1px; block-size: 1px; margin-block-start: -.5px; transform-origin: 0 50%;
      background: color-mix(in srgb, var(--ms-ink) 52%, transparent);
    }
    .ms-tip::after {
      content: ""; position: absolute; inset: -4px; border-radius: 50%; inline-size: 8px; block-size: 8px;
      background: var(--ms-canvas); border: 2px solid var(--ms-accent);
      box-shadow: 0 0 0 1px color-mix(in srgb, var(--ms-canvas) 55%, transparent);
    }
    .ms-cues:not([data-near]) .ms-cue :is(.ms-chip, .ms-leader, .ms-tip), .ms-cue[data-away] > :is(.ms-leader, .ms-tip) { opacity: 0; visibility: hidden; }
    .ms-cues[data-near] .ms-cue .ms-chip { pointer-events: auto; }
    .ms-cue:is([data-cue="socket"], [data-cue="dial"]) .ms-card { flex-direction: column; align-items: start; }
    .ms-stops { display: flex; padding: 0 4px; gap: 0; }
    .ms-stops button {
      position: relative;      min-block-size: 34px; padding-inline: 10px; border-radius: 99px; font: 550 12.5px/1 var(--ms-font);
      color: var(--ms-ink-muted);
    }
    .ms-stops button + button::before {
      content: "·"; position: absolute; inset-inline-start: -2px; color: var(--ms-ink-muted); pointer-events: none;
    }
    .ms-stops button[aria-pressed="true"] { color: var(--ms-accent); font-weight: 650; }

    /* The machine's latest commit, and the way in to the source it is running. */
    .ms-live-panel {
      position: relative;
      inline-size: 100%; padding: 0; overflow: hidden; text-align: start;
      border-radius: var(--ms-inner);
      background: linear-gradient(
        180deg,
        color-mix(in srgb, var(--ms-accent-subtle) 58%, var(--ms-surface)),
        var(--ms-surface) 56%
      );
      border: 1px solid color-mix(in srgb, var(--ms-accent) 34%, var(--ms-hairline));
      box-shadow:
        inset 0 1px 0 rgb(255 255 255 / .08),
        var(--ms-key-shadow),
        0 6px 18px -8px color-mix(in srgb, var(--ms-accent) 26%, transparent);
      transition: color 110ms ease, background-color 140ms ease, border-color 140ms ease,
        box-shadow 180ms ease, transform 90ms ease;
    }
    .ms-live:focus-visible, .ms-excerpt pre:focus-visible { outline-offset: -3px; }
    .ms-live::after { content: ""; position: absolute; inset: 0; }
    .ms-live {
      display: flex; inline-size: 100%; border: 0; align-items: center; gap: 9px; min-block-size: 36px; padding: 7px 13px;
    }
    .ms-live .ms-beacon {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ms-accent) 18%, transparent);
    }
    .ms-invite {
      margin-inline-end: auto; font: 600 13px/1.2 var(--ms-font); letter-spacing: -.012em;
      color: var(--ms-accent);
    }
    .ms-arrow {
      font: 600 13px/1 var(--ms-font); color: var(--ms-accent);
      transition: translate 160ms ease;
    }
    .ms-latest {
      display: block; inline-size: 100%; padding: 6px 13px 7px;
      border-block-start: 1px solid color-mix(in srgb, var(--ms-hairline) 78%, transparent);
      background: color-mix(in srgb, var(--ms-well) 78%, transparent);
      white-space: pre; overflow: hidden; text-overflow: ellipsis;
      font: 450 11.5px/1.35 var(--ms-mono); letter-spacing: -.01em; color: var(--ms-ink-muted);
    }
    @media (hover: hover) {
      .ms-live-panel:has(.ms-live:hover) {
        border-color: var(--ms-accent);
        background: linear-gradient(
          180deg,
          color-mix(in srgb, var(--ms-accent-subtle) 85%, var(--ms-surface)),
          var(--ms-surface) 60%
        );
        box-shadow:
          inset 0 1px 0 rgb(255 255 255 / .1),
          0 0 0 3px color-mix(in srgb, var(--ms-accent) 12%, transparent),
          0 8px 22px -8px color-mix(in srgb, var(--ms-accent) 34%, transparent);
      }
      .ms-live:hover .ms-arrow { translate: 3px 0; }
    }
    .ms-live-panel:has(.ms-live:active) { transform: translateY(1px); }
    .ms-live-panel:has(.ms-live[aria-expanded="true"]) {
      border-color: var(--ms-accent);
      box-shadow:
        inset 0 1px 0 rgb(255 255 255 / .1),
        0 0 0 3px color-mix(in srgb, var(--ms-accent) 14%, transparent);
    }
    .ms-live[aria-expanded="true"] .ms-arrow { display: none; }

    .ms-side {
      display: flex; flex-direction: column; justify-content: center; align-items: start; gap: 14px;
      padding-inline: var(--edge) clamp(16px, 3vw, 44px); padding-block: 16px; min-block-size: 0;
    }
    .ms-side > * { max-inline-size: 100%; }
    .ms-side h2 {
      font-size: clamp(24px, 2.25vw, 35px); line-height: 1.12; letter-spacing: -.035em; text-wrap: balance;
    }
    .ms-side p { font-size: 15px; line-height: 1.5; color: var(--ms-ink-muted); max-inline-size: 52ch; text-wrap: pretty; }
    .ms-code-card {
      inline-size: 100%; min-block-size: 0; display: flex; flex-direction: column; overflow: hidden;
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); background: var(--ms-code-bg);
    }
    .ms-code-card .ms-excerpt { border: 0; border-radius: 0; background: transparent; }
    .ms-code-card .ms-excerpt figcaption { display: none; }
    .ms-code-tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 0;
      border-block-end: 1px solid var(--ms-hairline); background: var(--ms-surface);
    }
    .ms-code-tabs button {
      display: flex; align-items: baseline; justify-content: flex-start; gap: 8px;
      min-block-size: 38px; padding: 6px 14px; border: 0; border-radius: 0;
      border-block-end: 2px solid transparent; background: transparent; color: var(--ms-ink-muted);
      font: 550 12.5px/1.2 var(--ms-font);
    }
    .ms-code-tabs button + button { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-code-tabs button strong { font-weight: 640; color: inherit; }
    .ms-code-tabs button span {
      font: 450 11.5px/1 var(--ms-mono); color: var(--ms-ink-muted); overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap;
    }
    .ms-code-tabs button[aria-pressed="true"] {
      color: var(--ms-accent); border-block-end-color: var(--ms-accent);
      background: color-mix(in srgb, var(--ms-accent-subtle) 65%, var(--ms-code-bg));
    }
    .ms-code-tabs button[aria-pressed="true"] span { color: var(--ms-ink-muted); }
    .ms-readout {
      display: flex; flex: none; flex-wrap: wrap; gap: 6px 26px; font: 450 13px/1.45 var(--ms-mono);
      min-block-size: 38px;
    }
    .ms-readout dt { color: var(--ms-ink-muted); font-size: 12px; }
    .ms-readout dd { min-inline-size: 9ch; }
    .ms-lane-dot {
      flex: none; inline-size: 6px; block-size: 6px; border-radius: 50%;
      background: color-mix(in srgb, var(--ms-ink-muted) 42%, transparent);
      transition: background-color 140ms ease, box-shadow 140ms ease;
    }
    .ms-lane-tag[data-grant] .ms-lane-dot {
      background: var(--ms-accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ms-accent) 24%, transparent);
    }
    .ms-lanes {
      position: absolute; inset: 0; pointer-events: none; z-index: 0;
      transition: opacity 260ms ease;
    }
    .ms-cues:not([data-near]) .ms-lanes { opacity: 0; }
    .ms-lane-tag {
      position: absolute; inset: 0 auto auto 0; display: inline-flex; align-items: center; gap: 5px;
      padding: 3px 8px 3px 7px; border-radius: 99px; white-space: nowrap; will-change: transform;
      font: 550 11.5px/1.2 var(--ms-mono); color: var(--ms-ink-muted);
      background: color-mix(in srgb, var(--ms-surface) 82%, transparent);
      border: 1px solid color-mix(in srgb, var(--ms-ink) 14%, transparent);
      backdrop-filter: blur(10px) saturate(1.25);
      box-shadow: 0 4px 14px rgb(0 0 0 / .14);
      transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
    }
    .ms-lane-tag strong { color: var(--ms-ink); font-weight: 650; }
    .ms-lane-tag[data-grant] {
      border-color: var(--ms-accent);
      background: color-mix(in srgb, var(--ms-accent-subtle) 92%, transparent);
      color: var(--ms-accent);
    }
    .ms-lane-tag[data-grant] strong { color: var(--ms-accent); }
    /* The machine moves behind these on every frame, and a phone would have to read it back and blur
       it each time. There the glass is a little fuller instead. */
    @media (pointer: coarse), (max-width: 760px) {
      .ms-chip, .ms-lane-tag { backdrop-filter: none; background: color-mix(in srgb, var(--ms-surface) 97%, transparent); }
      .ms-lane-tag[data-grant] { background: color-mix(in srgb, var(--ms-accent-subtle) 96%, transparent); }
    }
    .ms-excerpt {
      inline-size: 100%; min-block-size: 0; display: flex; flex-direction: column; overflow: hidden;
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); background: var(--ms-code-bg);
    }
    .ms-excerpt[hidden] { display: none; }
    .ms-excerpt figcaption {
      font: 450 12px/1 var(--ms-mono); color: var(--ms-ink-muted); padding: 10px 14px;
      border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-excerpt pre { overflow: auto; position: relative; padding-block: 8px; min-block-size: 90px; max-block-size: 40svh; scrollbar-width: thin; }
    /* Two excerpts share this place. Neither may move the column. */
    .ms-floor[data-floor="1"] .ms-excerpt pre { block-size: min(40svh, 362px); }
    /* The press lights this one several times a stroke. Where it can stand whole, it never scrolls. */
    @media (min-width: 761px) and (min-height: 641px) {
      .ms-floor[data-floor="3"] .ms-excerpt pre { max-block-size: none; }
      .ms-floor[data-floor="3"] .ms-row { line-height: 1.5; }
    }
    .ms-passage { display: block; border-inline-start: 2px solid transparent; padding-inline: 12px; }
    .ms-row {
      display: block; white-space: pre-wrap; overflow-wrap: break-word;
      font: 450 12px/1.6 var(--ms-mono); padding-inline-start: 4ch; text-indent: -4ch;
    }
    .ms-passage[data-lit] { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="keyword"] { color: var(--ms-syn-keyword); font-weight: 590; }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="type"] { color: var(--ms-syn-type); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="string"] { color: var(--ms-syn-string); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="number"] { color: var(--ms-syn-number); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="comment"] { color: var(--ms-syn-comment); font-style: italic; }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="punct"] { color: var(--ms-syn-punct); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="operator"] { color: var(--ms-syn-operator); }
    :is(.ms-machine, .ms-host, .ms-types) :is(.ms-row, .ms-drawer pre, .ms-verdict pre) [data-token="fn"] { color: var(--ms-syn-fn); }

    .ms-verdict {
      position: absolute; inset: auto clamp(14px, 3vw, 44px) clamp(14px, 4svh, 40px) auto;
      inline-size: min(430px, 88%); padding: 12px 14px;
      background: var(--ms-surface); border: 1px solid var(--ms-error); border-radius: var(--ms-inner);
      box-shadow: var(--ms-shadow); font: 450 12px/1.6 var(--ms-mono);
    }
    .ms-verdict strong { display: block; color: var(--ms-error); font-size: 13px; font-weight: 600; }
    .ms-verdict pre { white-space: pre-wrap; margin-block: 8px; }
    .ms-verdict u { text-decoration: underline wavy var(--ms-error); text-underline-offset: 4px; }
    .ms-verdict p { color: var(--ms-ink-muted); overflow-wrap: anywhere; }

    .ms-drawer {
      position: absolute; inset: 0 0 auto auto; block-size: 100%; max-block-size: var(--stage); inline-size: min(560px, 44%); z-index: 2;
      display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; visibility: hidden; translate: 100% 0;
      background: var(--ms-surface); border-inline-start: 1px solid var(--ms-hairline); box-shadow: var(--ms-shadow);
      transition: translate 240ms ease, visibility 0s 240ms;
    }
    .ms-drawer-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 12px 8px 16px; border-block-end: 1px solid var(--ms-hairline);
      background: var(--ms-well);
    }
    .ms-drawer-title {
      display: flex; align-items: center; gap: 8px; min-inline-size: 0;
      font: 500 12px/1.2 var(--ms-mono); color: var(--ms-ink);
    }
    .ms-drawer-title strong { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ms-drawer-dot {
      flex: none; inline-size: 7px; block-size: 7px; border-radius: 50%;
      background: var(--ms-accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ms-accent) 22%, transparent);
    }
    .ms-machine[data-drawer-paused="true"] .ms-drawer-dot {
      background: var(--ms-warn);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ms-warn) 22%, transparent);
    }
    .ms-drawer-status {
      padding: 2px 7px; border-radius: 99px; font: 550 11px/1.3 var(--ms-mono);
      color: var(--ms-accent); background: var(--ms-accent-subtle); white-space: nowrap;
    }
    .ms-machine[data-drawer-paused="true"] .ms-drawer-status {
      color: var(--ms-warn); background: var(--ms-warn-soft);
    }
    .ms-drawer-actions { display: flex; align-items: center; gap: 6px; flex: none; }
    .ms-drawer-btn {
      min-block-size: 28px; padding: 3px 10px; border-radius: var(--ms-key);
      border: 1px solid var(--ms-hairline); background: var(--ms-surface); color: var(--ms-ink);
      font: 550 12px/1.2 var(--ms-font);
    }
    .ms-drawer-btn:hover { border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .ms-drawer-btn[aria-pressed="true"] {
      border-color: var(--ms-warn); color: var(--ms-warn); background: var(--ms-warn-soft);
    }
    .ms-drawer-close { min-inline-size: 28px; padding-inline: 0; font-size: 16px; line-height: 1; color: var(--ms-ink-muted); }
    /* A closed drawer still holds the whole chart. The browser skips it there, and its code does not
       inherit from the drawer, so opening one restyles a few elements and not thousands. */
    @supports (content-visibility: hidden) {
      .ms-drawer pre { content-visibility: hidden; transition: content-visibility 0s 240ms allow-discrete; }
      .ms-drawer code { visibility: visible; }
      .ms-machine[data-drawer="open"] .ms-drawer pre { content-visibility: visible; transition-delay: 0s; }
    }
    .ms-machine[data-drawer="open"] .ms-drawer { visibility: visible; translate: 0 0; transition: translate 240ms ease; }
    .ms-machine[data-drawer="open"] .ms-hero .ms-strip {
      margin-inline-end: min(560px, 44%);
      padding-inline:
        max(clamp(16px, 2.4vw, 36px), calc((100% - min(560px, 44%) - var(--ms-page)) / 2))
        max(clamp(16px, 2vw, 28px), calc((100% - min(560px, 44%) - var(--ms-page)) / 2));
    }
    .ms-machine[data-drawer="open"] .ms-hero .ms-window { margin-inline-end: min(560px, 44%); }
    .ms-drawer dl {
      display: grid; grid-template-columns: auto 1fr auto 1fr; gap: 2px 12px; padding: 14px 16px;
      font: 450 12px/1.6 var(--ms-mono); border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-drawer dt { color: var(--ms-ink-muted); }
    .ms-drawer dd { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ms-drawer small { font-size: 12px; margin-inline-start: 8px; color: var(--ms-ink-muted); }
    .ms-drawer pre { overflow: auto; position: relative; padding-block: 8px; font: 450 12px/1.6 var(--ms-mono); scrollbar-width: thin; }
    .ms-drawer .l { display: block; white-space: pre; min-block-size: 1.6em; padding-inline: 14px; border-inline-start: 2px solid transparent; inline-size: max-content; min-inline-size: 100%; }
    .ms-drawer .l.on { border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .ms-drawer .l.new { background: var(--ms-accent-soft); }
    .ms-drawer ol { list-style: none; padding: 10px 16px; font: 450 12px/1.6 var(--ms-mono); border-block-start: 1px solid var(--ms-hairline); min-block-size: 136px; }
    .ms-drawer li { display: grid; grid-template-columns: 5ch 16ch minmax(0, 1fr); gap: 8px; }
    .ms-drawer li span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ms-drawer .fault { color: var(--ms-error); }

    /* Without the sticky camera, each floor is an ordinary block with its own drawing. */
    .ms-machine[data-renderer="svg"] {
      > .ms-stage { display: none; }
      .ms-floor { block-size: auto; background: var(--ms-canvas); }
      .ms-pin { position: relative; inset-block-start: 0; block-size: auto; min-block-size: min(var(--stage), 860px); }
      .ms-window > svg { inline-size: 100%; block-size: 100%; max-block-size: 720px; margin: auto; }
      .ms-window { min-block-size: 320px; padding: 12px; display: grid; }
      .ms-cues { position: relative; inset-block-start: 0; z-index: 1; }
      [data-cue="dial"] .ms-card { align-items: end; }
    }
    @container hero-strip (max-width: 960px) {
      .ms-strip-inner { gap: clamp(16px, 3cqi, 32px); }
      .ms-hero h1 { font-size: clamp(29px, 4.6cqi, 46px); }
      .ms-lede p { font-size: 14.5px; }
      .ms-hero-actions { inline-size: clamp(292px, 35cqi, 316px); }
      .ms-hero-actions .ms-button { padding-inline: 13px; font-size: 13.5px; }
    }
    @container hero-strip (max-width: 620px) {
      .ms-strip-inner { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .ms-hero h1 { font-size: clamp(28px, 6.2cqi, 38px); }
      .ms-lede p { margin-block-start: 6px; font-size: 14px; line-height: 1.45; }
      .ms-hero-actions { inline-size: min(100%, 360px); }
    }
    @media (max-width: 1180px) and (min-width: 761px) {
      .ms-hero h1 { font-size: 38px; }
    }
    @media (max-width: 960px) {
      .ms-lanes { display: none; }
    }
    @media (max-width: 760px) {
      .ms-floor { block-size: calc(var(--stage) * 1.4); }
      .ms-floor[data-floor="3"] { block-size: calc(var(--stage) * 1.2); }
      .ms-hero { block-size: calc(var(--stage) * 1.08); }
      .ms-strip { padding: 14px var(--ms-gutter) 0; }
      .ms-strip-inner { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .ms-hero h1 { font-size: clamp(31px, 8.9vw, 44px); }
      .ms-lede p { margin-block-start: 8px; font-size: 14px; line-height: 1.45; }
      .ms-hero-actions { inline-size: 100%; }
      .ms-hero-actions .ms-button, .ms-install { min-block-size: 44px; }
      .ms-chip { min-block-size: 44px; }
      .ms-stops button { min-block-size: 42px; }
      .ms-live { min-block-size: 38px; }
      .ms-cue[data-away] .ms-extra { display: none; }
      .ms-floor:not(.ms-hero) .ms-pin { grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); }
      .ms-stage::after { content: none; }
      .ms-window { order: -1; }
      .ms-hero .ms-window { order: 0; }
      .ms-side {
        gap: 10px; padding: 14px var(--ms-gutter) 14px; justify-content: start; pointer-events: auto;
        background: var(--ms-canvas); border-block-start: 1px solid var(--ms-hairline);
        transition: background-color 420ms ease;
      }
      .ms-side h2 { font-size: 21px; line-height: 1.16; }
      .ms-side p { font-size: 13.5px; line-height: 1.45; }
      .ms-code-tabs button { min-block-size: 40px; padding: 6px 10px; font-size: 12.5px; }
      .ms-code-tabs button span { display: none; }
      .ms-readout { justify-content: space-between; gap: 4px 12px; inline-size: 100%; font-size: 12px; }
      .ms-readout dd { min-inline-size: 0; }
      .ms-excerpt figcaption { display: none; }
      .ms-excerpt pre { max-block-size: 118px; min-block-size: 0; }
      .ms-row { font-size: 11.5px; line-height: 1.55; }
      .ms-verdict { inset: auto 10px 10px; inline-size: auto; padding: 9px 11px; font-size: 11.5px; line-height: 1.45; }
      .ms-verdict pre { margin-block: 4px 0; }
      .ms-verdict p, .ms-machine[data-shown="nest"] .ms-verdict { display: none; }
      .ms-machine[data-drawer="open"] { z-index: 9; }
      .ms-drawer {
        position: fixed; inset: auto 0 0 0; z-index: 20; translate: 0 100%;
        inline-size: 100%; block-size: max(420px, 48svh);
        padding-block-end: env(safe-area-inset-bottom, 0px);
        grid-template-rows: auto auto 1fr auto; overflow: auto;
        border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline);
        box-shadow: 0 -8px 28px rgb(0 0 0 / .16);
      }
      .ms-drawer, .ms-drawer pre { overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
      .ms-drawer-head { padding: 6px 12px; }
      .ms-drawer-btn { min-block-size: 40px; }
      .ms-drawer-close { min-inline-size: 40px; }
      .ms-drawer dl, .ms-drawer ol { padding: 6px 12px; font-size: 11px; line-height: 1.45; }
      .ms-drawer dl { grid-template-columns: auto minmax(14ch, 1fr) auto minmax(0, 1fr); gap: 2px 10px; }
      .ms-drawer small { display: none; }
      .ms-drawer pre { min-block-size: 140px; font-size: 11.5px; line-height: 1.55; }
      .ms-drawer .l { min-block-size: 1.55em; }
      /* Keep the code pane still while the first three commits arrive. */
      .ms-drawer ol { display: grid; grid-template-rows: repeat(3, 1lh); min-block-size: 0; }
      .ms-drawer li { grid-template-columns: 4ch minmax(0, 11ch) minmax(0, 1fr); gap: 6px; }
      .ms-drawer li:nth-child(n + 4) { display: none; }
      .ms-machine[data-drawer="open"] .ms-hero .ms-strip { margin-inline-end: 0; padding-inline: var(--ms-gutter); }
      .ms-machine[data-drawer="open"] .ms-hero .ms-window { margin-inline-end: 0; }
      .ms-machine[data-drawer="open"] .ms-latest { display: none; }
      .ms-machine[data-drawer="open"] [data-cues="0"] { visibility: hidden; }
    }
    /* A short screen cannot hold a whole floor, so its text scrolls with the page. */
    @media (max-height: 640px), (max-width: 760px) and (max-height: 780px) {
      .ms-pin { position: relative; inset-block-start: 0; min-block-size: var(--stage); block-size: auto; }
      .ms-floor { block-size: auto; min-block-size: calc(var(--stage) * 1.4); }
      .ms-hero .ms-window { min-block-size: 300px; }
      .ms-window { min-block-size: 260px; }
    }
    @media (max-width: 760px) and (max-height: 780px) {
      /* Room for the verdict under the instructions. */
      .ms-floor:not(.ms-hero) .ms-window { min-block-size: 350px; }
      .ms-hero .ms-window { min-block-size: 250px; }
      /* On short phones the sheet covers the toggle and has its own close button. */
      .ms-drawer { block-size: clamp(420px, 76svh, 450px); }
    }
    @media (prefers-reduced-motion: reduce) {
      .ms-floor { block-size: auto; }
    }
    /* With the lamps out, the switch is the one thing left alight. */
    .ms-machine[data-dark] [data-cue="power"] .ms-chip {
      border-color: var(--ms-accent);
      box-shadow: 0 0 0 5px color-mix(in srgb, var(--ms-accent) 14%, transparent), 0 0 44px color-mix(in srgb, var(--ms-accent) 46%, transparent);
    }
    @media (forced-colors: active) {
      .ms-chip, .ms-live-panel { border-color: ButtonText; background: Canvas; }
      .ms-stops button[aria-pressed="true"] { text-decoration: underline 2px; }
      .ms-passage[data-lit] { border-color: Highlight; }
    }
  }
}
`
