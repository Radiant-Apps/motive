export const styles = `
@layer site-components {
  @scope ([data-lesson="multiplicity/named-occurrences"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-article { --ms-measure: 66ch; }
    .ms-lesson-prose .ms-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; }
    .ms-lesson-prose .ms-prose li + li { margin-block-start: .8em; }
    .ms-lesson-article .ms-lesson-prose .ms-prose > section { max-inline-size: 768px; }
    .ms-lesson-article .ms-lesson-prose .ms-table-scroll { max-inline-size: 100%; }
    .ms-lesson-prose .ms-table-scroll table { table-layout: fixed; inline-size: 100%; }
    .ms-lesson-prose .ms-table-scroll :is(th,td) { min-inline-size: 0; overflow-wrap: anywhere; text-wrap: pretty; }
    #site-identity td .ms-inline-code { display: inline-block; max-inline-size: 100%; padding-block: 0; }
    @media (width < 420px) {
      #two-mounts-one-handler > figure .ms-code-line { grid-template-columns: 1fr; padding-inline: 10px; }
      #two-mounts-one-handler > figure .ms-line-number { display: none; }
    }
    @media (width >= 560px) {
      .ms-lesson-prose .ms-table-scroll :is(th,td) { padding: 12px 9px; font-size: 14px; line-height: 1.55; }
      #site-identity th:first-child { inline-size: 20%; }
      #site-identity th:nth-child(2) { inline-size: 31%; }
      #site-identity td:first-child { font-weight: 560; }
      #namespaces-and-diagnostics th:first-child { inline-size: 30%; }
      #namespaces-and-diagnostics th:nth-child(2) { inline-size: 14%; }
      #namespaces-and-diagnostics th:nth-child(3) { inline-size: 25%; }
    }
    #namespaces-and-diagnostics .ms-table-scroll { container: diagnostics / inline-size; }
    #namespaces-and-diagnostics td { font-weight: 430; }
    #namespaces-and-diagnostics td[data-column="Diagnostic"] .ms-inline-code {
      font-weight: 650; font-size: 13px; padding: 0; background: none; white-space: nowrap;
    }
    #namespaces-and-diagnostics td[data-column="Stage"] { color: var(--ms-ink-muted); font-size: 13px; }
    @container diagnostics (width < 740px) {
      #namespaces-and-diagnostics table :is(tbody,tr,td) { display: block; }
      #namespaces-and-diagnostics thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      #namespaces-and-diagnostics table tr { padding-block: 14px; border-block-start: 1px solid var(--ms-border); }
      #namespaces-and-diagnostics table td[data-column] { min-width: 0; padding: 3px 0; border: 0; }
      #namespaces-and-diagnostics table td::before { display: none; }
      #namespaces-and-diagnostics table td:last-child::before {
        content: "Fix " / ""; display: inline; font-weight: 620; color: var(--ms-accent);
      }
    }
    .no-instrument {
      container: occurrence / inline-size; margin-block: 24px; border-radius: var(--ms-radius);
      background: var(--ms-surface); border: 1px solid var(--ms-hairline); box-shadow: var(--ms-shadow);
      font: 460 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere;
    }
    .no-instrument > * { --pad: clamp(12px,2.4cqi,20px); }
    .no-instrument :is(h3,dl,dt,dd) { margin: 0; }
    .no-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .no-heading, .no-binding, .no-phase, .no-card, .no-log, .no-groups, .no-presets, .no-output { padding: var(--pad); }
    .no-heading button { flex: none; }
    .no-heading h3 { font: 630 18px/1.3 var(--ms-font); text-wrap: balance; letter-spacing: normal; }
    .no-instrument button {
      min-block-size: 38px; min-inline-size: 44px; padding: 6px 10px; border: 1px solid var(--ms-border);
      background: var(--ms-surface-raised); color: var(--ms-ink); border-radius: var(--ms-key);
      font: 555 13px/1.35 var(--ms-font); text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px);
    }
    .no-instrument button:enabled:hover { color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .no-instrument button:disabled { color: var(--ms-ink-muted); border-style: dashed; background: var(--ms-well); }
    .no-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .no-binding, .no-output, .no-log { background: var(--ms-well); border-block-start: 1px solid var(--ms-hairline); }
    .no-binding { border-block-end: 1px solid var(--ms-hairline); flex-wrap: wrap; }
    .no-binding div, .no-card dl, .no-call, .no-base, .no-mounts, .no-error, .no-literal strong { font-family: var(--ms-mono); }
    .no-binding small, .no-call small, .no-card dt { color: var(--ms-ink-muted); font-size: 12px; }
    .no-binding small { display: block; margin-block-start: 2px; }
    .no-count, .no-status { color: var(--ms-accent); font-weight: 610; }
    .no-phase { padding-block: 12px; font-size: 16px; }
    .no-cards, .no-actions, .no-presets, .no-groups { display: grid; gap: 8px; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .no-cards { padding: 0 var(--pad) var(--pad); gap: 12px; }
    .no-card { border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); display: flex; flex-direction: column; }
    .no-card .no-bar strong { font-size: 17px; }
    .no-status { font-size: 13px; }
    .no-status::before { content: ""; display: inline-block; margin-inline-end: 6px; inline-size: 7px; block-size: 7px; border-radius: 50%; background: currentColor; }
    [data-status=Retrying] .no-status { color: var(--ms-warn); }
    [data-status=Done] .no-status, [data-phase=Ready], .no-pass { color: var(--ms-ok); }
    [data-status=Error] :is(.no-status,.no-result), [data-phase=Failed], .no-error { color: var(--ms-error); }
    [data-status=Cancelled] .no-status { color: var(--ms-ink-muted); }
    .no-card dl { display: grid; grid-template-columns: auto 1fr; gap: 7px; padding-block: 12px 16px; font-size: 12.5px; }
    .no-card dd { text-align: end; }
    .no-card .no-wide { grid-column: 1/-1; text-align: start; margin-block-start: -5px; }
    .no-card [data-ref] { font-size: 12px; }
    .no-actions { margin-block-start: auto; grid-template-columns: .85fr 1.15fr; }
    .no-actions button { padding-inline: 4px; }
    .no-actions button:first-child:enabled {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .no-actions button:first-child:hover:enabled, .no-probe button[aria-pressed=true]:hover { text-decoration: underline; text-underline-offset: 3px; }
    .no-log, .no-output { border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius); }
    .no-call { display: grid; grid-template-columns: 3ch 1fr 1.5fr auto; gap: 8px; align-items: baseline; font-size: 12px; margin-block-start: 8px; }
    .no-groups {
      grid-template-columns: .8fr 1.1fr 1.1fr; padding-block: 0; gap: 4px;
      border-block-end: 1px solid var(--ms-border);
    }
    .no-groups button {
      color: var(--ms-ink-muted); background: transparent; border: 0;
      border-block-end: 3px solid transparent; border-radius: 0; min-block-size: 44px;
    }
    .no-groups button[aria-pressed=true] { color: var(--ms-accent); border-color: currentColor; font-weight: 650; }
    .no-presets button { font: 500 13px/1.45 var(--ms-mono); justify-content: start; text-align: start; }
    .no-presets button[aria-pressed=true] { color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle); box-shadow: inset 3px 0 var(--ms-accent); }
    .no-base { display: block; margin: var(--pad) var(--pad) 0; font-size: 13px; }
    .no-error, .no-mounts, .no-literal { margin-block-start: 6px; font-size: 13px; }
    .no-mounts { display: grid; gap: 4px; }
    @container occurrence (width >= 720px) {
      .no-presets:has(> :nth-child(3):last-child) { grid-template-columns: repeat(3,minmax(0,1fr)); }
    }
    @container occurrence (width < 660px) {
      .no-cards, .no-presets { grid-template-columns: minmax(0,1fr); }
      .no-call { grid-template-columns: 3ch 1fr auto; gap: 2px 6px; }
      .no-call span:nth-child(3) { grid-column: 2/-1; grid-row: 2; }
      .no-groups button { padding-inline: 4px; font-size: 12px; }
      .no-card dl { gap: 5px; }
    }
    @container occurrence (width < 360px) {
      .no-heading h3 { font-size: 16px; }
      .no-card dl { font-size: 12px; }
    }
    @media (prefers-reduced-motion: reduce) { .no-instrument button { transition: none; } }
    @media (forced-colors: active) {
      .ms-lesson-article { --ms-accent: CanvasText; }
      :scope .ms-lesson-article a[href], :scope .ms-doc-section a[href], :scope .ms-outline a[href] {
        color: LinkText; background: Canvas; forced-color-adjust: none;
      }
      :scope .ms-doc-section a.ms-sidebar-link[aria-current], :scope .ms-outline a[href][aria-current] {
        color: SelectedItemText; background: SelectedItem; border-inline-start-color: currentColor;
        text-decoration: underline; text-underline-offset: 3px;
      }
      :scope .no-instrument button:enabled {
        forced-color-adjust: none; color: ButtonText; border-color: ButtonText; background: ButtonFace; box-shadow: none;
      }
      :scope .no-instrument button:disabled { color: GrayText; border-color: GrayText; }
      :scope .no-groups button:enabled { border-color: transparent; }
      :scope .no-instrument button:enabled[aria-pressed=true] {
        border-color: Highlight; text-decoration: underline; text-underline-offset: 3px;
      }
      :scope .no-presets button:enabled[aria-pressed=true] { outline: 1px solid ButtonText; }
      :scope .no-instrument button:enabled:focus-visible { outline: 3px solid Highlight; outline-offset: 3px; }
      .no-status::before { border: 2px solid CanvasText; }
    }
  }
}
`
