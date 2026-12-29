export const hubSourceFold = `
  .ms-lesson-prose .ms-source-fold { max-inline-size: 100% }
  .ms-lesson-prose .ms-source-fold summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; overflow-wrap: normal }
  .ms-source-fold summary::before { content: "▸"; color: var(--ms-accent) }
  .ms-lesson-prose .ms-source-fold[open] {
    position: relative;
    & summary {
      position: absolute; z-index: 1; inset: 0 5rem auto 0; min-block-size: 44px;
      background: transparent; border: 0; align-items: center;
    }
    & summary::before { content: "▾" }
    & summary :is(code,span) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
    & figure { margin-block-start: 0 }
    & .ms-code-head { padding-inline-start: 36px }
    & .ms-file { flex-shrink: 1; overflow-wrap: normal }
  }
  .ms-source-fold summary span { margin-inline-start: auto }
  @media (width <= 520px) {
    .ms-lesson-prose .ms-source-fold summary { padding-inline: 9px; font-size: 12px; gap: 4px 8px }
  }
`
