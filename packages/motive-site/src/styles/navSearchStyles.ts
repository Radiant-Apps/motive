export const navSearchStyles: string = `
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-header-inner { display: grid; grid-template-columns: 1fr auto 1fr; gap: 18px; }
    .ms-header .ms-brand { justify-self: start; }
    .ms-wordmark { display: flex; align-items: baseline; gap: 9px; }
    .ms-brand small { font: 500 12px/1.4 var(--ms-font); letter-spacing: -.01em; color: var(--ms-ink-muted); }
    .ms-menu { display: none; }
    .ms-nav {
      position: static; margin: 0; padding: 0; border: 0; background: var(--ms-canvas);
      inline-size: auto; block-size: auto; overflow: visible; color: var(--ms-ink);
    }
    .ms-nav a { font-size: 14px; font-weight: 550; }
    @media (min-width: 701px) { .ms-search-trigger { background: var(--ms-surface); } }
    .ms-search-trigger kbd { font-family: var(--ms-mono); }
    @media (max-width: 830px) {
      .ms-brand small { display: none; }
      .ms-search-trigger kbd { margin-inline-start: 4px; }
    }
    @media (max-width: 600px) {
      .ms-header-inner { display: flex; gap: 8px; }
      .ms-utilities { gap: 8px; }
      .ms-menu, .ms-search-trigger, .ms-github, .ms-theme-toggle {
        display: inline-flex; min-inline-size: 40px; min-block-size: 40px; color: var(--ms-ink);
      }
      .ms-nav:not(:popover-open) { display: none; }
      .ms-nav:popover-open {
        position: fixed; inset: calc(var(--ms-header) + 6px) var(--ms-gutter) auto auto;
        display: grid; gap: 2px; inline-size: min(248px, 90vw); padding: 6px;
        box-shadow: var(--ms-shadow); border: 1px solid var(--ms-hairline);
        background: var(--ms-surface); border-radius: var(--ms-radius);
      }
      .ms-nav a { padding-inline: 14px; min-height: 44px; color: var(--ms-ink); }
      .ms-nav a[aria-current="page"] { color: var(--ms-accent); }
    }

    .ms-palette-option[data-has-copy="true"] { display: grid; gap: 5px; }
    .ms-palette-copy + .ms-palette-detail {
      text-align: start; white-space: normal; font: 500 12px/1.45 var(--ms-font);
    }
  }
}
`

export const docSidebarNavStyles: string = `
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    motive-doc-sections { display: block; }
    .ms-lesson-page .ms-doc-section { font: 400 13px/1.45 var(--ms-font); }
    .ms-lesson-page .ms-doc-section + .ms-doc-section {
      margin-block-start: 4px; padding-block-start: 4px; border-block-start: 1px solid var(--ms-hairline);
    }
    .ms-lesson-page .ms-doc-section .ms-doc-section-title:has(a) {
      margin: 0; padding: 0; text-transform: none; letter-spacing: normal;
    }
    .ms-lesson-page .ms-doc-section .ms-doc-section-title a {
      font: 650 14px/1.4 var(--ms-font); color: var(--ms-ink); padding-block: 5px;
    }
    .ms-lesson-page .ms-doc-section .ms-doc-section-title a:is(:hover,[aria-current]) {
      color: var(--ms-accent);
    }
    .ms-lesson-page .ms-upcoming {
      margin-block-start: 12px; border-block-start: 1px solid var(--ms-hairline);
    }
    .ms-lesson-page .ms-upcoming summary {
      padding: 10px 2px; color: var(--ms-ink-muted); font: 550 13px/1.45 var(--ms-font);
    }
    .ms-lesson-page .ms-upcoming .ms-doc-section { margin: 0; padding: 0; border: 0; }
    .ms-lesson-page .ms-upcoming .ms-doc-section-title a {
      font: 480 13px/1.45 var(--ms-font); color: var(--ms-ink-muted); padding-block: 5px;
    }
    .ms-lesson-page .ms-doc-section > ul {
      margin-inline-start: 11px; padding-inline-start: 4px; border-inline-start: 1px solid var(--ms-hairline);
    }
    .ms-lesson-page .ms-lesson-drawer .ms-doc-section a { min-block-size: 44px; }
    :is(.ms-lesson-sidebar, .ms-lesson-drawer nav) {
      --rail-thumb: color-mix(in srgb, var(--ms-ink-muted) 36%, transparent);
      scroll-padding-block: 44px; scrollbar-width: thin; scrollbar-color: var(--rail-thumb) transparent;
    }
    :is(.ms-lesson-sidebar, .ms-lesson-drawer nav)::-webkit-scrollbar { width: 6px; }
    :is(.ms-lesson-sidebar, .ms-lesson-drawer nav)::-webkit-scrollbar-track { background: transparent; }
    :is(.ms-lesson-sidebar, .ms-lesson-drawer nav)::-webkit-scrollbar-thumb {
      background: var(--rail-thumb); border-radius: 6px;
    }
  }
}
`
