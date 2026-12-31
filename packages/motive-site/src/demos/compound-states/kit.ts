import type { SiteView } from "../../components/Html.js"
import type { Isometric, Shapes, Spot } from "../../components/isometric.js"

type Value = string | number | null
interface Field {
  readonly name: string
  /** Tells apart two sockets for the same field in one drawing. */
  readonly id?: string
  /** Null while no active state owns the field. Leave it out for a block that carries only its name. */
  readonly value?: Value
  /** What the block said until now, so it can leave with its value still on it. */
  readonly last?: Value | undefined
  readonly hx: number
  readonly size?: number
  /** How far the block hangs above its socket. */
  readonly lift?: number
}
const high = 0.6
const sunk = 0.24

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const light = id + "-glow"
  return {
    defs: h.radialGradient
      .attr("id", light)
      .class("cs-glow")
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
    /** The socket keeps the field's name. The block has the value, and is only there while its state is. */
    field: (
      [x, y, z]: Spot,
      { name, id: part = name, value, last, hx, size = 0.52, lift = 0 }: Field,
    ): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.58, r: 0.16 }
      const shown = value ?? last
      return [
        ...iso.socket(part, { ...box, hx: hx + 0.03, hz: 0.61 }, y, sunk),
        // A lifted block shades its socket. The name in there goes on top, where it can still be read.
        ...(lift ? iso.shadow(box, y - sunk) : []),
        iso.inscribe(name, [x - hx + 0.16, y - sunk, z + 0.18], 0.45, "iso-engraving iso-flat cs-vacant"),
        h.g
          .class("iso-part", "cs-field")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": name })
          .children(
            ...(lift ? [] : iso.shadow(box, y)),
            ...iso.solid({ ...box, y: y + lift, h: high, material: "enamel" }),
            iso.engrave(
              name,
              [x - hx + 0.28, y + lift + 0.17, z + box.hz],
              0.48,
              "iso-engraving iso-on-enamel",
            ),
            shown !== undefined &&
              shown !== null &&
              iso.inscribe(
                JSON.stringify(shown),
                [x - hx + 0.24, y + lift + high, z + 0.2],
                size,
                "iso-ink cs-value",
              ),
          ),
      ]
    },
    /** A deadline: a dial to say what it is, and a lamp to say that it is armed. */
    timer: ([x, y, z]: Spot, name: string, armed: boolean) => {
      const box = { x, z, hx: 1.36, hz: 0.7, r: 0.2 }
      const lid = y + 0.56
      const [cx, lamp] = [x - 0.5, x + 0.78]
      const on = (turn: number, r: number): Spot => [cx + r * Math.cos(turn), lid, z + r * Math.sin(turn)]
      return h.g
        .class("cs-timer")
        .attr("data-armed", armed ? "" : undefined)
        .children(
          ...iso.shadow(box, y),
          ...iso.solid({ ...box, y, h: 0.56, material: "steel" }),
          iso.engrave(name, [x - box.hx + 0.24, y + 0.16, z + box.hz], 0.44, "iso-engraving iso-on-steel"),
          iso.ring([cx, lid, z], 0.52, "cs-dial"),
          ...Array.from({ length: 12 }, (_, hour) => (hour * Math.PI) / 6).map((turn) =>
            iso.rule("cs-tick", on(turn, 0.39), on(turn, 0.45)),
          ),
          iso.rule("cs-hand", on(-Math.PI / 2, 0.32), [cx, lid, z], on(Math.PI / 6, 0.2)),
          iso.ring([lamp, lid, z], 0.5, "cs-halo").attr("fill", "url(#" + light + ")"),
          iso.ring([lamp, lid, z], 0.19, "iso-bezel"),
          iso.ring([lamp, lid, z], 0.125, "iso-lamp"),
        )
    },
  }
}
