import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import {
  colorTokens,
  gamutMap,
  innerRadius,
  oklchToSrgb,
  type ColorToken,
  type Oklch,
  type ThemeColors,
} from "@radiantops/motive-workbench/Theme"
import * as Records from "effect/Record"

// Hairlines divide related material. Only "border" conveys a control's shape.
const light = {
  canvas: [0.9818, 0.0054, 95.1],
  surface: [1, 0, 95],
  "surface-raised": [1, 0, 95],
  well: [0.962, 0.006, 88],
  "code-bg": [0.962, 0.006, 88],
  hairline: [0.875, 0.006, 90],
  border: [0.57, 0.014, 260],
  ink: [0.18, 0.008, 260],
  "ink-muted": [0.452, 0.019, 260],
  accent: [0.465, 0.202, 258],
  "accent-soft": [0.919, 0.041, 258],
  "accent-subtle": [0.938, 0.03, 258],
  "on-accent": [1, 0, 95],
  ok: [0.423, 0.088, 161],
  "ok-soft": [0.947, 0.032, 162],
  warn: [0.43, 0.105, 60],
  "warn-soft": [0.955, 0.047, 81],
  error: [0.45, 0.173, 23],
  "error-soft": [0.943, 0.029, 23],
  "syn-keyword": [0.443, 0.171, 262],
  "syn-type": [0.403, 0.079, 205],
  "syn-string": [0.421, 0.093, 158],
  "syn-number": [0.448, 0.12, 48],
  "syn-comment": [0.473, 0.018, 255],
  "syn-punct": [0.413, 0.025, 252],
  "syn-operator": [0.377, 0.083, 258],
  "syn-fn": [0.432, 0.11, 20],
} satisfies Record<string, Oklch>

export type SiteColorToken = keyof typeof light
export type SiteColors = Readonly<Record<SiteColorToken, Oklch>>

const dark: SiteColors = {
  canvas: [0.1392, 0.0097, 261.8],
  surface: [0.182, 0.015, 262],
  "surface-raised": [0.226, 0.019, 262],
  well: [0.149, 0.013, 262],
  "code-bg": [0.149, 0.013, 262],
  hairline: [0.31, 0.021, 262],
  border: [0.598, 0.018, 260],
  ink: [0.962, 0.005, 260],
  "ink-muted": [0.752, 0.023, 256],
  accent: [0.74, 0.153, 258],
  "accent-soft": [0.305, 0.064, 255],
  "accent-subtle": [0.238, 0.048, 255],
  "on-accent": [0.125, 0.021, 260],
  ok: [0.774, 0.12, 163],
  "ok-soft": [0.246, 0.038, 164],
  warn: [0.825, 0.132, 75],
  "warn-soft": [0.249, 0.037, 70],
  error: [0.777, 0.131, 22],
  "error-soft": [0.253, 0.049, 22],
  "syn-keyword": [0.762, 0.138, 256],
  "syn-type": [0.821, 0.092, 203],
  "syn-string": [0.795, 0.112, 159],
  "syn-number": [0.816, 0.119, 70],
  "syn-comment": [0.693, 0.023, 258],
  "syn-punct": [0.762, 0.021, 252],
  "syn-operator": [0.814, 0.063, 258],
  "syn-fn": [0.806, 0.106, 36],
}

// Both the stylesheet and contrast checks use these exact display pigments.
export const siteTokens: Readonly<Record<ResolvedPolarity, SiteColors>> = {
  light: Records.map(light, gamutMap),
  dark: Records.map(dark, gamutMap),
}

export function siteThemeColor(polarity: ResolvedPolarity): string {
  const channels = oklchToSrgb(siteTokens[polarity].canvas)
  return (
    "#" +
    channels
      .map((n) =>
        Math.round(n * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  )
}

// Retain the workbench's ordered visit-count ramp. Explicitly project its
// semantic aliases here so the verifier checks the same paint used by SVG.
const diagram = {
  canvas: "well",
  surface: "surface",
  "surface-subtle": "canvas",
  "surface-raised": "surface-raised",
  "surface-inset": "well",
  hairline: "hairline",
  border: "border",
  ink: "ink",
  muted: "ink-muted",
  accent: "accent",
  "accent-soft": "accent-soft",
  "accent-subtle": "accent-subtle",
  "on-accent": "on-accent",
  success: "ok",
  error: "error",
  warning: "warn",
  text: "ink",
  "text-muted": "ink-muted",
  action: "accent",
  focus: "accent",
  "node-fill": "surface-raised",
  "node-border": "border",
  "compound-fill": "surface",
  "header-fill": "canvas",
  "region-separator": "border",
  "initial-dot": "ink",
  history: "ink-muted",
  done: "ok",
  rejected: "error",
  active: "accent",
  "active-fill": "accent-soft",
  "active-plane": "accent-subtle",
  entered: "accent",
  exited: "warn",
  route: "border",
  candidate: "ink-muted",
  executed: "accent",
  "executed-ink": "on-accent",
  "heat-0": "surface",
} as const satisfies Record<Exclude<ColorToken, `heat-${1 | 2 | 3 | 4}`>, SiteColorToken>

export function workbenchColors(polarity: ResolvedPolarity, colors = siteTokens[polarity]): ThemeColors {
  return { ...colorTokens(polarity), ...Records.map(diagram, (token) => colors[token]) }
}

function colors(polarity: ResolvedPolarity) {
  return Object.entries(siteTokens[polarity])
    .map(([name, pigment]) => `--ms-${name}: oklch(${pigment.join(" ")});`)
    .join("\n")
}

const shell = {
  ...diagram,
  background: "canvas",
  divider: "hairline",
  "border-strong": "border",
  selected: "accent-soft",
  danger: "error",
} satisfies Record<string, SiteColorToken>
const aliases = Object.entries(shell)
  .map(([name, token]) => `--motive-${name}: var(--ms-${token});`)
  .join("\n")
const outer = 12
const inset = 4
const inner = innerRadius(outer, inset)

// StatechartDiagram installs unlayered styles at its own root. Keep just the
// embedded theme bridge unlayered, with enough specificity for either polarity.
export const siteThemeCss = `
@font-face {
  font-family: "Plus Jakarta Sans"; font-weight: 400 800; font-display: swap;
  src: url("/assets/fonts/plus-jakarta-sans-var.woff2") format("woff2");
}
@font-face {
  font-family: "Plus Jakarta Sans Fallback"; src: local("Arial"), local("Liberation Sans");
  size-adjust: 105%; ascent-override: 98.86%; descent-override: 21.14%; line-gap-override: 0%;
}
@font-face {
  font-family: "Instrument Serif"; font-style: italic; font-weight: 400; font-display: swap;
  src: url("/assets/fonts/instrument-serif-italic.woff2") format("woff2");
}
@font-face {
  font-family: "JetBrains Mono"; font-weight: 400 600; font-display: swap;
  src: url("/assets/fonts/jetbrains-mono-var.woff2") format("woff2");
}
@font-face {
  font-family: "JetBrains Mono Fallback"; src: local("Courier New"), local("Liberation Mono");
  size-adjust: 100%; ascent-override: 102%; descent-override: 30%; line-gap-override: 0%;
}
@layer site-tokens {
  [data-motive-site] {
    --ms-font: "Plus Jakarta Sans", "Plus Jakarta Sans Fallback", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --ms-serif: "Instrument Serif", Georgia, serif;
    --ms-mono: "JetBrains Mono", "JetBrains Mono Fallback", ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
    --ms-header: 52px;
    --ms-radius: ${outer}px;
    --ms-inset: ${inset}px;
    --ms-inner: ${inner}px;
    --ms-key: ${innerRadius(inner, inset)}px;
    --ms-gutter: clamp(12px, 4vw, 64px);
    --ms-page: 1360px;
    --ms-measure: 62ch;
  }
  [data-motive-site], [data-motive-site][data-polarity="light"],
  html[data-motive-theme="light"]:not([data-hydrated="true"]) [data-motive-site] {
    color-scheme: light;
    ${colors("light")}
    --ms-horizon: oklch(.74 .055 80 / .1);
    --ms-shadow: 0 1px 2px rgb(30 33 39 / .05), 0 8px 28px rgb(30 33 39 / .045);
    --ms-key-shadow: inset 0 -1px 0 rgb(30 33 39 / .09), 0 1px 2px rgb(30 33 39 / .06);
  }
  [data-motive-site][data-polarity="dark"],
  html[data-motive-theme="dark"]:not([data-hydrated="true"]) [data-motive-site] {
    color-scheme: dark;
    ${colors("dark")}
    --ms-horizon: oklch(.42 .116 264 / .32);
    --ms-shadow: inset 0 1px 0 oklch(1 0 0 / .06), 0 18px 64px rgb(0 0 0 / .28);
    --ms-key-shadow: inset 0 1px 0 rgb(255 255 255 / .05), 0 1px 3px rgb(0 0 0 / .18);
  }
  /* The last floor loses its lamps with the power, whichever theme the page is in.
     A page-wide :has() here would restyle everything each time the machine commits. */
  [data-motive-site] .ms-machine[data-dark] :is(.ms-stage, .ms-floor, .ms-cues),
  [data-motive-site] .ms-header[data-dark] {
    color-scheme: dark;
    ${colors("dark")}
    /* The page sets the focus ring's color above these, for its own theme. */
    --motive-focus: var(--ms-accent);
    --ms-key-shadow: none;
  }
  @media (forced-colors: active) {
    html[data-motive-theme] [data-motive-site][data-polarity], [data-motive-site][data-polarity], [data-motive-site] {
      ${Object.keys(light)
        .map((key) => {
          const system =
            key === "accent"
              ? "Highlight"
              : key === "on-accent"
                ? "HighlightText"
                : ["well", "canvas", "surface", "surface-raised", "code-bg", "accent-subtle"].includes(
                      key,
                    ) || key.endsWith("-soft")
                  ? "Canvas"
                  : "CanvasText"
          return `--ms-${key}: ${system};`
        })
        .join("\n")}
      --ms-shadow: none;
      --ms-key-shadow: none;
    }
  }
}
[data-motive-site][data-polarity] :is(.motive-wb, [data-motive-theme]) {
  ${aliases}
  --motive-font-sans: var(--ms-font);
  --motive-font-mono: var(--ms-mono);
  --motive-radius: var(--ms-inner);
}
`
