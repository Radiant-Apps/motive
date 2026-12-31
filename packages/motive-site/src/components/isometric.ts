import type { View } from "effect/ui"
import type { SiteView } from "./Html.js"

/** The marble machine's own camera, 45 degrees round and 33 up, drawn without perspective. */
const elevation = (33 * Math.PI) / 180
const across = Math.SQRT1_2
const down = Math.SQRT1_2 * Math.sin(elevation)
const up = Math.cos(elevation)

export type Flat = readonly [x: number, z: number]
export type Spot = readonly [x: number, y: number, z: number]
export type Material = "body" | "brass" | "steel" | "enamel" | "paper"
/**
 * How a shadow fades across its edge, from the inside out. It is the profile of a blur of seven
 * pixels, painted as a gradient, because WebKit ignores a CSS filter on a shape inside a drawing and
 * would leave an iPhone with a hard edge. It costs Chromium about what the blur did.
 */
const falloff = [1, 0.946, 0.858, 0.704, 0.5, 0.296, 0.142, 0.054, 0]
/** How far that reaches to either side of the edge, in the drawing's own pixels. */
const reach = 15
/** Pixels between two lines on the ground that stand one unit apart along x or z. */
const apart = (2 * across * down) / Math.hypot(across, down)

/** A rounded rectangle seen from above. */
export interface Footprint {
  readonly x?: number
  readonly z?: number
  readonly hx: number
  readonly hz: number
  readonly r?: number
}
export interface Solid extends Footprint {
  readonly y?: number
  readonly h: number
  readonly material?: Material
}

const radians = Math.PI / 180
const step = 15
/** Points round a footprint in order of the way each one faces, in degrees from +x towards +z. */
function outline({ x = 0, z = 0, hx, hz, r = 0.3 }: Footprint, from = 0, to = 360) {
  const points: Array<{ readonly angle: number; readonly at: Flat }> = []
  for (let corner = Math.floor(from / 90); corner * 90 < to; corner++) {
    const side = ((corner % 4) + 4) % 4
    const cx = x + (side === 0 || side === 3 ? hx - r : r - hx)
    const cz = z + (side < 2 ? hz - r : r - hz)
    for (let angle = corner * 90; angle <= corner * 90 + 90; angle += step)
      if (angle >= from && angle <= to)
        points.push({
          angle,
          at: [cx + r * Math.cos(angle * radians), cz + r * Math.sin(angle * radians)],
        })
  }
  return points
}
/** The footprint of a straight slot between two points on one axis. */
const slot = ([ax, az]: Flat, [bx, bz]: Flat, half: number): Footprint => ({
  x: (ax + bx) / 2,
  z: (az + bz) / 2,
  hx: Math.abs(ax - bx) / 2 + half,
  hz: Math.abs(az - bz) / 2 + half,
  r: half,
})

/** Shapes in painting order. Lists stay flat, because an element takes one level of them. */
export type Shapes<Msg> = ReadonlyArray<View.Content<Msg>>

export interface Sheet {
  /** Pixels to one unit, and where the origin lands. */
  readonly scale: number
  readonly x: number
  readonly y: number
  /** Unique within the page. Gradients and clips take their names from it. */
  readonly id: string
}

/** Where a spot lands on the page, for the paint and for a stylesheet that moves it. */
export const camera =
  ({ scale, x: left, y: top }: Omit<Sheet, "id">) =>
  ([x, y, z]: Spot) =>
    [left + (x - z) * across * scale, top + ((x + z) * down - y * up) * scale] as const

/** One drawing's tools. Every shape is painted by the stylesheet, so a theme change repaints it. */
export function isometric<Msg>(h: SiteView<Msg>, sheet: Sheet) {
  type Part = Shapes<Msg>
  const { scale } = sheet
  const place = camera(sheet)
  const print = (value: number) => String(Math.round(value * 10) / 10)
  const point = (spot: Spot) => place(spot).map(print).join(" ")
  const area = (spots: readonly Spot[]) => "M" + spots.map(point).join("L") + "Z"
  const line = (spots: readonly Spot[]) => "M" + spots.map(point).join("L")
  const lift = (footprint: Footprint, y: number) =>
    area(outline(footprint).map(({ at: [x, z] }): Spot => [x, y, z]))
  const shape = (d: string, name: string) => h.path.class(name).attr("d", d)
  const paint = (name: string) => "url(#" + sheet.id + "-" + name + ")"

  /** A circle lying flat. */
  const ring = ([x, y, z]: Spot, radius: number, name: string) => {
    const [cx, cy] = place([x, y, z])
    return h.ellipse.class(name).attrs({
      cx: print(cx),
      cy: print(cy),
      rx: print(radius * scale),
      ry: print(radius * scale * Math.sin(elevation)),
    })
  }

  /** The visible side, from the left edge round the front corner to the right edge. */
  function wall(footprint: Footprint, y: number, height: number, turned: boolean): Part {
    const front = outline(footprint, -45, 135)
    const strips: Array<{ tone: number; points: Flat[] }> = []
    for (const [index, { angle, at }] of front.slice(1).entries()) {
      const last = front[index]!
      const middle = (angle + last.angle) / 2
      // A turned part shades all the way round. A milled one has two flat faces and a soft corner.
      const share = turned ? (middle + 45) / 180 : Math.min(1, Math.max(0, middle / 90))
      const tone = Math.round(share * 6)
      const strip = strips.at(-1)
      if (strip?.tone === tone) strip.points.push(at)
      else strips.push({ tone, points: [last.at, at] })
    }
    return strips.map(({ tone, points }) =>
      shape(
        area([
          ...points.map(([x, z]): Spot => [x, y + height, z]),
          ...points.toReversed().map(([x, z]): Spot => [x, y, z]),
        ]),
        "iso-wall iso-tone-" + tone,
      ),
    )
  }
  const solid = ({ y = 0, h: height, material = "body", ...footprint }: Solid, turned = false): Part => [
    h.g
      .class("iso-" + material)
      .children(
        ...wall(footprint, y, height, turned),
        shape(lift(footprint, y + height), "iso-top"),
        shape(lift(footprint, y + height), "iso-sheen").attr("fill", paint("sheen")),
      ),
  ]

  /** The fade every shadow in this drawing shares, in the shadow's colour or as a mask. */
  const fades = ["soft", "mask"].map((name) =>
    h.radialGradient
      .attr("id", sheet.id + "-" + name)
      .class("iso-" + name)
      .children(
        falloff.map((opacity, i) =>
          h.stop.attrs({ offset: String(i / (falloff.length - 1)), "stop-opacity": String(opacity) }),
        ),
      ),
  )
  /** Lays a shape on the ground at one height, in units of the ground. */
  const ground = (y: number) => {
    const [e, f] = place([0, y, 0])
    const [i, j] = [across * scale, down * scale].map((value) => value.toFixed(3))
    return `matrix(${i} ${j} -${i} ${j} ${print(e)} ${print(f)})`
  }

  return {
    place,
    ring,
    solid,
    /** Shared paint. Put this first in every drawing. */
    defs: h.defs.children(
      ...fades,
      h.linearGradient
        .attrs({ id: sheet.id + "-sheen", x1: "0", y1: "0", x2: "1", y2: "1" })
        .children(
          h.stop.attrs({ offset: "0", "stop-color": "#fff", "stop-opacity": ".2" }),
          h.stop.attrs({ offset: ".55", "stop-color": "#fff", "stop-opacity": ".03" }),
          h.stop.attrs({ offset: "1", "stop-color": "#000", "stop-opacity": ".1" }),
        ),
      h.radialGradient
        .attrs({ id: sheet.id + "-steel", cx: ".46", cy: ".42", r: ".6", fx: ".36", fy: ".24" })
        .children(
          [
            ["0", "#fff"],
            [".16", "#eceef1"],
            [".36", "#a9aeb7"],
            [".56", "#5a5f69"],
            [".78", "#1d2026"],
            [".92", "#41464f"],
            ["1", "#a4a9b2"],
          ].map(([offset, color]) => h.stop.attrs({ offset, "stop-color": color })),
        ),
      h.radialGradient
        .attrs({ id: sheet.id + "-enamel", cx: ".5", cy: ".62", r: ".62", fx: ".62", fy: ".78" })
        .children(
          [
            ["0", "#5f7ee6"],
            [".3", "#2a45bd"],
            [".7", "#14268a"],
            ["1", "#0b1762"],
          ].map(([offset, color]) => h.stop.attrs({ offset, "stop-color": color })),
        ),
      h.radialGradient.attr("id", sheet.id + "-under").children(
        [
          [".52", "1"],
          [".64", ".9"],
          [".74", ".62"],
          [".84", ".28"],
          [".92", ".08"],
          ["1", "0"],
        ].map(([offset, opacity]) => h.stop.attrs({ offset, "stop-opacity": opacity })),
      ),
    ),
    /**
     * A part standing on something darkens it. A blurred box is its fade along x times its fade along
     * z, so one gradient paints the first and a second masks it, and no seam can show. Each is a
     * ring drawn out along the other axis until its sides are straight.
     */
    shadow({ x = 0, z = 0, hx, hz, r = 0 }: Footprint, y = 0): Part {
      const out = reach / apart / scale
      const id = sheet.id + "-at" + [x, y, z].map((value) => value.toFixed(2)).join("_")
      const fade = (name: string, stops: string, half: number, stretch?: string) =>
        h.radialGradient.attrs({
          id: id + name,
          href: "#" + sheet.id + "-" + stops,
          gradientUnits: "userSpaceOnUse",
          cx: stretch === "99 1" ? "0" : String(x),
          cy: stretch === "1 99" ? "0" : String(z),
          fr: Math.max(0, half - out).toFixed(2),
          r: (half + out).toFixed(2),
          gradientTransform: stretch && `scale(${stretch})`,
        })
      const use = (name: string) => "url(#" + id + name + ")"
      if (r >= hx)
        return [
          fade("x", "soft", r),
          h.circle.class("iso-shadow").attrs({
            cx: String(x),
            cy: String(z),
            r: (r + out).toFixed(2),
            fill: use("x"),
            transform: ground(y),
          }),
        ]
      const box = h.rect.attrs({
        x: (x - hx - out).toFixed(2),
        y: (z - hz - out).toFixed(2),
        width: (2 * (hx + out)).toFixed(2),
        height: (2 * (hz + out)).toFixed(2),
      })
      return [
        fade("x", "soft", hx, "1 99"),
        fade("z", "mask", hz, "99 1"),
        h.mask.attrs({ id: id + "m", "mask-type": "alpha" }).children(box.attr("fill", use("z"))),
        box.class("iso-shadow").attrs({ fill: use("x"), mask: use("m"), transform: ground(y) }),
      ]
    },
    drum: ({
      x = 0,
      z = 0,
      r,
      y = 0,
      h: height,
    }: Omit<Solid, "hx" | "hz"> & { readonly r: number }): Part => {
      const body = { x, z, hx: r, hz: r, r }
      const band = (level: number) =>
        shape(
          line(outline(body, -45, 135).map(({ at }): Spot => [at[0], y + height * level, at[1]])),
          "iso-seam",
        )
      return [
        ...solid({ ...body, y, h: height }, true),
        band(0.36),
        band(0.68),
        ring([x, y + height, z], r * 0.8, "iso-glaze").attr("fill", paint("enamel")),
      ]
    },
    /** Slots milled into a surface. Runs that meet are cut as one. */
    groove(
      name: string,
      y: number,
      half: number,
      runs: ReadonlyArray<readonly [Flat, Flat, number?]>,
    ): Part {
      const cut = (share: number, depth: number) =>
        runs.map(([a, b, wide = half]) => lift(slot(a, b, wide * share), y - depth * wide)).join("")
      return [
        shape(cut(1.13, 0), "iso-lip"),
        h.clipPath.attr("id", sheet.id + "-" + name).children(h.path.attr("d", cut(1, 0))),
        h.g
          .attr("clip-path", paint(name))
          .children(
            shape(cut(1, 0), "iso-cut-1"),
            shape(cut(0.86, 0.34), "iso-cut-2"),
            shape(cut(0.66, 0.52), "iso-cut-3"),
            shape(cut(0.36, 0.62), "iso-cut-4"),
          ),
      ]
    },
    /** A flat pocket milled to take a part. Its far walls and its floor show until the part is in. */
    socket(name: string, { x = 0, z = 0, hx, hz, r = 0.16 }: Footprint, y: number, depth: number): Part {
      const cut = { x, z, hx, hz, r }
      const floor = y - depth
      const far = z - hz
      return [
        shape(lift({ x, z, hx: hx + 0.07, hz: hz + 0.07, r: r + 0.07 }, y), "iso-lip"),
        h.clipPath.attr("id", sheet.id + "-" + name).children(h.path.attr("d", lift(cut, y))),
        h.g.attr("clip-path", paint(name)).children(
          shape(lift(cut, y), "iso-cut-4"),
          shape(
            area([
              [x - hx, y, far],
              [x + hx, y, far],
              [x + hx, floor, far],
              [x - hx, floor, far],
            ]),
            "iso-cut-3",
          ),
          shape(lift(cut, floor), "iso-cut-2"),
        ),
      ]
    },
    /** A line scored round a part of a surface. */
    score: (footprint: Footprint, y: number, name = "iso-scribe") => shape(lift(footprint, y), name),
    /** A part laid over a cut surface, open wherever it meets one of these cuts. */
    open: (
      name: string,
      y: number,
      cuts: ReadonlyArray<readonly [Flat, Flat, number]>,
      part: Part,
    ): Part => [
      h.clipPath.attr("id", sheet.id + "-" + name).children(
        h.path.attrs({
          "clip-rule": "evenodd",
          d: "M-999-999H1999V1999H-999Z" + cuts.map(([a, b, wide]) => lift(slot(a, b, wide), y)).join(""),
        }),
      ),
      h.g.attr("clip-path", paint(name)).children(...part),
    ],
    /** The cobalt dish at the end of a run. */
    bowl: ([x, y, z]: Spot, radius: number): Part => [
      ring([x, y, z], radius * 1.1, "iso-rim"),
      ring([x, y, z], radius, "iso-glaze").attr("fill", paint("enamel")),
      ring([x, y - radius * 0.16, z], radius * 0.3, "iso-drain"),
    ],
    /** A steel ball. It is drawn at the origin and carried by a transform, so it can roll. */
    ball(spot: Spot, radius: number, live = true) {
      const [x, y] = place([spot[0], spot[1] + radius * 0.5, spot[2]])
      const size = radius * scale
      return h.g
        .class("iso-ball")
        .attr("data-live", live ? "true" : "false")
        .style({ transform: "translate(" + print(x) + "px," + print(y) + "px)" })
        .children(
          h.ellipse.class("iso-under").attrs({
            cy: print(size * 0.62),
            rx: print(size * 1.05 + 6),
            ry: print(size * 0.56 + 6),
            fill: paint("under"),
          }),
          h.circle.attrs({ r: print(size), fill: paint("steel") }),
          h.ellipse.attrs({
            cx: print(size * -0.3),
            cy: print(size * -0.46),
            rx: print(size * 0.3),
            ry: print(size * 0.17),
            transform: "rotate(-24)",
            fill: "#fff",
          }),
        )
    },
    screw: (spot: Spot): Part => {
      const [x, y, z] = spot
      return [
        ring(spot, 0.17, "iso-screw"),
        shape(
          line([
            [x - 0.1, y, z - 0.06],
            [x + 0.1, y, z + 0.06],
          ]),
          "iso-slot",
        ),
      ]
    },
    /** The journal from the press floor: one stamp to each committed step, running off the right side. */
    tape({
      from,
      to,
      z,
      y,
      hang,
      stamps,
    }: {
      readonly from: number
      readonly to: number
      readonly z: number
      readonly y: number
      readonly hang: number
      readonly stamps: readonly number[]
    }): Part {
      const half = 0.6
      const holes: Array<View.Content<Msg>> = []
      for (let x = from + 0.5; x < to; x += 0.55)
        for (const side of [-1, 1]) holes.push(ring([x, y, z + side * half * 0.8], 0.05, "iso-hole"))
      return [
        shape(lift(slot([from, z - half - 0.12], [from, z + half + 0.12], 0.17), y), "iso-cut-4"),
        shape(
          area([
            [from, y, z - half],
            [to, y, z - half],
            [to, y, z + half],
            [from, y, z + half],
          ]),
          "iso-paper-top",
        ),
        shape(
          area([
            [to, y, z - half],
            [to, y, z + half],
            [to, y - hang, z + half],
            [to, y - hang, z - half],
          ]),
          "iso-paper-side",
        ),
        ...holes,
        ...stamps.flatMap((x) => [
          ring([x, y, z], 0.36, "iso-stamp"),
          ring([x, y, z], 0.08, "iso-stamp iso-stamp-dot"),
        ]),
      ]
    },
    /** Words cut into the face that looks left. */
    engrave: (text: string, [x, y, z]: Spot, size: number, name = "iso-engraving") => {
      const [e, f] = place([x, y, z])
      return h
        .el("text")
        .attrs({
          class: name,
          transform: "matrix(" + [across, down, 0, up, print(e), print(f)].join(" ") + ")",
          "font-size": print(size * scale),
        })
        .children(text)
    },
    /** Words lying flat on a surface, read from the left, or from the right when they run back along z. */
    inscribe: (
      text: string,
      spot: Spot,
      size: number,
      name = "iso-engraving iso-flat",
      along: "x" | "z" = "x",
    ) => {
      const [e, f] = place(spot)
      const run = along === "x" ? [across, down, -across, down] : [across, -down, across, down]
      return h
        .el("text")
        .attrs({
          class: name,
          transform: "matrix(" + [...run, print(e), print(f)].join(" ") + ")",
          "font-size": print(size * scale),
        })
        .children(text)
    },
    /** A flat face of any shape, for the parts that are not boxes. */
    face: (name: string, ...spots: readonly Spot[]) => shape(area(spots), name),
    /** The brass key that holds two parts together across a gap along x. */
    dovetail: ([x, y, z]: Spot, name = "iso-key") => {
      const outline = [
        [-0.98, 0.84],
        [-0.36, 0.62],
        [0.36, 0.62],
        [0.98, 0.84],
      ] as const
      return shape(
        area([
          ...outline.map(([u, v]): Spot => [x + u, y, z - v]),
          ...outline.toReversed().map(([u, v]): Spot => [x + u, y, z + v]),
        ]),
        name,
      )
    },
    /** A thin upright window facing left. Marks on it are given in its own width and height. */
    pane({
      x,
      y,
      z,
      w,
      h: tall,
    }: {
      readonly x: number
      readonly y: number
      readonly z: number
      readonly w: number
      readonly h: number
    }) {
      const face = (footprint: Footprint, depth = 0) =>
        area(outline(footprint).map(({ at: [u, v] }): Spot => [x + u, y + v, z - depth]))
      const whole = { x: w / 2, z: tall / 2, hx: w / 2, hz: tall / 2, r: 0.2 }
      return {
        body: [shape(face(whole, 0.2), "iso-pane-edge"), shape(face(whole), "iso-pane")],
        mark: (footprint: Footprint, name: string) => shape(face(footprint), name),
      }
    },
    /** Edges alone, for a part that is not there. */
    ghost: ({ y = 0, h: height, ...footprint }: Solid) => {
      const front = outline(footprint, -45, 135)
      const edge = (index: number) => {
        const [x, z] = front.at(index)!.at
        return line([
          [x, y + height, z],
          [x, y, z],
        ])
      }
      return shape(
        line(front.map(({ at: [x, z] }): Spot => [x, y, z])) +
          edge(0) +
          edge(-1) +
          edge(Math.floor(front.length / 2)),
        "iso-ghost",
      )
    },
    rule: (name: string, ...spots: readonly Spot[]) => shape(line(spots), name),
  }
}
export type Isometric<Msg> = ReturnType<typeof isometric<Msg>>

/** The machine you wrote, the same plate wherever it is drawn. `at` is the state its ball rests in. */
export type Rest = "first" | "second" | "third"
export function cartridge<Msg>(
  h: SiteView<Msg>,
  iso: Isometric<Msg>,
  name: string,
  {
    x = 0,
    z = 0,
    y,
    size = 1,
    thick = 0.62,
  }: {
    readonly x?: number
    readonly z?: number
    readonly y: number
    readonly size?: number
    readonly thick?: number
  },
  rest: Rest,
  live = true,
) {
  const top = y + thick
  const on = (dx: number, dz: number): Flat => [x + dx * size, z + dz * size]
  const [first, second, third] = [on(-1.95, 1.05), on(1.35, 1.05), on(1.35, -0.95)]
  const [bx, bz] = { first, second, third }[rest]
  const [lx, lz] = on(-1.9, -1.35)
  return h.g.class("iso-cartridge").children(
    ...iso.solid({ x, z, y, hx: 2.95 * size, hz: 2.3 * size, r: 0.42 * size, h: thick }),
    ...iso.groove(name, top, 0.46 * size, [
      [first, second],
      [second, third],
      [first, first, 0.62 * size],
      [second, second, 0.62 * size],
    ]),
    ...iso.bowl([third[0], top, third[1]], 0.86 * size),
    iso.ring([lx, top, lz], 0.24 * size, "iso-bezel"),
    iso.ring([lx, top, lz], 0.15 * size, "iso-lamp"),
    iso.ball([bx, top, bz], 0.42 * size, live),
  )
}
