import type { SiteView } from "../../components/Html.js"
import type { Flat, Footprint, Isometric, Shapes, Spot } from "../../components/isometric.js"
import type { Status } from "./reading.js"

/** The near edge of a rounded plate, from its left corner round the front to its right one. */
function near({ x = 0, z = 0, hx, hz, r = 0.3 }: Footprint): readonly Flat[] {
  const corners = [
    [-1, 1, 135, 90],
    [1, 1, 90, 0],
    [1, -1, 0, -45],
  ] as const
  return corners.flatMap(([across, along, from, to]) =>
    Array.from({ length: (from - to) / 15 + 1 }, (_, i): Flat => {
      const angle = ((from - i * 15) * Math.PI) / 180
      return [x + across * (hx - r) + r * Math.cos(angle), z + along * (hz - r) + r * Math.sin(angle)]
    }),
  )
}

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  return {
    /** Everything above a plate's outline, so what stands in a recess is hidden by its near wall. */
    above: (name: string, footprint: Footprint, y: number, part: Shapes<Msg>) => {
      const edge = near(footprint).map(([x, z]): Spot => [x, y, z])
      const sky = [edge.at(-1)!, edge[0]!].map(([x, , z]): Spot => [x, y + 30, z])
      return h.g
        .key(name)
        .attr("clip-path", "url(#" + id + "-" + name + ")")
        .children(
          h.clipPath.attr("id", id + "-" + name).children(iso.face("in-clip", ...edge, ...sky)),
          ...part,
        )
    },
    /** A sheet of glass with a drawn edge, for the definition, which is not running anywhere. */
    sheet: (footprint: Footprint, y: number, thick: number): Shapes<Msg> => {
      const edge = near(footprint)
      return [
        iso.face(
          "in-sheet in-sheet-side",
          ...edge.map(([x, z]): Spot => [x, y + thick, z]),
          ...edge.toReversed().map(([x, z]): Spot => [x, y, z]),
        ),
        iso.score(footprint, y + thick, "in-sheet"),
      ]
    },
    /** The socket keeps the field's name. The block has the value, and is only there while its state is. */
    field: (
      [x, y, z]: Spot,
      {
        id: key,
        name,
        value,
        last,
        hx,
        size = 0.5,
      }: {
        readonly id: string
        readonly name: string
        /** Null while no active state owns the field. */
        readonly value: string | null
        /** What the block said until now, so it can leave with its value still on it. */
        readonly last: string | null | undefined
        readonly hx: number
        readonly size?: number
      },
    ): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.58, r: 0.16 }
      return [
        ...iso.socket(key, { ...box, hx: hx + 0.03, hz: 0.61 }, y, 0.2),
        iso.inscribe(name, [x - hx + 0.18, y - 0.2, z + 0.18], 0.45, "iso-engraving iso-flat in-vacant"),
        h.g
          .class("iso-part", "in-field")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": key })
          .children(
            ...iso.shadow(box, y),
            ...iso.solid({ ...box, y, h: 0.6, material: "enamel" }),
            iso.engrave(name, [x - hx + 0.28, y + 0.17, z + box.hz], 0.48, "iso-engraving iso-on-enamel"),
            iso.inscribe(value ?? last ?? "", [x - hx + 0.24, y + 0.6, z + 0.2], size, "iso-ink in-value"),
          ),
      ]
    },
    /** A part in the colour of a status. */
    tinted: (status: Status, part: Shapes<Msg>) => h.g.attr("data-status", status).children(...part),
    /** One mark for each Snapshot status, so none of them is told apart by its colour alone. */
    glyph: (status: Status, [x, y, z]: Spot, size: number): Shapes<Msg> => {
      // Upright to the reader, not along the plate, so a cross stays a cross.
      const on = (right: number, low: number): Spot => [
        x + (low + right) * Math.SQRT1_2 * size,
        y,
        z + (low - right) * Math.SQRT1_2 * size,
      ]
      const marks: Readonly<Record<Status, Shapes<Msg>>> = {
        Running: [iso.ring([x, y, z], size * 0.86, "in-line"), iso.ring([x, y, z], size * 0.3, "in-solid")],
        Done: [
          iso.ring([x, y, z], size, "in-solid"),
          iso.rule("in-cut", on(-0.46, 0.02), on(-0.12, 0.44), on(0.48, -0.42)),
        ],
        Error: [
          iso.ring([x, y, z], size * 0.92, "in-line"),
          iso.rule("in-line", on(-0.36, -0.6), on(0.36, 0.6)),
          iso.rule("in-line", on(0.36, -0.6), on(-0.36, 0.6)),
        ],
        Escalated: [iso.face("in-solid", on(0, -1.1), on(0.95, 0.75), on(-0.95, 0.75))],
        Interrupted: [-0.42, 0.42].map((u) =>
          iso.face("in-solid", on(u - 0.2, -0.9), on(u + 0.2, -0.9), on(u + 0.2, 0.9), on(u - 0.2, 0.9)),
        ),
        // A child leaving through the open side of its parent.
        Cancelled: [
          iso.rule(
            "in-line",
            on(0.5, -0.42),
            on(0.5, -0.95),
            on(-0.95, -0.95),
            on(-0.95, 0.95),
            on(0.5, 0.95),
            on(0.5, 0.42),
          ),
          iso.rule("in-line", on(-0.4, 0), on(1.15, 0)),
          iso.rule("in-line", on(0.82, -0.42), on(1.15, 0), on(0.82, 0.42)),
        ],
      }
      return marks[status]
    },
  }
}
