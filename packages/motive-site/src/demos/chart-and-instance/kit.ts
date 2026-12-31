import type { SiteView } from "../../components/Html.js"
import type { Isometric, Material, Shapes, Spot } from "../../components/isometric.js"

interface Block {
  /** Its name, cut into the front. */
  readonly name: string
  /** What it says on top. */
  readonly value: string
  readonly hx: number
  readonly material?: Material
}
const high = 0.6

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const box = ([x, , z]: Spot, hx: number) => ({ x, z, hx, hz: 0.58, r: 0.16 })
  /** A field and its value. Enamel came from outside, and steel is what the machine filled in itself. */
  const block = (at: Spot, { name, value, hx, material = "enamel" }: Block): Shapes<Msg> => {
    const [x, y, z] = at
    return [
      ...iso.shadow(box(at, hx), y),
      ...iso.solid({ ...box(at, hx), y, h: high, material }),
      iso.engrave(name, [x - hx + 0.2, y + 0.17, z + 0.58], 0.45, "iso-engraving iso-on-" + material),
      iso.inscribe(
        '"' + value + '"',
        [x - hx + 0.2, y + high, z + 0.2],
        0.49,
        "iso-ink ci-value ci-top-" + material,
      ),
    ]
  }
  return {
    glow: {
      defs: h.radialGradient
        .attr("id", id + "-glow")
        .class("ci-glow")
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
      at: (at: Spot, radius: number) =>
        iso.ring(at, radius, "ci-halo").attr("fill", "url(#" + id + "-glow)"),
    },
    block,
    /** The socket keeps the field's name. The block has the value, and is only there while its state is. */
    field: (
      key: string,
      at: Spot,
      { name, hx }: Pick<Block, "name" | "hx">,
      value: string | null,
      /** What the block said until now, so it can leave with its value still on it. */
      last: string | null | undefined,
    ): Shapes<Msg> => {
      const [x, y, z] = at
      return [
        ...iso.socket(key, { ...box(at, hx + 0.03), hz: 0.61 }, y, 0.24),
        iso.inscribe(name, [x - hx + 0.18, y - 0.24, z + 0.18], 0.45, "iso-engraving iso-flat ci-vacant"),
        h.g
          .class("iso-part", "ci-field")
          .attrs({ "data-in": value === null ? "false" : "true", "data-field": key })
          .children(...block(at, { name, hx, value: value ?? last ?? "" })),
      ]
    },
  }
}
