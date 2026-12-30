export const styles = `@layer site-components {
 @scope ([data-lesson="time/timers-and-arm"]) {
  .ms-lesson-prose {max-inline-size:56rem}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:clamp(40px,5vw,68px)}
  .ms-lesson-prose p[id] {scroll-margin-block-start:calc(var(--ms-header) + 20px)}
  .ms-lesson-prose h2 {max-inline-size:40ch;letter-spacing:-.015em;font-size:clamp(22px,2.2vw,28px)}
  .ms-lesson-prose h3 {margin-block:30px 10px;font-size:20px;line-height:1.35;letter-spacing:-.01em}
  .ms-lesson-prose figure,.ms-lesson-prose .ms-source-fold {max-inline-size:none}
  .ms-lesson-prose figure .ms-code-scroll pre {inline-size:max-content}
  .ms-lesson-prose figure .ms-source {white-space:pre;overflow-wrap:normal;word-break:normal}
  .ms-lesson-article .ms-inline-code {white-space:normal;overflow-wrap:anywhere}
  .ms-lesson-prose .ms-table-scroll :is(th,td) {min-width:0;overflow-wrap:anywhere}
  .ms-table-scroll td .ms-inline-code {padding:0;background:none}
  .ms-lesson-prose .ms-table-scroll td:first-child {font-weight:600}
  .ms-lesson-body {container:lesson / inline-size}
  @container lesson (width >= 720px) {
    #relative-vs-absolute .ms-table-scroll {inline-size:min(64rem,100cqi)}
    #relative-vs-absolute td .ms-inline-code {font-size:min(.905em,1.55cqi);overflow-wrap:normal}
    #relative-vs-absolute td:not(:last-child) .ms-inline-code {white-space:nowrap}
    #relative-vs-absolute td wbr {display:none}
  }
  @media (width >= 560px) {
    #clock .ms-table-scroll {max-inline-size:none}
    #clock :is(th,td):first-child {padding-inline-end:20px}
    #clock td:first-child .ms-inline-code {display:inline-block;inline-size:max-content;white-space:nowrap;overflow-wrap:normal}
    #clock td:first-child wbr {display:none}
    #clock td:nth-child(2) {width:19%}
  }
  .ht-lab {
    --pad:clamp(14px,2vw,24px);container:hold / inline-size;
    color:var(--ms-ink);background:var(--ms-surface);
    border:1px solid var(--ms-border);border-radius:var(--ms-radius);
    margin-block:24px;overflow-wrap:anywhere;font:480 15px/1.5 var(--ms-font);
    font-variant-numeric:tabular-nums lining-nums;
  }
  .ht-lab code,.ht-lab button,.ht-lab dd,.ht-lab table {font-variant-numeric:tabular-nums lining-nums}
  .ht-header,.ht-buttons,.ht-presets,.ht-status {display:flex;align-items:center;gap:9px;flex-wrap:wrap}
  .ht-header {justify-content:space-between;flex-wrap:nowrap;padding:14px var(--pad)}
  .ht-lab h3 {margin:0;font-size:19px}
  .ht-lab button {
    transition:none;min-block-size:40px;padding:7px 14px;max-inline-size:100%;border:1px solid var(--ms-ink-muted);
    color:var(--ms-ink);background:var(--ms-surface);font:570 14px/1.35 var(--ms-font);
    font-variant-numeric:tabular-nums lining-nums;scroll-margin-block:calc(var(--ms-header) + 20px);
  }
  .ht-header button {flex:none}
  .ht-lab button:enabled:hover {text-decoration:underline;text-underline-offset:3px}
  .ht-actions button:enabled:hover:not([data-command=reserve],[aria-pressed=true]),.ht-presets button:enabled:hover {background:var(--ms-accent-subtle)}
  .ht-lab button:disabled {border-style:dashed;background:var(--ms-well);color:var(--ms-ink-muted)}
  :scope[data-polarity="dark"] .ht-lab button:disabled {
    background:color-mix(in srgb,var(--ms-well) 60%,black);
    border-color:color-mix(in srgb,var(--ms-ink-muted) 62%,var(--ms-well));
    color:color-mix(in srgb,var(--ms-ink-muted) 80%,var(--ms-well));
  }
  .ht-lab:is(:has([data-active=Confirmed]),:not(:has(.ht-actions button:enabled))) .ht-header button,
  .ht-lab button[data-command=reserve]:enabled,
  .ht-lab button[aria-pressed=true] {background:var(--ms-accent);color:var(--ms-on-accent);border-color:var(--ms-accent)}
  .ht-buttons button[aria-pressed] {display:flex;align-items:center;justify-content:center;gap:6px;flex:1;text-wrap:balance}
  .ht-buttons button[aria-pressed=true]::before {content:"✓" / ""}
  .ht-lab :focus-visible {outline:2px solid var(--ms-accent);outline-offset:3px}
  .ht-map {
    display:flex;align-items:center;justify-content:center;background:var(--ms-well);
    border-block:1px solid var(--ms-hairline);padding:20px var(--pad);
  }
  .ht-node {
    display:grid;place-items:center;padding:8px 14px;border:1px solid var(--ms-ink-muted);
    background:var(--ms-surface);border-radius:var(--ms-key);font-weight:610;
  }
  .ht-node code {font-size:12px;color:var(--ms-ink-muted)}
  .ht-node[aria-current] {
    color:var(--ms-accent);border-color:currentColor;background:var(--ms-accent-subtle);
    outline:2px solid currentColor;outline-offset:2px;
  }
  .ht-node[aria-current] code {color:inherit}
  .ht-ends {display:grid;gap:12px}
  .ht-ends > div {display:grid;grid-template-columns:auto 1fr;align-items:center}
  .ht-route {text-align:center;font-size:24px;color:var(--ms-ink-muted);line-height:1;inline-size:clamp(46px,9cqi,80px)}
  .ht-ends > div:first-child .ht-route {transform:rotate(-27deg)}
  .ht-ends > div:last-child .ht-route {transform:rotate(27deg)}
  .ht-actions,.ht-evidence {display:grid;gap:10px;padding:18px var(--pad)}
  .ht-hint,.ht-source,.ht-message {font-size:14px;text-wrap:pretty;color:var(--ms-ink-muted)}
  .ht-evidence {background:var(--ms-well);border-block-start:1px solid var(--ms-hairline)}
  .ht-evidence:last-child {border-radius:0 0 var(--ms-radius) var(--ms-radius)}
  .ht-trace {display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:14px}
  .ht-outcome {
    display:inline-block;padding:3px 9px;border:1px solid currentColor;border-radius:var(--ms-key);
    color:var(--ms-accent);background:var(--ms-accent-subtle);font:650 14px/1.5 var(--ms-mono);
  }
  .ht-outcome[data-outcome=Noop] {color:var(--ms-ink-muted);background:var(--ms-surface)}
  .ht-outcome[data-outcome=Stale] {color:var(--ms-warn);background:color-mix(in srgb,currentColor 9%,var(--ms-well))}
  .ht-outcome + div {margin-block-start:6px;min-block-size:1lh}
  .ht-fields {display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:baseline}
  .ht-fields dt {font-size:13px;color:var(--ms-ink-muted)}
  .ht-fields dd {font-size:14px;font-weight:600;margin-block-start:2px}
  .ht-fields code,.ht-status code {font-size:13px}
  .ht-status strong {color:var(--ms-accent)}
  .ht-source {display:grid;gap:4px;padding-block-start:12px;border-block-start:1px solid var(--ms-hairline)}
  .ht-source > span:first-child {font:520 13px/1.5 var(--ms-mono)}
  .ht-source code {
    display:grid;grid-template-columns:3ch 1fr;padding:5px 10px;border-inline-start:2px solid;
    font-size:13px;color:var(--ms-accent);background:var(--ms-accent-subtle);
  }
  .ht-source code span {color:var(--ms-ink-muted)}
  .ht-presets {padding:16px var(--pad);font-size:13px;border-block-start:1px solid var(--ms-hairline)}
  .ht-buttons button,.ht-presets button {flex:auto}
  .ht-presets strong {flex-basis:100%}
  .ht-presets button {border-radius:2rem;padding:6px 12px;font-size:13px;min-block-size:34px}
  .ht-bindings {display:grid;gap:4px;padding:0 var(--pad) 16px;font-size:13px}
  .ht-bindings span {display:inline-block;max-inline-size:100%}
  .ht-ruler {background:var(--ms-well);border-block:1px solid var(--ms-hairline);padding:18px calc(var(--pad) + 2ch)}
  .ht-track {font:550 13px/1.5 var(--ms-mono);font-variant-numeric:tabular-nums lining-nums}
  .ht-pins {position:relative;block-size:7.5em;border-block-end:2px solid var(--ms-ink-muted)}
  .ht-pin {
    position:absolute;inset-inline-start:var(--pos);inset-block:0 0;
    color:var(--ms-accent);z-index:1
  }
  .ht-pin::before {content:"";position:absolute;inset-block:1.5em 0;border-inline-start:2px solid}
  .ht-pin::after {
    content:"";position:absolute;inset-block-end:-6px;inset-inline-start:-4px;
    inline-size:10px;block-size:10px;border-radius:50%;background:currentColor;
  }
  .ht-pin > span {position:absolute;white-space:nowrap;background:var(--ms-well);padding-inline:5px;inset-inline-end:0}
  .ht-pin[data-kind=absolute] {color:var(--ms-warn);inset-block-start:2.25em}
  .ht-pin[data-kind=absolute]::before {border-inline-start-style:dashed}
  .ht-pin[data-kind=absolute]::after {border-radius:1px;transform:rotate(45deg)}
  .ht-pin[data-kind=now] {color:var(--ms-ink);inset-block-start:4.5em}
  .ht-pin[data-kind=now][data-start=true] > span {inset-inline:0 auto}
  .ht-pin[data-kind=now] span span::before {content:" · "}
  .ht-pin[data-kind=now]::after {border-radius:1px}
  .ht-axis {display:flex;justify-content:space-between;margin-inline:-3ch;color:var(--ms-ink-muted);font-size:12px}
  .ht-axis span::before {content:"";display:block;inline-size:1px;block-size:7px;margin:0 auto 6px;background:currentColor}
  .ht-status {gap:4px 20px;align-items:baseline;font-size:14px}
  .ht-status strong {font-size:17px}
  .ms-prose .ht-table {margin:0;width:100%;font-size:14px}
  .ms-prose .ht-table :is(th,td) {text-align:start;padding-block:8px}
  .ms-prose .ht-table :is(th,td):last-child {text-align:end}
  .ht-table tbody :nth-child(3) {font-family:var(--ms-mono)}
  @media (prefers-reduced-motion:no-preference) {
    .ht-pin[data-kind=relative] {transition:inset-inline-start 320ms cubic-bezier(.2,.8,.2,1)}
  }
  @media (prefers-reduced-motion:reduce) {
    .ms-code-line {transition:none}
  }
  @container hold (width < 560px) {
    .ht-buttons {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
    .ht-lab button {font-size:13px;padding-inline:6px}
    .ht-lab button[data-command=next] {grid-column:1/-1}
    .ht-advance {grid-template-columns:repeat(3,minmax(0,1fr))}
    .ht-advance button {padding:7px 5px;text-wrap:balance}
    .ht-header button {padding-inline:12px}
    .ht-map {display:grid;justify-items:center;font-size:14px;padding-block:16px}
    .ht-map > .ht-route {transform:rotate(90deg);line-height:1.35}
    .ht-ends {display:flex;gap:14px}
    .ht-ends > div {grid-template-columns:auto;justify-items:center}
    .ht-ends .ht-route {line-height:1.45}
    .ht-ends > div:first-child .ht-route {transform:rotate(122deg)}
    .ht-ends > div:last-child .ht-route {transform:rotate(58deg)}
    .ht-node {padding:5px 10px}
    .ht-status {gap:4px 12px;justify-content:space-between}
    .ht-status strong {font-size:15px}
    [data-explorable=hold-lifetime] .ht-status {display:grid;grid-template-columns:auto auto}
    .ht-status > :nth-child(even) {text-align:end}
    .ht-fields {gap:10px;width:100%}
    .ht-bindings {font-size:12px}
    .ht-fields code,.ht-source code,.ht-fields dt {font-size:12px}
    .ht-presets button {padding-inline:10px}
    .ht-track {font-size:12px}
    .ht-ruler {padding-inline:26px}
    .ht-axis span::before {background:var(--ms-ink-muted)}
    .ht-axis {font-size:11px}
    .ht-pins {block-size:8.5em}
    .ht-pin[data-kind=now]::before {inset-block-start:3em}
    .ht-pin[data-kind=absolute] > span {transform:translateX(calc(20cqi - 18px))}
    .ht-pin[data-kind=now] span span {display:block}
    .ht-pin[data-kind=now] span span::before {content:none}
    .ht-pin[data-kind=now] > span {text-align:end}
    .ms-prose .ht-table {font-size:13px}
    .ht-table thead {position:absolute;clip-path:inset(50%);inline-size:1px;block-size:1px;overflow:hidden}
    .ht-table tbody {display:block}
    .ht-table tr {display:grid;grid-template-columns:1fr auto;align-items:baseline;padding-block:9px;border-block-start:1px solid var(--ms-hairline)}
    .ms-prose .ht-table :is(th,td) {padding:0;border:none}
    .ht-table td:nth-child(2) {text-align:end;color:var(--ms-ink-muted)}
    .ht-table td:last-child::after {content:" left"}
  }
  @container hold (width < 410px) {
    .ht-buttons button[aria-pressed] span {max-inline-size:7.25em}
  }
  @container hold (width < 350px) {
    .ht-bindings span span {display:block;padding-inline-start:2ch}
    .ht-status {display:grid;grid-template-columns:auto auto}
  }
  @container hold (width < 310px) {
    .ht-pin[data-kind=absolute] > span {transform:translateX(calc(20cqi - 8px))}
  }
  @media (width < 560px) {
    .ms-lesson-prose .ms-inline-code {padding-inline:.15em;box-decoration-break:slice}
    .ms-prose .ms-source-fold summary {flex-wrap:wrap;gap:4px 10px}
  }
  @media (forced-colors:active) {
    .ht-node,.ht-lab button,.ht-pin::before {border-color:CanvasText}
    .ht-route {forced-color-adjust:none;color:CanvasText}
    .ht-pin::after,.ht-axis span::before {forced-color-adjust:none;background:CanvasText}
    .ht-lab:is(:has([data-active=Confirmed]),:not(:has(.ht-actions button:enabled))) .ht-header button,
    .ht-lab button[data-command=reserve]:enabled,.ht-lab button[aria-pressed=true] {
      forced-color-adjust:none;background:Highlight;color:HighlightText;border-color:Highlight;
    }
    .ht-node[aria-current],.ht-lab :focus-visible {outline-color:Highlight}
  }
 }
}`
