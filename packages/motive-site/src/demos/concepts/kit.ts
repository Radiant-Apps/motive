import type { SiteView } from "../../components/Html.js"
import type { Isometric, Shapes, Spot } from "../../components/isometric.js"

interface Field {
  readonly name: string
  /** Null while no active state owns the field. */
  readonly value: string | null
  /** What the block said until now, so it can leave with its value still on it. */
  readonly last?: string | null | undefined
  readonly hx: number
  readonly size?: number
}
const high = 0.6
const sunk = 0.24

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const light = id + "-glow"
  const glow = (at: Spot, radius: number) =>
    iso.ring(at, radius, "cc-halo").attr("fill", "url(#" + light + ")")
  return {
    defs: h.radialGradient
      .attr("id", light)
      .class("cc-glow")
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
    glow,
    /** The socket keeps the field's name. The block has the value, and is only there while its state is. */
    field: ([x, y, z]: Spot, { name, value, last, hx, size = 0.52 }: Field): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.58, r: 0.16 }
      return [
        ...iso.socket(name, { ...box, hx: hx + 0.03, hz: 0.61 }, y, sunk),
        iso.inscribe(name, [x - hx + 0.16, y - sunk, z + 0.18], 0.45, "iso-engraving iso-flat cc-vacant"),
        h.g
          .class("iso-part", "cc-field")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": name })
          .children(
            ...iso.shadow(box, y),
            ...iso.solid({ ...box, y, h: high, material: "enamel" }),
            iso.engrave(name, [x - hx + 0.28, y + 0.17, z + box.hz], 0.48, "iso-engraving iso-on-enamel"),
            iso.inscribe(
              '"' + (value ?? last ?? "") + '"',
              [x - hx + 0.24, y + high, z + 0.2],
              size,
              "iso-ink cc-value",
            ),
          ),
      ]
    },
    /** A deadline: a dial to say what it is, and a lamp to say that it is armed. */
    timer: ([x, y, z]: Spot, name: string, armed: boolean) => {
      const box = { x, z, hx: 1.24, hz: 0.7, r: 0.2 }
      const lid = y + 0.56
      const [cx, lamp] = [x - 0.44, x + 0.72]
      const on = (turn: number, r: number): Spot => [cx + r * Math.cos(turn), lid, z + r * Math.sin(turn)]
      return h.g
        .class("cc-timer")
        .attr("data-armed", armed ? "" : undefined)
        .children(
          ...iso.shadow(box, y),
          ...iso.solid({ ...box, y, h: 0.56, material: "steel" }),
          iso.engrave(name, [x - box.hx + 0.27, y + 0.16, z + box.hz], 0.44, "iso-engraving iso-on-steel"),
          iso.ring([cx, lid, z], 0.52, "cc-dial"),
          ...Array.from({ length: 12 }, (_, hour) => (hour * Math.PI) / 6).map((turn) =>
            iso.rule("cc-tick", on(turn, 0.39), on(turn, 0.45)),
          ),
          iso.rule("cc-hand", on(-Math.PI / 2, 0.32), [cx, lid, z], on(Math.PI / 6, 0.2)),
          glow([lamp, lid, z], 0.46),
          iso.ring([lamp, lid, z], 0.19, "iso-bezel"),
          iso.ring([lamp, lid, z], 0.125, "iso-lamp"),
        )
    },
  }
}
