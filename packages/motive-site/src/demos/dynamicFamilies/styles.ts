export const styles = `
@layer site-components {
  @scope ([data-lesson="multiplicity/dynamic-families"]) {
    .ms-lesson-intro .ms-eyebrow { display: none; }
    .ms-lesson-prose .ms-prose > section > :is(h2,figure,.ms-table-scroll) { max-inline-size: 62rem; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; padding-inline-start: 0; text-indent: 0;
      font-variant-ligatures: none;
    }
    @container ms-code (520px < width < 700px) {
      .ms-lesson-prose figure .ms-code-scroll { font-size: 12px; }
    }
    .ms-lesson-prose .ms-prose p a { display: inline-block; min-block-size: 24px; }
    .ms-prose .ms-table-scroll .ms-inline-code { white-space: nowrap; }
    .ms-prose .ms-table-scroll td { overflow-wrap: normal; }
    @media (560px <= width < 760px) {
      .ms-prose .ms-table-scroll :is(th,td):first-child { min-width: 8em; }
    }
    .ms-lesson-article .ms-lesson-prose .ms-prose :is(p,li) .ms-inline-code {
      overflow-wrap: anywhere; word-break: normal; font-variant-ligatures: none;
    }
    @media (width < 540px) {
      .ms-lesson-article .ms-lesson-prose .ms-prose :is(p,li) .ms-inline-code {
        font-size: clamp(12.5px, 3.9vw, .905em);
      }
    }
    .df-lab {
      container: df / inline-size; margin-block: 26px 8px; max-inline-size: 74rem;
      background: var(--ms-surface); border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums;
      overflow-wrap: normal; text-wrap: pretty;
    }
    .df-lab > * { --pad: clamp(12px, 2.4cqi, 22px); }
    .df-lab h3 { padding: var(--pad) var(--pad) 14px; font-size: clamp(18px, 2.5cqi, 22px); }
    [data-explorable="rosterLab"] h3 { letter-spacing: normal; word-spacing: .04em; }
    .df-bar, .df-actions, .df-modes, .df-line, .df-retired, .df-mounted > div {
      display: flex; align-items: center; gap: 8px;
    }
    .df-line, .df-bar, .df-retired { justify-content: space-between; flex-wrap: wrap; }
    .df-bar { padding: 0 var(--pad) 16px; gap: 12px; }
    .df-modes { padding: 3px; border-radius: 9px; background: var(--ms-well); gap: 2px; border: 1px solid var(--ms-hairline); }
    .df-lab button {
      font-size: 13px; min-block-size: 38px; padding: 5px 11px; font-variant-numeric: tabular-nums;
      border: 1px solid var(--ms-border); border-radius: 6px; background: var(--ms-surface-raised);
      box-shadow: var(--ms-key-shadow); white-space: nowrap;
    }
    .df-lab button:enabled:hover { color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .df-lab button:disabled { border-style: dashed; background: var(--ms-well); color: var(--ms-ink-muted); box-shadow: none; }
    .df-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .df-lab button:active:enabled { box-shadow: none; transform: translateY(1px); }
    .df-modes button { flex: 1; background: transparent; border-color: transparent; box-shadow: none; }
    .df-modes button[aria-pressed="true"], .df-modes button[aria-pressed="true"]:hover {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .df-actions button { flex: 1 0 auto; }
    .df-actions :is([data-command="Pause"], [data-command="ResumeEmpty"]) { min-inline-size: 118px; }
    .df-count { border-radius: 99px; padding: 6px 11px; background: var(--ms-well); font-size: 13px; font-weight: 555; text-align: center; }
    .df-lab [data-ink="accent"] { --ink: var(--ms-accent); --tint: var(--ms-accent-subtle); }
    .df-lab [data-ink="ok"] { --ink: var(--ms-ok); --tint: var(--ms-ok-soft); }
    .df-lab [data-ink="error"] { --ink: var(--ms-error); --tint: var(--ms-error-soft); }
    .df-lab [data-ink="warn"] { --ink: var(--ms-warn); --tint: var(--ms-warn-soft); }
    .df-lab [data-ink] { color: var(--ink); }
    .df-grid, .df-patterns { display: grid; border-block-start: 1px solid var(--ms-hairline); }
    .df-grid { grid-template-columns: minmax(0, 1fr) minmax(420px, .92fr); }
    .df-patterns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .df-grid > div, .df-patterns > div { padding: var(--pad); }
    .df-inspector, .df-retirement {
      background: var(--ms-well); border-inline-start: 1px solid var(--ms-hairline);
    }
    .df-inspector { border-end-end-radius: var(--ms-radius); }
    .df-label { display: block; font-weight: 635; font-size: 14px; }
    .df-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: var(--pad); align-items: center; }
    .df-worker, .df-thread, .df-retirement > .df-line { padding-block: 14px; }
    .df-worker + .df-worker, .df-thread + .df-thread { border-block-start: 1px solid var(--ms-hairline); }
    .df-worker:last-child, .df-thread:last-child { padding-block-end: 0; }
    .df-desired, .df-mounted { display: grid; align-content: center; gap: 7px; }
    .df-lab .df-toggle {
      display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 7px;
      text-align: start; color: var(--ms-ink-muted);
    }
    .df-toggle span:first-child { font-family: var(--ms-mono); color: var(--ms-ink); }
    .df-toggle::before, .df-toggle::after {
      content: ""; grid-area: 1 / 1; border-radius: 99px;
    }
    .df-toggle::before { inline-size: 26px; block-size: 16px; background: currentColor; }
    .df-toggle::after {
      inline-size: 10px; block-size: 10px; margin-inline-start: 3px;
      background: var(--ms-surface-raised);
    }
    .df-lab .df-toggle[aria-checked="true"] { color: var(--ms-accent); border-color: var(--ms-accent); }
    .df-toggle[aria-checked="true"]::after { transform: translateX(10px); }
    .df-applied {
      display: grid; place-items: center; padding: 3px 6px; min-block-size: 38px;
      background: var(--ms-well); border-radius: 6px; font-size: 12px; color: var(--ms-ink-muted);
      text-align: center; text-wrap: balance;
    }
    .df-applied[data-drift] {
      background: light-dark(var(--ms-well), var(--ms-surface-raised));
      box-shadow: inset 0 0 0 1px light-dark(transparent, var(--ms-border));
    }
    .df-mounted > div { flex-wrap: wrap; gap: 4px 8px; }
    .df-revision { font: 550 13px/1.4 var(--ms-mono); }
    .df-tag { font-size: 13px; padding: 4px 8px; background: var(--tint); border-radius: 5px; font-weight: 600; }
    .df-ref, .df-mounted > [data-ink], .df-waiting, .df-retired span { font: 500 12px/1.5 var(--ms-mono); }
    .df-ref, .df-absent, .df-waiting, .df-retired { color: var(--ms-ink-muted); }
    .df-absent { font-size: 13px; }
    .df-controls { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; margin-block-start: 12px; }
    .df-controls button { padding-inline: 5px; }
    .df-signals { padding-block-end: 14px; border-block-end: 1px solid var(--ms-hairline); }
    .df-commit { margin-block-start: 8px; color: var(--ms-ink-muted); font-size: 12px; }
    .df-commit > div { display: flex; gap: 2px 7px; flex-wrap: wrap; }
    .df-commit span[data-ink] { font: 500 12px/1.5 var(--ms-mono); white-space: nowrap; }
    .df-queries { padding-block-start: 14px; }
    .df-read { margin-block-start: 12px; }
    .df-read pre, .df-query, .df-trace { font: 450 12px/1.55 var(--ms-mono); font-variant-ligatures: none; }
    .df-query { color: var(--ms-accent); font-weight: 550; text-wrap: balance; }
    .df-read pre { margin-block-start: 5px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .df-read:last-child pre { font-weight: 610; }
    .df-clock { font: 590 20px/1.3 var(--ms-mono); color: var(--ms-accent); font-variant-numeric: tabular-nums; }
    .df-patterns .df-label { font: 550 13px/1.5 var(--ms-mono); }
    .df-thread .df-line { margin-block-end: 10px; }
    .df-thread .df-line strong { font: 610 15px/1.4 var(--ms-mono); }
    .df-head, .df-armed {
      display: flex; justify-content: space-between; align-items: baseline; gap: 4px 10px; flex-wrap: wrap;
      padding: 11px 12px; border-radius: 6px; background: var(--tint); border-inline-start: 3px solid var(--ink);
    }
    .df-head span, .df-armed, .df-receipt { font: 500 12px/1.6 var(--ms-mono); }
    .df-waiting { margin-block-start: 6px; display: flex; flex-wrap: wrap; gap: 5px; max-block-size: 6rem; overflow-y: auto; }
    .df-waiting span { border: 1px solid var(--ms-hairline); padding: 3px 8px; border-radius: 5px; }
    .df-thread .df-controls { grid-template-columns: 1fr .65fr 1.25fr; }
    .df-armed { --ink: var(--ms-accent); --tint: var(--ms-accent-soft); color: var(--ink); font-size: 13px; }
    .df-armed span { font-size: 12px; }
    .df-receipts { max-block-size: 19rem; overflow-y: auto; margin-block-start: 8px; }
    .df-receipt { display: flex; align-items: center; gap: 10px; padding-block: 10px; border-block-end: 1px solid var(--ms-hairline); }
    .df-track { flex: 1; height: 5px; background: var(--ms-hairline); border-radius: 4px; }
    .df-track span { display: block; height: 100%; border-radius: inherit; background: var(--ms-border); }
    .df-receipt[aria-current] { color: var(--ms-accent); font-weight: 615; }
    .df-receipt[aria-current] .df-track span { background: currentColor; }
    .df-retired { margin-block-start: 12px; }
    .df-trace, .df-trace > div {
      display: flex; flex-wrap: wrap; gap: 4px 8px; overflow-wrap: anywhere;
    }
    .df-trace { padding: 14px var(--pad); border-block-start: 1px solid var(--ms-hairline); }
    .df-trace strong { color: var(--ms-ink-muted); }
    @container df (width < 805px) {
      .df-grid { grid-template-columns: minmax(0, 1fr); }
      .df-inspector { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); border-end-start-radius: var(--ms-radius); }
    }
    @container df (width < 720px) {
      .df-patterns { grid-template-columns: minmax(0,1fr); }
      .df-retirement { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
      .df-count { order: 1; flex-basis: 100%; }
    }
    @container df (640px <= width < 805px) {
      .df-queries { display: grid; grid-template-columns: minmax(375px, 1.6fr) minmax(0,1fr); column-gap: var(--pad); }
      .df-queries .df-label { grid-column: 1 / -1; }
    }
    @container df (width < 470px) {
      .df-actions, .df-modes { inline-size: 100%; }
      .df-clock { margin-inline: auto; }
      .df-bar { gap: 8px; }
      .df-lab button { font-size: 12px; padding-inline: 5px; }
      .df-actions, .df-controls { gap: 5px; }
      .df-bar:has(.df-clock) .df-actions { display: grid; grid-template-columns: 1fr 1.15fr .65fr; }
      .df-pair { gap: 10px; }
      .df-tag { font-size: 12px; padding: 3px 6px; }
      .df-actions [data-command="Pause"] { min-inline-size: 0; }
      .df-receipt { display: grid; grid-template-columns: auto 1fr; gap: 6px; }
      .df-receipt > :last-child { text-align: end; }
      .df-track { grid-area: 2 / 1 / 3 / -1; }
      .df-ref, .df-mounted > [data-ink] { font-size: 11px; }
    }
    @container df (width < 355px) {
      .df-lab .df-toggle { grid-template-columns: 26px 1fr; gap: 0 7px; }
      .df-toggle::before, .df-toggle::after { grid-row: 1 / 3; }
    }
    @container df (width < 310px) {
      .df-controls { grid-auto-columns: auto; grid-template-columns: repeat(2,1fr); grid-auto-flow: row; }
      .df-thread .df-controls { grid-template-columns: 1fr .6fr 1.2fr; }
      .df-bar:has(.df-clock) .df-actions { grid-template-columns: 1fr 1fr; }
      .df-bar:has(.df-clock) button:last-child { grid-column: 1 / -1; }
    }
    @media (forced-colors: active) {
      .df-toggle::before { background: ButtonText; forced-color-adjust: none; }
      .df-toggle::after { background: ButtonFace; forced-color-adjust: none; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .df-toggle::after { transition: transform 140ms ease-out; }
      .df-track span { transition: inline-size 180ms ease-out; }
    }
  }
}
`
