import type { ResolvedPolarity } from "../Contracts.js"
import { colorTokens, type ColorToken, type Oklch, type ThemeColors } from "./Palette.js"

export type Rgb = readonly [red: number, green: number, blue: number]
export type Vision = "standard" | "protanopia" | "deuteranopia" | "tritanopia"
export const visions: readonly Vision[] = ["standard", "protanopia", "deuteranopia", "tritanopia"]

/** CSS Color 4, D65 OKLab inverse, then XYZ to linear sRGB.
 * https://www.w3.org/TR/css-color-4/#color-conversion-code */
function linear([lightness, chroma, hue]: Oklch): Rgb {
  const radians = (hue * Math.PI) / 180
  const a = chroma * Math.cos(radians)
  const b = chroma * Math.sin(radians)
  const l = (lightness + 0.3963377773761749 * a + 0.2158037573099136 * b) ** 3
  const m = (lightness - 0.1055613458156586 * a - 0.0638541728258133 * b) ** 3
  const s = (lightness - 0.0894841775298119 * a - 1.2914855480194092 * b) ** 3
  const x = 1.2268798758459243 * l - 0.5578149944602171 * m + 0.2813910456659647 * s
  const y = -0.0405757452148008 * l + 1.112286803280317 * m - 0.0717110580655164 * s
  const z = -0.0763729366746601 * l - 0.4214933324022432 * m + 1.5869240198367816 * s
  return [
    (12831 * x - 1974 * z) / 3959 - (329 * y) / 214,
    (-851781 * x + 1648619 * y + 36519 * z) / 878810,
    (705 * x - 2585 * y) / 12673 + (705 * z) / 667,
  ]
}

function inGamut(rgb: Rgb): boolean {
  return rgb.every((channel) => channel >= -1e-12 && channel <= 1 + 1e-12)
}

/** Reduce only chroma to the display boundary. Emit the same mapped token
 * to CSS and the verifier, including on wide-gamut displays. */
export function gamutMap(color: Oklch): Oklch {
  const [l, c, h] = color
  if (!color.every(Number.isFinite) || c < 0) throw new RangeError("Invalid OKLCH color")
  if (l >= 1 || l <= 0) return [Math.max(0, Math.min(1, l)), 0, h]
  if (inGamut(linear(color))) return color
  let low = 0
  let high = Math.min(c, 1)
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2
    if (inGamut(linear([l, mid, h]))) low = mid
    else high = mid
  }
  return [l, low, h]
}

function clamp(channel: number): number {
  return Math.max(0, Math.min(1, channel))
}

function encode(channel: number): number {
  const v = clamp(channel)
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
}

function decode(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

export function oklchToSrgb(color: Oklch): Rgb {
  const [r, g, b] = linear(gamutMap(color))
  return [encode(r), encode(g), encode(b)]
}

/** Full dichromacy in linear light. Viénot (1999) uses one plane for L/M.
 * Brettel (1997) needs two planes for S, selected by the RGB dot product.
 * Smith–Pokorny projection coefficients from Nicolas Burrus, public domain.
 * https://github.com/DaltonLens/libDaltonLens/blob/master/libDaltonLens.c */
export function simulateCvd([r, g, b]: Rgb, vision: Vision): Rgb {
  switch (vision) {
    case "standard":
      return [r, g, b]
    case "protanopia": {
      const y = 0.11238 * r + 0.88762 * g
      return [y, y, clamp(b + 0.00401 * (r - g))]
    }
    case "deuteranopia": {
      const y = 0.29275 * r + 0.70725 * g
      return [y, y, clamp(b + 0.02234 * (g - r))]
    }
    case "tritanopia":
      return 0.03901 * r - 0.02788 * g - 0.01113 * b >= 0
        ? [
            clamp(1.01277 * r + 0.13548 * g - 0.14826 * b),
            clamp(-0.01243 * r + 0.86812 * g + 0.14431 * b),
            clamp(0.07589 * r + 0.805 * g + 0.11911 * b),
          ]
        : [
            clamp(0.93678 * r + 0.18979 * g - 0.12657 * b),
            clamp(0.06154 * r + 0.81526 * g + 0.1232 * b),
            clamp(-0.37562 * r + 1.12767 * g + 0.24796 * b),
          ]
  }
}

/** Input is gamma-encoded sRGB, normalized to [0,1].
 * https://www.w3.org/TR/WCAG22/#dfn-relative-luminance */
export function relativeLuminance([r, g, b]: Rgb, vision: Vision = "standard"): number {
  const [red, green, blue] = simulateCvd([decode(r), decode(g), decode(b)], vision)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrastRatio(foreground: Oklch, background: Oklch, vision: Vision = "standard"): number {
  const a = relativeLuminance(oklchToSrgb(foreground), vision)
  const b = relativeLuminance(oklchToSrgb(background), vision)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const surfaces: readonly ColorToken[] = [
  "canvas",
  "surface",
  "surface-raised",
  "surface-inset",
  "surface-subtle",
  "accent-soft",
  "accent-subtle",
  "active-fill",
  "active-plane",
  "node-fill",
  "compound-fill",
  "header-fill",
  "heat-0",
  "heat-1",
  "heat-2",
  "heat-3",
  "heat-4",
]
const text: readonly ColorToken[] = [
  "ink",
  "text",
  "muted",
  "text-muted",
  "accent",
  "action",
  "success",
  "error",
  "warning",
  "entered",
  "exited",
  "done",
  "rejected",
  "history",
  "active",
  "executed",
]
const graphics: readonly ColorToken[] = [
  "border",
  "node-border",
  "region-separator",
  "focus",
  "initial-dot",
  "route",
  "candidate",
  "executed",
  "active",
  "entered",
  "exited",
  "done",
  "rejected",
  "history",
]

export interface ContrastCheck {
  readonly foreground: ColorToken
  readonly background: ColorToken
  readonly vision: Vision
  readonly ratio: number
  readonly minimum: 3 | 4.5
}

/** Require every foreground to work even on the hottest retained-count plane. */
export function verifyThemeContrast(
  polarity: ResolvedPolarity,
  colors: ThemeColors = colorTokens(polarity),
) {
  const checks: ContrastCheck[] = []
  for (const vision of visions) {
    const check = (foreground: ColorToken, background: ColorToken, minimum: 3 | 4.5) => {
      const ratio = contrastRatio(colors[foreground], colors[background], vision)
      checks.push({ foreground, background, vision, ratio, minimum })
    }
    for (const background of surfaces) {
      for (const foreground of text) check(foreground, background, 4.5)
      for (const foreground of graphics) check(foreground, background, 3)
    }
    check("on-accent", "accent", 4.5)
    check("executed-ink", "executed", 4.5)
    check("executed-ink", "active", 4.5)
  }
  const failures = checks.filter((check) => !(check.ratio >= check.minimum))
  return { polarity, checks, failures, passed: failures.length === 0 }
}
