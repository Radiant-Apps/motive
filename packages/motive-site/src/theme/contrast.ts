import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import {
  contrastRatio,
  verifyThemeContrast,
  visions,
  type Vision,
} from "@radiantops/motive-workbench/Theme"
import { siteTokens, workbenchColors, type SiteColorToken, type SiteColors } from "./tokens.js"

const backgrounds = [
  "canvas",
  "surface",
  "surface-raised",
  "well",
  "code-bg",
  "accent-soft",
  "accent-subtle",
  "ok-soft",
  "warn-soft",
  "error-soft",
] as const
const text = ["ink", "ink-muted", "accent", "ok", "warn", "error"] as const
const graphics = ["border", ...text] as const
const syntax = [
  "syn-keyword",
  "syn-type",
  "syn-string",
  "syn-number",
  "syn-comment",
  "syn-punct",
  "syn-operator",
  "syn-fn",
] as const

export interface SiteContrastCheck {
  readonly foreground: SiteColorToken
  readonly background: SiteColorToken
  readonly vision: Vision
  readonly ratio: number
  readonly minimum: 3 | 4.5
}

/** Use partial overrides to exercise the same matrix against a proposed edit.
 * Syntax also appears on the brush and illegal-read backgrounds. */
export function verifySiteThemeContrast(polarity: ResolvedPolarity, overrides: Partial<SiteColors> = {}) {
  const colors = { ...siteTokens[polarity], ...overrides }
  const checks: SiteContrastCheck[] = []
  for (const vision of visions) {
    const check = (foreground: SiteColorToken, background: SiteColorToken, minimum: 3 | 4.5) => {
      const ratio = contrastRatio(colors[foreground], colors[background], vision)
      checks.push({ foreground, background, vision, ratio, minimum })
    }
    for (const background of backgrounds) {
      for (const foreground of text) check(foreground, background, 4.5)
      for (const foreground of graphics) check(foreground, background, 3)
    }
    for (const background of ["code-bg", "accent-subtle", "accent-soft", "error-soft"] as const) {
      for (const foreground of syntax) check(foreground, background, 4.5)
    }
    check("on-accent", "accent", 4.5)
  }
  const failures = checks.filter(({ ratio, minimum }) => !(ratio >= minimum))
  const workbench = verifyThemeContrast(polarity, workbenchColors(polarity, colors))
  return { polarity, checks, failures, workbench, passed: failures.length === 0 && workbench.passed }
}
