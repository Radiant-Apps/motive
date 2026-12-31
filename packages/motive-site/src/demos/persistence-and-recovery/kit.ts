import type { SiteView } from "../../components/Html.js"
import type { Footprint, Isometric, Shapes, Solid, Spot } from "../../components/isometric.js"

/** The parts both plates are fitted with. `at` is the middle of a part, on the surface it stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  const glow = (at: Spot, radius: number) =>
    iso.ring(at, radius, "pr-halo").attr("fill", "url(#" + id + "-glow)")
  const lamp = ([x, y, z]: Spot, radius = 0.19): Shapes<Msg> => [
    glow([x, y, z], radius * 2.5),
    iso.ring([x, y, z], radius, "iso-bezel"),
    iso.ring([x, y, z], radius * 0.66, "iso-lamp"),
  ]
  const block = (body: Solid): Shapes<Msg> => [
    ...iso.shadow({ ...body, hx: body.hx + 0.04, hz: body.hz + 0.04 }, body.y),
    ...iso.solid(body),
  ]
  return {
    defs: h.radialGradient
      .attr("id", id + "-glow")
      .class("pr-glow")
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
    lamp,
    block,
    /** Something that stands in its place only while the committed state says so. */
    part: (name: string, present: boolean, shapes: Shapes<Msg>) =>
      h.g
        .class("iso-part", "pr-part")
        .attrs({ "data-part": name, "data-in": present ? "true" : "false" })
        .children(...shapes),
    /** A plate with its name cut into the side that faces left. `y` is its upper side. */
    plate: (
      name: string,
      { y, thick, ...footprint }: Required<Footprint> & { readonly y: number; readonly thick: number },
      size: number,
    ): Shapes<Msg> => [
      ...block({ ...footprint, y: y - thick, h: thick }),
      iso.engrave(
        name,
        [footprint.x - footprint.hx + 0.4, y - thick / 2 - size * 0.36, footprint.z + footprint.hz],
        size,
      ),
    ],
    /** A runner's steel housing, with its name on the side that faces left. */
    housing: (name: string, body: Solid, size: number): Shapes<Msg> => {
      const { x = 0, y = 0, z = 0, hx, hz, h: tall } = body
      return [
        ...block({ ...body, material: "steel" }),
        iso.engrave(
          name,
          [x - hx + 0.3, y + tall / 2 - size * 0.36, z + hz],
          size,
          "iso-engraving iso-on-steel",
        ),
      ]
    },
    /** A key or a position: brass, with its text on a paper label let into the top. */
    tag: (text: string, body: Solid, size: number): Shapes<Msg> => {
      const { x = 0, y = 0, z = 0, hx, hz, h: tall } = body
      const lid = y + tall
      return [
        ...block({ ...body, material: "brass" }),
        iso.score({ x, z, hx: hx - 0.2, hz: hz - 0.18, r: 0.06 }, lid, "iso-paper-top"),
        iso
          .inscribe(text, [x, lid, z + size * 0.34], size, "iso-ink pr-printed")
          .attr("text-anchor", "middle"),
      ]
    },
  }
}
export type Parts<Msg> = ReturnType<typeof parts<Msg>>
