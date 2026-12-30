export const hubSourceFold = `
  .ms-lesson-prose .ms-source-fold { max-inline-size: 100% }
  .ms-lesson-prose .ms-source-fold summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; overflow-wrap: normal }
  .ms-source-fold summary::before { content: "▸"; color: var(--ms-accent) }
  .ms-source-fold[open] summary::before { content: "▾" }
  .ms-source-fold summary span { margin-inline-start: auto }
  @media (width <= 520px) {
    .ms-lesson-prose .ms-source-fold summary { padding-inline: 9px; font-size: 12px; gap: 4px 8px }
  }
`
