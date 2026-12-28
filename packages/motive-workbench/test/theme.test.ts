import { describe, expect, it } from "vitest"
import {
  colorTokens,
  contrastRatio,
  gamutMap,
  innerRadius,
  oklchToSrgb,
  relativeLuminance,
  simulateCvd,
  themeCss,
  verifyThemeContrast,
  visions,
  type Oklch,
} from "../src/Theme.js"

describe("Motive visual vocabulary", () => {
  const polarities: readonly ("light" | "dark")[] = ["light", "dark"]
  for (const polarity of polarities) {
    const colors = colorTokens(polarity)
    it(`checks every ${polarity} text and graphical role under four viewing conditions`, () => {
      const { checks, failures, passed } = verifyThemeContrast(polarity)
      expect(failures).toEqual([])
      expect(passed).toBe(true)
      for (const vision of visions) {
        const cases = checks.filter((entry) => entry.vision === vision)
        const minimum = (threshold: number) => {
          const ratios = cases.filter((entry) => entry.minimum === threshold).map((entry) => entry.ratio)
          expect(ratios.length).toBeGreaterThan(200)
          return Math.min(...ratios)
        }
        console.info(polarity, vision, cases.length, "pairs, minima", minimum(4.5), minimum(3))
        expect(minimum(4.5)).toBeGreaterThanOrEqual(4.5)
        expect(minimum(3)).toBeGreaterThanOrEqual(3)
      }
    })

    it(`rejects planted ${polarity} text and route regressions independently`, () => {
      const planted: readonly ("ink" | "route")[] = ["ink", "route"]
      for (const foreground of planted) {
        const broken = verifyThemeContrast(polarity, { ...colors, [foreground]: colors.canvas })
        expect(broken.passed).toBe(false)
        const matches = broken.failures.filter(
          (entry) => entry.foreground === foreground && entry.background === "canvas",
        )
        expect(matches.map((entry) => entry.vision)).toEqual(visions)
        expect(matches.every((entry) => entry.ratio === 1)).toBe(true)
      }
    })

    it(`keeps the ${polarity} observed ramp monotone`, () => {
      const levels = [
        colors["heat-0"],
        colors["heat-1"],
        colors["heat-2"],
        colors["heat-3"],
        colors["heat-4"],
      ]
      const sign = polarity === "light" ? -1 : 1
      for (const vision of visions) {
        let previous = -Infinity
        for (const token of levels) {
          const next = relativeLuminance(oklchToSrgb(token), vision) * sign
          expect(next).toBeGreaterThan(previous)
          previous = next
        }
      }
    })
  }

  it("uses W3C sRGB transfer, relative luminance, and hue-preserving gamut reduction", () => {
    const black: Oklch = [0, 0, 0]
    const white: Oklch = [1, 0, 0]
    expect(contrastRatio(black, white)).toBeCloseTo(21, 9)
    expect(contrastRatio(white, black)).toBeCloseTo(21, 9)
    expect(relativeLuminance([0.5, 0.5, 0.5])).toBeCloseTo(0.21404114, 7)
    expect(relativeLuminance([0.04, 0.04, 0.04])).toBeCloseTo(0.04 / 12.92, 10)
    expect(relativeLuminance([1, 0, 0])).toBe(0.2126)
    const red = oklchToSrgb([0.62795536, 0.25768331, 29.233885])
    expect(red[0]).toBeCloseTo(1, 5)
    expect(red[1]).toBeCloseTo(0, 5)
    expect(red[2]).toBeCloseTo(0, 5)
    const mapped = gamutMap([0.61, 0.77, 311])
    expect(mapped[0]).toBe(0.61)
    expect(mapped[1]).toBeGreaterThan(0.1)
    expect(mapped[1]).toBeLessThan(0.77)
    expect(mapped[2]).toBe(311)
    expect(Math.max(...oklchToSrgb(mapped))).toBeCloseTo(1, 7)
    expect(() => gamutMap([NaN, 0, 0])).toThrow(RangeError)
  })

  it("uses both tritan planes and projects red and green in linear light", () => {
    expect(simulateCvd([1, 0, 0], "protanopia")).toEqual([0.11238, 0.11238, 0.00401])
    expect(simulateCvd([0, 1, 0], "deuteranopia")).toEqual([0.70725, 0.70725, 0.02234])
    expect(simulateCvd([1, 0, 0], "tritanopia")).toEqual([1, 0, 0.07589])
    expect(simulateCvd([0, 0, 1], "tritanopia")).toEqual([0, 0.1232, 0.24796])
  })

  it("scopes the palette, fonts, concentric geometry and accessibility media queries", () => {
    expect(innerRadius(12, 4)).toBe(8)
    expect(innerRadius(8, 4)).toBe(4)
    expect(innerRadius(4, 6)).toBe(0)
    for (const key of Object.keys(colorTokens("light"))) expect(themeCss).toContain(`--motive-${key}:`)
    for (const declaration of [
      "[data-motive-theme]",
      "color-scheme: light dark",
      "oklch(",
      "lining-nums tabular-nums",
      "prefers-color-scheme: dark",
      "prefers-reduced-motion: reduce",
      "--motive-duration: 0ms",
      "forced-colors: active",
      "outline: 3px solid Highlight",
      "--motive-radius-badge: 4px",
    ])
      expect(themeCss).toContain(declaration)
    expect(themeCss).not.toMatch(/:root|transition:\s*all|opacity:/)
  })
})
