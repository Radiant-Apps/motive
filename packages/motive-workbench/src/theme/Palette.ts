import * as Records from "effect/Record"
import type { ResolvedPolarity } from "../Contracts.js"

/** Lightness in [0, 1], chroma and hue in degrees. */
export type Oklch = readonly [lightness: number, chroma: number, hue: number]

/** Opaque pigment values, ordered from the deepest recess to the raised plane.
 * A hairline only subdivides a surface. Meaningful contours use "border". */
export const palette = {
  light: {
    paper0: [0.952, 0.004, 85],
    paper1: [0.97, 0.003, 85],
    paper2: [0.985, 0.0016, 95],
    paper3: [1, 0, 0],
    rule: [0.879, 0.006, 80],
    outline: [0.57, 0.017, 260],
    slate: [0.445, 0.025, 258],
    carbon: [0.245, 0.021, 260],
    blue: [0.477, 0.171, 263],
    wash: [0.947, 0.025, 262],
    mist: [0.973, 0.012, 262],
    reverse: [1, 0, 0],
    pine: [0.408, 0.075, 163],
    brick: [0.451, 0.152, 24],
    umber: [0.435, 0.094, 55],
    tint1: [0.962, 0.013, 261],
    tint2: [0.94, 0.024, 261],
    tint3: [0.918, 0.036, 261],
    tint4: [0.896, 0.05, 261],
  },
  dark: {
    paper0: [0.178, 0.012, 263],
    paper1: [0.207, 0.014, 263],
    paper2: [0.238, 0.015, 263],
    paper3: [0.27, 0.016, 263],
    rule: [0.35, 0.016, 263],
    outline: [0.612, 0.021, 259],
    slate: [0.739, 0.022, 258],
    carbon: [0.948, 0.008, 252],
    blue: [0.789, 0.099, 263],
    wash: [0.308, 0.056, 263],
    mist: [0.25, 0.034, 263],
    reverse: [0.192, 0.036, 260],
    pine: [0.789, 0.106, 164],
    brick: [0.797, 0.113, 24],
    umber: [0.805, 0.101, 61],
    tint1: [0.24, 0.024, 261],
    tint2: [0.267, 0.036, 261],
    tint3: [0.294, 0.048, 261],
    tint4: [0.321, 0.06, 261],
  },
} satisfies Record<ResolvedPolarity, Record<string, Oklch>>

type Pigment = keyof typeof palette.light

/** The public workbench surface. Diagram roles inherit these values. */
export function roles(polarity: ResolvedPolarity) {
  const light = polarity === "light"
  return {
    canvas: light ? "paper2" : "paper0",
    surface: light ? "paper3" : "paper1",
    "surface-subtle": light ? "paper1" : "paper2",
    "surface-raised": "paper3",
    "surface-inset": light ? "paper0" : "paper1",
    hairline: "rule",
    border: "outline",
    ink: "carbon",
    muted: "slate",
    accent: "blue",
    "accent-soft": "wash",
    "accent-subtle": "mist",
    "on-accent": "reverse",
    success: "pine",
    error: "brick",
    warning: "umber",
    "heat-1": "tint1",
    "heat-2": "tint2",
    "heat-3": "tint3",
    "heat-4": "tint4",
  } satisfies Record<string, Pigment>
}

export const semantics = {
  text: "ink",
  "text-muted": "muted",
  action: "accent",
  focus: "accent",
  "node-fill": "surface-raised",
  "node-border": "border",
  "compound-fill": "surface",
  "header-fill": "surface-subtle",
  "region-separator": "border",
  "initial-dot": "ink",
  history: "muted",
  done: "success",
  rejected: "error",
  active: "accent",
  "active-fill": "accent-soft",
  "active-plane": "accent-subtle",
  entered: "accent",
  exited: "warning",
  route: "border",
  candidate: "muted",
  executed: "accent",
  "executed-ink": "on-accent",
  "heat-0": "surface",
} satisfies Record<string, keyof ReturnType<typeof roles>>

type Role = keyof ReturnType<typeof roles>
export type ColorToken = Role | keyof typeof semantics
export type ThemeColors = Readonly<Record<ColorToken, Oklch>>

export function colorTokens(polarity: ResolvedPolarity): ThemeColors {
  const pigments = palette[polarity]
  const base = roles(polarity)
  const resolve = (role: Role) => pigments[base[role]]
  return {
    ...Records.map(base, (key) => pigments[key]),
    ...Records.map(semantics, resolve),
  }
}
