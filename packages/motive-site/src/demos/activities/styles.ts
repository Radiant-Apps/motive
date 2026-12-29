export const styles = `
@layer site-components {
  @scope ([data-lesson="side-effects/activities-and-invoke"]) {
    .ms-lesson-prose .ms-prose > section { max-inline-size: 60rem; }
    .ms-lesson-prose .ms-prose :is(figure, .ms-source-fold) { max-inline-size: 54rem; }
    .ms-prose .ms-table-scroll :is(th,td,.ms-inline-code) {
      overflow-wrap: normal; word-break: normal; hyphens: none;
    }
    .ms-lesson-prose .ms-prose .ms-table-scroll table { table-layout: auto; }
    .ms-lesson-prose .ms-prose > section > p { text-wrap: pretty; }
    .ms-lesson-prose .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
    .ms-lesson-prose .ms-prose :is(li,p) .ms-inline-code { box-decoration-break: slice; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-source, .ai-snippet .ms-source {
      white-space: pre; overflow-wrap: normal; font-variant-ligatures: none;
    }
    .ai-panel {
      --pad: clamp(12px, 2.1vw, 22px);
      margin-block: 22px 28px; background: var(--ms-surface);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      box-shadow: var(--ms-shadow); overflow: clip; font-size: 14px; line-height: 1.45;
      container: activity / inline-size; text-wrap: wrap; font-variant-numeric: tabular-nums;
    }
    .ai-panel :is(.ai-code,.ai-snippet,.ai-inset,.ai-split,.ai-cartridge,.ai-ledger,.ai-tile,.ai-plug) { min-width: 0; }
    .ai-panel > .ai-row {
      padding: 12px var(--pad); border-block-end: 1px solid var(--ms-hairline);
    }
    .ai-panel > .ai-row > strong { font-size: 16px; }
    .ai-panel > .ai-row > a { color: var(--ms-accent); white-space: nowrap; font-weight: 550; padding-block: 6px; }
    .ai-panel > .ai-row > .ai-actions { margin-inline-start: auto; }
    .ai-row, .ai-actions, .ai-modes, .ai-check, .ai-seam, .ai-pin {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    }
    .ai-row { justify-content: space-between; gap: 10px; }
    .ai-inset, .ai-cartridge, .ai-code { padding: 16px var(--pad); display: grid; gap: 14px; }
    .ai-label, .ai-panel small, .ai-key, .ai-socket-state {
      color: var(--ms-ink-muted); font: 500 13px/1.45 var(--ms-font);
    }
    .ai-label { font-weight: 605; }
    .ai-panel button {
      display: inline-flex; justify-content: center; align-items: center;
      border: 1px solid var(--ms-border); border-radius: 7px; min-block-size: 36px;
      padding: 6px 12px; line-height: 1.25; text-wrap: balance; scroll-margin-block: 84px 28px;
    }
    .ai-panel button:disabled { border-color: var(--ms-hairline); background: var(--ms-well); }
    .ai-panel button:enabled:is([data-command="submit"],[data-command="finish"],[data-command="run"],[data-command="late"],[data-command="resolve"],[data-command="update"]) {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor;
    }
    .ai-panel button[data-command="cancel"]:enabled { color: var(--ms-error); border-color: currentColor; }
    .ai-panel button:hover:enabled:not([aria-pressed="true"]) {
      box-shadow: inset 0 0 0 1px currentColor; border-color: currentColor;
    }
    .ai-panel button:active:enabled { transform: translateY(1px); }
    .ai-modes {
      display: grid; max-width: 100%; grid-auto-flow: column; align-items: stretch;
      padding: 3px; gap: 2px; border-radius: 10px; border: 1px solid var(--ms-border); background: var(--ms-well);
    }
    .ai-modes button {
      border: none; min-block-size: 32px; padding: 5px 10px; border-radius: 6px;
      display: grid; grid-template-columns: auto; place-content: center; gap: 0;
    }
    .ai-modes button::before {
      content: "✓ " attr(data-label) / ""; visibility: hidden; grid-area: 1 / 1; font-weight: 650;
    }
    .ai-modes button > span {
      display: inline-flex; align-items: center; justify-content: center; gap: 4px; grid-area: 1 / 1;
    }
    .ai-modes button[aria-pressed="true"] { color: var(--ms-on-accent); background: var(--ms-accent); font-weight: 650; }
    .ai-modes button:hover:enabled:not([aria-pressed="true"]) { background: var(--ms-accent-subtle); color: var(--ms-accent); box-shadow: none; }
    .ai-route {
      display: grid; grid-template-columns: minmax(64px,.7fr) minmax(16px,1fr) minmax(176px,1.4fr) 1.8fr;
      align-items: center; padding: 14px clamp(12px, 4cqi, 42px);
      background: radial-gradient(var(--ms-hairline) .8px, transparent 1px) 0 0/13px 13px, var(--ms-well);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
    }
    .ai-node {
      position: relative; text-align: center; border: 1px solid var(--ms-border); border-radius: 8px;
      padding: 6px; color: var(--ms-ink-muted); background: var(--ms-surface-raised); font: 500 13px/1.35 var(--ms-mono);
    }
    .ai-node[data-current] {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor;
      box-shadow: inset 0 0 0 1px currentColor, 0 2px 8px color-mix(in oklch,var(--ms-accent) 12%,transparent);
    }
    .ai-node[data-current] > strong::before { content: "● " / ""; font-size: 11px; }
    .ai-lead, .ai-branches .ai-node::before {
      display: block; block-size: 1px; background-color: var(--ms-border);
    }
    .ai-branches { --wire: clamp(18px,9cqi,92px); display: grid; position: relative; gap: 5px; padding-inline-start: var(--wire); }
    .ai-branches::before, .ai-branches::after, .ai-branches .ai-node::before {
      position: absolute; content: ""; inset-inline-start: calc(var(--wire) * -.5 - 1px); inline-size: calc(var(--wire) * .5); top: 50%;
    }
    .ai-branches::before { left: 0; border-block-start: 1px solid var(--ms-border); }
    .ai-branches::after { left: calc(var(--wire) * .5); top: 16px; bottom: 16px; border-inline-start: 1px solid var(--ms-border); }
    .ai-branches .ai-node[data-current]::before { background: var(--ms-accent); block-size: 2px; }
    .ai-socket {
      margin-block-start: 6px; padding: 8px 5px; display: grid; gap: 6px; justify-items: center;
      background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: 5px; color: var(--ms-ink-muted);
      box-shadow: inset 0 2px 4px #0001;
    }
    .ai-socket > span:first-child { color: var(--ms-ink); font-weight: 550; }
    .ai-ref, .ai-badge, .ai-gate, .ai-stale {
      border: 1px solid currentColor; border-radius: 6px; font: 600 13px/1.3 var(--ms-mono); padding: 3px 7px;
    }
    .ai-panel :is(.ai-ref,.ai-badge,.ai-gate,.ai-stale,.ai-packet,.ai-socket-state,.ai-wires code) { white-space: nowrap; }
    .ai-badge { background: var(--ms-surface); color: var(--ms-ink-muted); }
    [data-tone="odd"] { --ref: var(--ms-accent); --ref-bg: var(--ms-accent-subtle); }
    [data-tone="even"] { --ref: var(--ms-warn); --ref-bg: var(--ms-warn-soft); }
    .ai-ref, .ai-gate[data-tone] { color: var(--ref); background: var(--ref-bg); }
    .ai-meter { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 10px; }
    .ai-rail { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(95px,100%),1fr)); gap: 6px; }
    .ai-rail button { gap: 5px; border-color: var(--ms-hairline); padding: 5px; min-block-size: 32px; }
    .ai-rail button[aria-current] { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor; }
    .ai-panel input { accent-color: var(--ms-accent); min-block-size: 26px; cursor: pointer; }
    .ai-panel button[data-command="pause"] { min-inline-size: 6em; }
    .ai-seam {
      position: relative; display: grid; grid-template-columns: 1fr auto 1fr; justify-items: center;
      padding: 9px var(--pad); border-block: 1px solid var(--ms-hairline); background: var(--ms-well);
    }
    .ai-seam > .ai-label { justify-self: start; }
    .ai-gate { position: relative; background: var(--ms-surface); color: var(--ms-ink-muted); padding: 6px 14px; }
    .ai-socket-state[data-open], .ai-status[data-valid="true"], .ai-pin[data-live="true"] { color: var(--ms-ok); }
    .ai-packet, .ai-rebound, .ai-stale { justify-self: end; color: var(--ms-accent); font: 600 13px/1.5 var(--ms-mono); }
    .ai-stale { color: var(--ms-error); background: var(--ms-error-soft); }
    .ai-rebound { position: absolute; left: 50%; top: calc(50% + 19px); opacity: 0; color: var(--ms-error); }
    .ai-seam:has(.ai-packet) .ai-gate::after {
      position: absolute; content: ""; left: calc(50% - 5px); top: calc(50% - 5px);
      border-radius: 3px; width: 10px; height: 10px; background: var(--ms-accent);
      box-shadow: 0 0 8px var(--ms-accent); opacity: 0;
    }
    .ai-track {
      display: flex; position: relative; align-items: center; block-size: 14px; border-radius: 4px;
      background: repeating-linear-gradient(90deg,var(--ms-hairline) 0 1px,transparent 1px 12px),var(--ms-well);
      border: 1px solid var(--ms-hairline);
    }
    .ai-track span {
      width: var(--progress); height: 100%; border-radius: 3px;
      background: repeating-linear-gradient(120deg, transparent 0 9px, #ffffff2b 9px 12px),var(--ref);
    }
    .ai-track b { position: absolute; left: clamp(8px,var(--progress),100% - 8px); color: var(--ms-error); transform: translateX(-50%); font-size: 22px; }
    .ai-key, .ai-ledger code { font-size: 12px; overflow-wrap: anywhere; }
    .ai-key { display: flex; gap: 4px 10px; flex-wrap: wrap; }
    .ai-key code { color: var(--ms-ink); }
    .ai-ghost { display: grid; gap: 8px; padding-block: 5px; color: var(--ms-error); }
    .ai-ghost[data-settled], .ai-ghost[data-settled] .ai-track b { color: var(--ms-ink-muted); }
    .ai-ghost[data-settled] [data-tone] { --ref: var(--ms-ink-muted); --ref-bg: var(--ms-well); }
    .ai-status { font-size: 14px; text-wrap: pretty; }
    .ai-status[data-valid="false"] { color: var(--ms-error); }
    .ai-code { background: var(--ms-code-bg); border-block-start: 1px solid var(--ms-hairline); gap: 8px; }
    .ai-code summary { width: fit-content; padding-block: 5px; font-weight: 550; color: var(--ms-accent); }
    .ai-code[data-initial] { display: flex; flex-wrap: wrap; justify-content: space-between; padding-block: 9px; }
    .ai-code[data-initial] details[open] { flex: 1 0 100%; }
    .ai-code details { min-width: 0; }
    .ai-panel pre {
      overflow-x: auto; white-space: pre; font-variant-ligatures: none; overscroll-behavior-inline: contain;
    }
    .ai-json {
      max-block-size: 18lh; padding-block-end: 2lh; font: 400 12px/18px var(--ms-mono);
      overflow-y: auto; mask-image: linear-gradient(black calc(100% - 1.5lh), transparent);
    }
    .ai-snippet {
      font: 400 13px/1.55 var(--ms-mono); background: var(--ms-code-bg);
      padding-block: 8px; border-radius: 5px;
    }
    .ai-snippet .ms-source { display: block; width: max-content; min-width: 100%; }
    .ai-snippet .ms-source > span { display: block; border-inline-start: 2px solid transparent; padding-inline: 10px; }
    .ai-snippet [data-mark="focus"] { color: var(--ms-ink); background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
    .ai-snippet [data-mark="error"] { text-decoration: wavy underline var(--ms-error); text-underline-offset: 3px; padding-block-end: 6px; }
    .ai-plug, .ai-split, .ai-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .ai-plug { grid-template-columns: minmax(205px, .7fr) 2fr; gap: 0; }
    .ai-machine, .ai-tile {
      display: grid; gap: 9px; padding: var(--pad); background: var(--ms-well); align-content: center;
    }
    .ai-machine { min-width: 0; border-inline-end: 1px solid var(--ms-hairline); }
    .ai-cartridge > div > code { font-size: 13px; }
    .ai-pin { margin-block-start: 4px; font-size: 13px; flex-wrap: nowrap; align-items: baseline; overflow-wrap: normal; }
    .ai-pin::before { content: ""; flex: none; width: 8px; height: 8px; background: currentColor; border-radius: 50%; }
    .ai-check { width: fit-content; cursor: pointer; }
    .ai-check input { width: 18px; margin: 0; }
    .ai-ledger { display: grid; gap: 12px; border-inline-start: 2px dashed var(--ms-warn); padding-inline-start: 10px; }
    .ai-ledger[data-same="true"] { border-inline-start: 2px solid var(--ms-ok); }
    .ai-ledger code { display: block; }
    .ai-split { align-items: center; grid-template-columns: 1.4fr minmax(240px,1fr); }
    .ai-tile { position: relative; justify-items: start; border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); padding: 14px; }
    .ai-tile .ai-snippet { width: 100%; min-height: calc(2lh + 16px); background: var(--ms-surface); }
    .ai-wires { display: grid; grid-template-columns: auto 64px auto; justify-content: center; align-items: center; }
    .ai-wires code { font-size: 13px; border: 1px solid var(--ms-border); border-radius: 5px; padding: 5px 8px; }
    .ai-wires > div { display: grid; gap: 8px; }
    .ai-wires[data-fixed="false"] > div code:last-child { color: var(--ms-error); border-color: currentColor; }
    .ai-wires svg { width: 100%; height: 74px; fill: none; stroke: var(--ms-error); stroke-width: 2; }
    .ai-wires[data-fixed="true"] svg, .ai-wires .ai-valid { stroke: var(--ms-ok); }
    .ai-loop { position: absolute; right: 18px; bottom: 24px; width: 50px; stroke: var(--ms-accent); fill: none; stroke-width: 2; }
    @container activity (min-width: 780px) {
      .ai-route { grid-template-columns: 1fr 1fr 2fr 2fr; }
      .ai-socket { grid-template-columns: auto auto; align-items: center; }
      .ai-socket code { grid-column: 1 / -1; }
    }
    @container activity (max-width: 768px) {
      .ai-plug { grid-template-columns: 1fr; }
      .ai-machine { border-inline-end: none; border-block-end: 1px solid var(--ms-hairline); }
    }
    @container activity (max-width: 680px) {
      .ai-split { grid-template-columns: 1fr; }
      .ai-route { padding-inline: 8px; }
    }
    @container activity (max-width: 500px) {
      .ai-pair { grid-template-columns: 1fr; }
      .ai-panel > .ai-row, .ai-inset, .ai-cartridge, .ai-code { padding: 12px; gap: 10px; }
      .ai-route { grid-template-columns: 1fr 15px 2fr; gap: 0; padding: 10px; }
      .ai-branches { grid-column: 1 / -1; grid-template-columns: 1fr 1fr; gap: 5px 24px; padding: 12px 0 0; }
      .ai-branches::before {
        left: 50%; top: 6px; bottom: 14px; width: 18%; border-inline-start: 1px solid var(--ms-border);
      }
      .ai-branches::after { left: 68%; top: 0; bottom: auto; height: 7px; width: 0; }
      .ai-branches .ai-node:nth-child(odd)::before { display: none; }
      .ai-branches .ai-node:nth-child(even)::before {
        left: -25px; width: 24px; height: 1px;
        background: linear-gradient(to right, var(--left-arm, var(--ms-border)) 50%, var(--right-arm, var(--ms-border)) 50%);
      }
      .ai-branches .ai-node[data-current] + .ai-node { --left-arm: var(--ms-accent); }
      .ai-branches .ai-node[data-current] { --right-arm: var(--ms-accent); }
      .ai-node { font-size: 12px; padding: 5px 2px; }
      .ai-socket { font-size: 12px; padding-inline: 2px; }
      .ai-socket code { font-size: 11px; }
      .ai-actions button { padding-inline: 7px; }
      .ai-wires code { font-size: 12px; padding-inline: 5px; }
      .ai-loop { width: 32px; right: 9px; }
      .ai-rail button { font-size: 12px; }
      .ai-rail button strong { white-space: nowrap; }
      .ai-modes { inline-size: 100%; grid-auto-columns: 1fr; }
      .ai-modes[aria-label="Runtime"] { grid-auto-columns: auto; }
      .ai-modes:has(button:nth-child(4)) { grid-auto-flow: row; grid-template-columns: 1fr 1fr; }
      .ai-modes button { padding-inline: 2px; min-block-size: 36px; font-size: 12px; }
      .ai-actions { width: 100%; }
      .ai-actions button { flex: 1 1 auto; }
      .ai-seam { grid-template-columns: 1fr auto; gap: 6px; padding-inline: 12px; }
      .ai-seam > .ai-label { grid-column: 1; }
      .ai-gate { grid-column: 2; }
      .ai-seam :is(.ai-stale,.ai-packet) { grid-column: 1 / -1; justify-self: center; }
      .ai-rebound { left: auto; right: 12px; top: 42px; }
      .ai-snippet { font-size: 12px; }
      .ai-snippet .ms-source { width: auto; white-space: pre-wrap; }
      .ai-snippet .ms-source > span { padding-inline: 5px; text-indent: 2ch hanging; }
      .ai-code .ai-snippet [data-mark="focus"] { text-wrap: balance; }
      .ai-snippet [data-token="string"] { white-space: nowrap; }
      .ai-snippet [data-token="string"]:has(wbr) { white-space: normal; }
      .ai-snippet .ms-source > span:has(wbr) { text-indent: 4ch hanging; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .ai-seam:has([data-direction="down"]) .ai-gate::after { animation: ai-cross 490ms ease-in-out; }
      .ai-seam:has([data-direction="up"]) .ai-gate::after { animation: ai-cross 490ms ease-in-out reverse; }
      .ai-socket-state[data-released] { animation: ai-release 640ms ease-out; }
      .ai-rebound { animation: ai-bounce 780ms ease-out both; }
      .ai-stale { animation: ai-stamp 240ms 270ms ease-out both; }
      .ai-cartridge { animation: ai-plug 200ms ease-out; }
      .ai-track:not([data-cut]) > span { transition: width 100ms linear; }
      .ai-track b { animation: ai-cut 230ms ease-out; }
      .ai-loop path { stroke-dasharray: 130; animation: ai-trace 480ms ease-out; }
    }
  }
  @keyframes ai-cross {
    0% { transform: translateY(-52px); }
    25%, 75% { opacity: 1; }
    100% { transform: translateY(52px); }
  }
  @keyframes ai-release { from { color: var(--ms-ok); } }
  @keyframes ai-plug { from { transform: translateX(12px); opacity: .7; } }
  @keyframes ai-cut { from { transform: translate(-50%, -11px) rotate(24deg); } }
  @keyframes ai-stamp { from { transform: scale(1.12); opacity: 0; } }
  @keyframes ai-trace { from { stroke-dashoffset: 130; } }
  @keyframes ai-bounce {
    0% { opacity: 0; transform: translate(-50%,80px); }
    15% { opacity: 1; }
    35% { transform: translate(-50%,0); }
    48% { transform: translate(-50%,6px) rotate(6deg); opacity: 1; }
    100% { transform: translate(-120%,48px) rotate(-18deg); opacity: 0; }
  }
}
`
