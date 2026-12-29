export const styles = `@layer site-components {
  @scope ([data-lesson="time/timer-done"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article :is(.ms-deck, .ms-prose > section > :is(p,ul,ol)) { max-inline-size: 64ch; }
    .ms-lesson-prose .ms-prose :is(figure, .td-panel) { max-inline-size: 60rem; }
    .ms-lesson-prose .ms-prose a { padding-block: 3px; }
    .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
    .ms-lesson-article .ms-inline-code {
      padding-inline: .15em; font-variant-ligatures: none;
    }
    @media (width < 400px) {
      .ms-lesson-article .ms-inline-code { padding-inline: 0; }
      .ms-lesson-intro .ms-inline-code { display: inline-block; max-inline-size: 100%; line-height: 1.25; }
      .ms-lesson-article .ms-lesson-prose p { font-size: 15px; line-height: 1.45; }
      .ms-lesson-prose .td-panel { margin-block: 16px; }
    }
    .ms-prose figure .ms-code-scroll { overflow-x: auto; }
    .ms-prose figure .ms-code-scroll :is(pre,pre > code) {
      display: block; inline-size: max-content; min-inline-size: 100%; white-space: pre; overflow-wrap: normal;
    }
    .ms-prose figure .ms-source { white-space: pre; overflow-wrap: normal; text-indent: 0; padding: 0; }

    .td-panel {
      container: timer-done / inline-size;
      margin-block: 24px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      color: var(--ms-ink); background: var(--ms-surface); box-shadow: var(--ms-shadow);
      font: 450 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
      font-variant-ligatures: none; text-wrap: wrap;
    }
    .td-panel > * { --pad: clamp(12px, 2.3cqi, 22px); }
    .td-head, .td-actions {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
      padding: 14px var(--pad);
    }
    .td-modes {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
      padding: 3px; gap: 3px; border-radius: var(--ms-inner);
      border: 1px solid var(--ms-hairline); background: var(--ms-well);
    }
    .td-panel button {
      min-block-size: 38px; padding-inline: 14px; line-height: 1.3; font-weight: 580;
      scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
    }
    .td-modes button { border: 0; color: var(--ms-ink-muted); background: transparent; }
    .td-panel button:where(:not([data-primary])):enabled:hover { background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .td-modes button[aria-pressed="true"]:enabled {
      color: var(--ms-canvas); background: var(--ms-ink);
    }
    .td-panel button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .td-clock, .td-evidence dd, .td-rule { font: 500 13px/1.5 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums lining-nums; }
    .td-clock { margin-inline-start: auto; }
    .td-rule {
      display: block; padding: 10px var(--pad); background: var(--ms-well);
      border-block: 1px solid var(--ms-hairline); white-space: normal; text-wrap: balance;
    }
    .td-rule span + span { color: var(--ms-accent); }
    .td-rule[data-mode="heartbeat"] span + span { display: block; padding-inline-start: 2ch; }
    .td-actions button:where(:enabled:not(:last-child)) { border-color: var(--ms-ink-muted); }
    .td-actions button:disabled { background: var(--ms-well); border-color: var(--ms-hairline); }
    .td-actions button[data-primary="true"]:enabled {
      background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
    }
    @media (forced-colors: none) {
      .td-actions button[data-primary="true"]:enabled:hover {
        background: color-mix(in srgb, var(--ms-accent) 88%, var(--ms-ink));
      }
    }
    .td-actions button:last-child { margin-inline-start: auto; }
    .td-actions button:last-child::before { content: "↺" / ""; font-size: 17px; }
    .td-strip, .td-states, .td-refs, .td-live, .td-state, .td-retired, .td-armed {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
    }
    .td-strip {
      justify-content: space-between; gap: 10px; padding: 12px var(--pad);
      border-block: 1px solid var(--ms-hairline); background: var(--ms-well);
      font-size: 13px; font-weight: 550; color: var(--ms-ink-muted);
    }
    .td-state, .td-retired, .td-armed {
      padding: 3px 10px; border-radius: 2em; border: 1px solid var(--ms-hairline);
    }
    .td-state[aria-current] {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor; font-weight: 650;
    }
    .td-arrow { font: 500 17px/1 var(--ms-font); }
    .td-live { flex-wrap: nowrap; gap: inherit; }
    .td-armed { color: var(--ms-ok); background: var(--ms-ok-soft); }
    .td-retired { border-style: dashed; border-color: currentColor; }
    .td-retired[data-result="Stale"] { color: var(--ms-warn); background: var(--ms-warn-soft); }
    .td-armed span, .td-retired span { padding-inline-start: 6px; border-inline-start: 1px solid; }
    .td-evidence dl { display: grid; grid-template-columns: 1fr 1fr; }
    .td-evidence dl > div {
      display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 8px; padding: 10px var(--pad);
    }
    .td-evidence dl > div:nth-child(even) { border-inline-start: 1px solid var(--ms-hairline); }
    .td-evidence dl > div:nth-child(n+3) { border-top: 1px solid var(--ms-hairline); }
    .td-evidence dl > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .td-evidence dt { color: var(--ms-ink-muted); font-size: 13px; }
    .td-evidence dd { margin-inline-start: auto; text-align: end; }
    .td-evidence [data-ink="ok"] { color: var(--ms-ok); }
    .td-evidence [data-ink="warn"] { color: var(--ms-warn); }
    .td-delta { display: inline-block; margin-inline-start: .6em; padding-inline: .4em; border: 1px solid; border-radius: var(--ms-key); }

    @container timer-done (width < 740px) {
      .td-evidence dl { grid-template-columns: 1fr; }
      .td-evidence dl > div:nth-child(even) { border-inline-start: 0; }
      .td-evidence dl > div + div { border-top: 1px solid var(--ms-hairline); }
    }
    @container timer-done (width < 590px) {
      .td-modes { flex: 1 1 100%; }
      .td-modes button { padding-inline: 3px; }
      .td-clock { margin-inline-start: 0; }
      .td-actions { gap: 8px; }
      .td-actions button { padding-inline: 8px; }
      .td-rule span + span { display: block; padding-inline-start: 2ch; text-wrap: balance; }
      .td-strip { padding-block: 9px; gap: 8px; }
      .td-refs { gap: 5px; }
    }
    @container timer-done (width < 460px) {
      .td-actions { display: grid; grid-template-columns: 1fr auto; }
      .td-actions button[data-command="Replay"] { grid-column: 1 / -1; grid-row: 2; }
    }
    @container timer-done (width < 390px) {
      .td-head, .td-actions { padding-block: 10px; }
      .td-head { gap: 8px; }
      .td-modes button { font-size: 12px; }
      .td-rule { font-size: 12px; }
      .td-strip { font-size: 12px; }
      .td-state, .td-retired, .td-armed { padding-inline: 7px; }
      .td-evidence dl > div { padding-block: 6px; }
      .td-evidence dd { font-size: 12px; }
    }
    @container timer-done (width < 340px) {
      .td-head, .td-actions, .td-rule { padding-block: 7px; }
      .td-evidence dl > div { padding-block: 4px; }
      .td-refs { gap: 3px; }
      .td-refs .td-arrow { font-size: 14px; }
      .td-retired, .td-armed { gap: 4px; padding-inline: 5px; }
      .td-armed span, .td-retired span { padding-inline-start: 0; border: 0; }
      .td-evidence .td-seq { display: none; }
      .td-panel button { min-block-size: 34px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .td-panel button { transition: none; }
    }
    @media (prefers-reduced-motion: no-preference) {
      @keyframes td-step { from { transform: translateY(3px); } }
      @keyframes td-stale { 35% { transform: translateX(-3px); } 70% { transform: translateX(1px); } }
      .td-evidence [data-result="Fired"] { animation: td-step 180ms ease-out; }
      .td-evidence [data-result="Stale"] { animation: td-stale 220ms ease-out; }
      .td-actions button:enabled:active { transform: translateY(1px); }
    }
    @media (forced-colors: active) {
      .ms-lesson-article { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
      .ms-lesson-prose a { color: LinkText; }
      .td-panel, .td-modes, .td-strip, .td-rule { border-color: CanvasText; }
      .td-panel button { border: 1px solid ButtonText; }
      .td-panel button:disabled { color: GrayText; border-color: GrayText; }
      .td-modes button[aria-pressed="true"]:enabled {
        forced-color-adjust: none; background: CanvasText; color: Canvas;
        border-color: CanvasText; text-decoration: underline; text-underline-offset: .2em;
      }
      .td-actions button[data-primary="true"]:enabled {
        forced-color-adjust: none; background: Highlight; border-color: Highlight; color: HighlightText;
      }
      .td-actions button[data-primary="true"]:enabled:not(:focus-visible) { outline: 1px solid CanvasText; outline-offset: -1px; }
      .td-state[aria-current], .td-retired[data-result="Stale"] { text-decoration: underline; }
      .td-panel button:focus-visible { outline-color: CanvasText; }
    }
  }
}`
