import type { SiteView } from "../../components/Html.js"
import type { Footprint, Isometric, Shapes, Spot } from "../../components/isometric.js"

export type Outcome = "Paid" | "Cancelled" | "Failed"
type Value = string | number | null
interface Field {
  readonly name: string
  /** Tells apart two sockets for the same field in one drawing. */
  readonly id?: string
  /** Null while no active state owns the field. */
  readonly value: Value
  /** What the block said until now, so it can leave, or turn over, with that still on it. */
  readonly last?: Value | undefined
  readonly hx: number
  readonly label?: number
  readonly size?: number
}

/** Each outcome has its own glaze, lightest where the light falls in. */
const glazes = {
  Paid: ["#7fd3ae", "#2f8f68", "#15573c", "#0b3826"],
  Cancelled: ["#c3cad6", "#7a8494", "#454d5a", "#2a303a"],
  Failed: ["#f0a98c", "#c65a35", "#83301a", "#551b0d"],
} satisfies Record<Outcome, readonly string[]>

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const glow = (at: Spot, radius: number) =>
    iso.ring(at, radius, "cr-halo").attr("fill", "url(#" + id + "-glow)")
  const print = (text: string, at: Spot, size: number, name = "iso-ink", along: "x" | "z" = "x") =>
    iso.inscribe(text, at, size, name, along)
  /** Words on a wall that faces right, which run back along z and so climb the page. */
  const climb = (text: string, spot: Spot, size: number) => {
    const [ox, oy] = iso.place([0, 0, 0])
    const [rx, ry] = iso.place([0, 0, -0.01])
    const [fx, fy] = iso.place([0, -0.01, 0])
    return h
      .el("text")
      .attrs({
        class: "iso-ink",
        transform: `matrix(${[rx - ox, ry - oy, fx - ox, fy - oy, ...iso.place(spot)].map((n) => n.toFixed(4)).join(" ")})`,
        "font-size": String(size * 100),
      })
      .children(text)
  }
  return {
    glow,
    defs: h.defs.children(
      h.radialGradient
        .attr("id", id + "-glow")
        .class("cr-glow")
        .children(
          (
            [
              ["0", ".85"],
              [".45", ".5"],
              [".75", ".16"],
              ["1", "0"],
            ] as const
          ).map(([offset, opacity]) => h.stop.attrs({ offset, "stop-opacity": opacity })),
        ),
      ...Object.entries(glazes).map(([name, colors]) =>
        h.radialGradient
          .attrs({ id: id + "-" + name, cx: ".5", cy: ".62", r: ".62", fx: ".62", fy: ".78" })
          .children(
            colors.map((color, i) =>
              h.stop.attrs({ offset: ["0", ".3", ".7", "1"][i]!, "stop-color": color }),
            ),
          ),
      ),
    ),
    /** The socket keeps the field's name. The block has the value, and is only there while its state is. */
    field: (
      [x, y, z]: Spot,
      { name, id: part = name, value, last, hx, label = 0.48, size = 0.5 }: Field,
    ): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.58, r: 0.16 }
      const lid = (text: Value, kind = "") =>
        iso.inscribe(
          JSON.stringify(text),
          [x - hx + 0.24, y + 0.6, z + size * 0.38],
          size,
          "iso-ink cr-value" + kind,
        )
      const turned = value !== null && last !== undefined && last !== null && last !== value
      return [
        ...iso.socket(part, { ...box, hx: hx + 0.03, hz: 0.61 }, y, 0.24),
        iso.inscribe(
          name,
          [x - hx + 0.16, y - 0.24, z + 0.18],
          label * 0.94,
          "iso-engraving iso-flat cr-vacant",
        ),
        h.g
          .class("iso-part", "cr-part")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": name })
          .children(
            ...iso.shadow(box, y),
            ...iso.solid({ ...box, y, h: 0.6, material: "enamel" }),
            iso.engrave(name, [x - hx + 0.26, y + 0.18, z + box.hz], label, "iso-engraving iso-on-enamel"),
            turned && lid(last, " cr-last"),
            (value ?? last ?? null) !== null && lid(value ?? last ?? null, turned ? " cr-next" : ""),
          ),
      ]
    },
    /**
     * An Activity under glass. The lamp says it is running and the loop round it is its retry. The
     * wire ties it to the state that invoked it.
     */
    pod: ([x, y, z]: Spot, armed: boolean, tie: readonly Spot[]): Shapes<Msg> => {
      const body = { x, z, hx: 1.72, hz: 0.76, r: 0.22 }
      const glass = { ...body, hx: 1.56, hz: 0.6, r: 0.16 }
      const [seat, lid] = [y + 0.52, y + 0.88]
      const lamp = x + 0.98
      const on = (turn: number, r: number): Spot => [
        lamp + r * Math.cos(turn),
        seat,
        z + r * Math.sin(turn),
      ]
      const turns = Array.from({ length: 19 }, (_, i) => (i / 18) * Math.PI * 1.62 - 0.35)
      const tip = turns.at(-1)!
      return [
        ...iso.socket("pod", { ...body, hx: 1.75, hz: 0.79 }, y, 0.24),
        iso.inscribe("ChargeCard", [x - 1.5, y - 0.24, z + 0.18], 0.45, "iso-engraving iso-flat cr-vacant"),
        h.g
          .class("iso-part", "cr-part", "cr-pod")
          .attrs({ "data-in": armed ? "true" : "false", "data-armed": armed ? "" : undefined })
          .children(
            iso.rule("iso-wire", ...tie),
            ...iso.shadow(body, y),
            ...iso.solid({ ...body, y, h: 0.52, material: "steel" }),
            iso.engrave(
              "ChargeCard",
              [x - 1.42, y + 0.14, z + body.hz],
              0.46,
              "iso-engraving iso-on-steel",
            ),
            glow([lamp, seat, z], 0.62),
            iso.ring([lamp, seat, z], 0.2, "iso-bezel"),
            iso.ring([lamp, seat, z], 0.135, "iso-lamp"),
            iso.rule("cr-retry", ...turns.map((turn) => on(turn, 0.4))),
            iso.rule("cr-retry", on(tip - 0.42, 0.54), on(tip, 0.4), on(tip - 0.5, 0.28)),
            iso.inscribe("ChargeRetry", [x - 1.44, seat, z + 0.12], 0.29, "iso-engraving cr-etched"),
            iso.face(
              "cr-glass",
              [x - glass.hx, seat, z + glass.hz],
              [x + glass.hx, seat, z + glass.hz],
              [x + glass.hx, lid, z + glass.hz],
              [x - glass.hx, lid, z + glass.hz],
            ),
            iso.face(
              "cr-glass",
              [x + glass.hx, seat, z + glass.hz],
              [x + glass.hx, seat, z - glass.hz],
              [x + glass.hx, lid, z - glass.hz],
              [x + glass.hx, lid, z + glass.hz],
            ),
            iso.score(glass, lid, "cr-glass"),
          ),
      ]
    },
    /** The dish a run ends in, glazed for its outcome. */
    dish: ([x, y, z]: Spot, radius: number, outcome: Outcome): Shapes<Msg> => [
      iso.ring([x, y, z], radius * 1.1, "iso-rim"),
      iso.ring([x, y, z], radius, "iso-glaze").attr("fill", "url(#" + id + "-" + outcome + ")"),
      iso.ring([x, y - radius * 0.16, z], radius * 0.3, "iso-drain"),
    ],
    /** `Done` or `Error`, let into the wall that faces the reader. */
    badge: (text: string, [x, y, z]: Spot, wide: number, outcome: Outcome) => {
      const plate: Footprint = { x: wide / 2, z: 0.24, hx: wide / 2, hz: 0.24, r: 0.2 }
      return h.g
        .class("cr-badge")
        .attr("data-outcome", outcome)
        .children(
          iso.pane({ x, y, z, w: wide, h: 0.48 }).mark(plate, "cr-badge-plate"),
          iso.engrave(text, [x + 0.2, y + 0.12, z], 0.36, "iso-engraving cr-badge-text"),
        )
    },
    /** A printed label, stamped the way the journal stamps a committed step. */
    plaque: (text: string, [x, y, z]: Spot, hx: number, size: number): Shapes<Msg> => [
      iso.score({ x, z, hx, hz: size * 1.02, r: 0.1 }, y + 0.03, "iso-paper-top"),
      iso.ring([x - hx + size * 0.95, y + 0.03, z], size * 0.56, "iso-stamp"),
      iso.ring([x - hx + size * 0.95, y + 0.03, z], size * 0.13, "iso-stamp iso-stamp-dot"),
      print(text, [x - hx + size * 2, y + 0.03, z + size * 0.36], size),
    ],
    /** A strip of the same paper laid between two spots, with what it carries printed along it. */
    strip: (from: Spot, to: Spot, lines: readonly string[], size: number, lead: number): Shapes<Msg> => {
      const along = from[0] === to[0] ? "z" : "x"
      const half = 0.72
      const at = (run: number, side: number): Spot =>
        along === "x" ? [run, from[1], from[2] + side] : [from[0] + side, from[1], run]
      const [start, end] = along === "x" ? [from[0], to[0]] : [from[2], to[2]]
      const way = Math.sign(end - start)
      const holes = Array.from({ length: Math.floor((Math.abs(end - start) - 0.3) / 0.5) }, (_, i) =>
        [-1, 1].map((side) =>
          iso.ring(at(start + way * (0.4 + i * 0.5), side * half * 0.86), 0.04, "iso-hole"),
        ),
      ).flat()
      return [
        iso.face("iso-paper-top", at(start, -half), at(end, -half), at(end, half), at(start, half)),
        ...holes,
        ...lines.map((text, i) =>
          print(
            text,
            at(start + way * lead, (i - (lines.length - 1) / 2) * size * 1.3 + size * 0.34),
            size,
            "iso-ink",
            along,
          ),
        ),
      ]
    },
    /** The same strip hanging straight down, before the wall that faces left or the one that faces right. */
    drape: (
      faces: "left" | "right",
      [x, y, z]: Spot,
      wide: number,
      drop: number,
      lines: readonly string[],
      size: number,
    ): Shapes<Msg> => {
      const at = (run: number, fall: number): Spot =>
        faces === "left" ? [x + run, y - fall, z] : [x, y - fall, z - run]
      const holes = Array.from({ length: Math.floor((drop - 0.2) / 0.5) }, (_, i) =>
        [0.12, wide - 0.12].map((run) => iso.ring(at(run, 0.35 + i * 0.5), 0.04, "iso-hole")),
      ).flat()
      return [
        iso.face(
          faces === "left" ? "iso-paper-top" : "iso-paper-side",
          at(0, 0),
          at(wide, 0),
          at(wide, drop),
          at(0, drop),
        ),
        ...holes,
        ...lines.map((text, i) => {
          const spot = at(0.34, 0.42 + size + i * size * 1.42)
          return faces === "left" ? iso.engrave(text, spot, size, "iso-ink") : climb(text, spot, size)
        }),
      ]
    },
  }
}
export type Parts<Msg> = ReturnType<typeof parts<Msg>>
