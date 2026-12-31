import type { SiteView } from "../../components/Html.js"
import type { Footprint, Isometric, Shapes, Spot } from "../../components/isometric.js"

interface Field {
  readonly name: string
  /** Null while no active state owns the field. */
  readonly value: string | number | null
  /** What the block said until now, so it can leave with its value still on it. */
  readonly last?: string | number | null | undefined
  readonly hx: number
  readonly size?: number
}
const high = 0.6
const sunk = 0.24

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const light = id + "-glow"
  const glow = (at: Spot, radius: number) =>
    iso.ring(at, radius, "sc-halo").attr("fill", "url(#" + light + ")")
  return {
    defs: h.radialGradient
      .attr("id", light)
      .class("sc-glow")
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
    field: ([x, y, z]: Spot, { name, value, last, hx, size = 0.52 }: Field): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.58, r: 0.16 }
      return [
        ...iso.socket(name, { ...box, hx: hx + 0.03, hz: 0.61 }, y, sunk),
        iso.inscribe(name, [x - hx + 0.16, y - sunk, z + 0.18], 0.45, "iso-engraving iso-flat sc-vacant"),
        h.g
          .class("iso-part", "sc-field")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": name })
          .children(
            ...iso.shadow(box, y),
            ...iso.solid({ ...box, y, h: high, material: "enamel" }),
            iso.engrave(name, [x - hx + 0.28, y + 0.17, z + box.hz], 0.48, "iso-engraving iso-on-enamel"),
            iso.inscribe(
              '"' + (value ?? last ?? "") + '"',
              [x - hx + 0.24, y + high, z + size * 0.38],
              size,
              "iso-ink sc-value",
            ),
          ),
      ]
    },
    /** The steel housing an Activity runs in. Its lamp says that a run is armed. */
    pod: (box: Required<Footprint>, y: number, tall: number, name: string): Shapes<Msg> => {
      const at: Spot = [box.x, y + tall, box.z]
      const collar = 0.14
      const lamp: Spot = [box.x, y + tall + collar, box.z]
      return [
        ...iso.shadow(box, y),
        ...iso.solid({ ...box, y, h: tall, material: "steel" }),
        iso.score(
          { ...box, hx: box.hx - 0.14, hz: box.hz - 0.14, r: Math.max(0.1, box.r - 0.1) },
          y + tall,
          "iso-seam",
        ),
        iso.engrave(
          name,
          [box.x - box.hx + 0.34, y + tall * 0.28, box.z + box.hz],
          0.6,
          "iso-engraving iso-on-steel",
        ),
        iso.ring(at, 0.98, "iso-seam"),
        ...iso.solid(
          { x: box.x, z: box.z, hx: 0.72, hz: 0.72, r: 0.72, y: y + tall, h: collar, material: "steel" },
          true,
        ),
        glow(lamp, 1.12),
        iso.ring(lamp, 0.46, "iso-bezel"),
        iso.ring(lamp, 0.32, "iso-lamp"),
      ]
    },
  }
}
export type Parts<Msg> = ReturnType<typeof parts<Msg>>
