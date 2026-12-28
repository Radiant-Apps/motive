/** Browser and server-safe visual vocabulary for the diagram and workbench. */
import type { ResolvedPolarity } from "./Contracts.js"
import { gamutMap } from "./theme/Contrast.js"
import { palette, roles, semantics } from "./theme/Palette.js"

export * from "./theme/Contrast.js"
export { colorTokens, palette, type Oklch, type ColorToken, type ThemeColors } from "./theme/Palette.js"

export function innerRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset)
}

function aliases(tokens: Readonly<Record<string, string>>, prefix = "") {
  return Object.entries(tokens)
    .map(([name, ref]) => `--motive-${name}: var(--motive-${prefix}${ref});`)
    .join("\n")
}

function colors(polarity: ResolvedPolarity) {
  const pigments = Object.entries(palette[polarity]).map(
    ([key, value]) => `--motive-palette-${key}: oklch(${gamutMap(value).join(" ")});`,
  )
  return [...pigments, aliases(roles(polarity), "palette-")].join("\n")
}

const scope = "[data-motive-theme]"
const light = colors("light")
const dark = colors("dark")
const outer = 12
const inner = innerRadius(outer, 4)

/** Install once per document or shadow root. Each data-motive-theme scope
 * independently selects light, dark or system. No document-level resets. */
export const themeCss = `
${scope} {
  color-scheme: light dark;
  ${light}
  ${aliases(semantics)}
  --motive-font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --motive-font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  --motive-title-size: 14px;
  --motive-prose-size: 13px;
  --motive-control-size: 12px;
  --motive-tag-size: 11px;
  --motive-row-height: 32px;
  --motive-toolbar-height: 36px;
  --motive-rule-width: 1px;
  --motive-radius-outer: ${outer}px;
  --motive-radius-inner: ${inner}px;
  --motive-radius-badge: ${innerRadius(inner, 4)}px;
  --motive-duration: 120ms;
  color: var(--motive-ink);
  font-family: var(--motive-font-sans);
  font-size: var(--motive-prose-size);
  font-variant-numeric: lining-nums tabular-nums;
}
${scope}[data-motive-theme="light"] { color-scheme: light; }
${scope}[data-motive-theme="dark"] {
  color-scheme: dark;
  ${dark}
}
@media (prefers-color-scheme: dark) {
  :is([data-motive-theme="system"], [data-motive-theme=""]) {
    ${dark}
  }
}
${scope} :focus-visible {
  outline: 2px solid var(--motive-focus);
  outline-offset: 3px;
}
@media (prefers-reduced-motion: reduce) {
  ${scope} { --motive-duration: 0ms; }
  ${scope} :where(*) {
    animation: none !important;
    transition-duration: 0s !important;
    scroll-behavior: auto !important;
  }
}
@media (forced-colors: active) {
  ${scope}${scope} {
    --motive-canvas: Canvas;
    --motive-surface: Canvas;
    --motive-surface-subtle: Canvas;
    --motive-surface-raised: Canvas;
    --motive-surface-inset: Canvas;
    --motive-accent: Highlight;
    --motive-on-accent: HighlightText;
    --motive-accent-soft: Canvas;
    --motive-accent-subtle: Canvas;
    --motive-focus: Highlight;
    --motive-ink: CanvasText;
    --motive-muted: CanvasText;
    --motive-success: CanvasText;
    --motive-error: CanvasText;
    --motive-warning: CanvasText;
    --motive-border: CanvasText;
    --motive-hairline: CanvasText;
    --motive-heat-1: Canvas;
    --motive-heat-2: Canvas;
    --motive-heat-3: Canvas;
    --motive-heat-4: Canvas;
  }
  ${scope} :focus-visible { outline: 3px solid Highlight; }
  ${scope} svg[data-motive-diagram] { forced-color-adjust: none; }
}
`
