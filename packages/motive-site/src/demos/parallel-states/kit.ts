import type { SiteView } from "../../components/Html.js"
import type { Isometric, Shapes, Spot } from "../../components/isometric.js"

/** What a parallel state adds to Core Concepts' parts. `at` is the middle of a part, on its surface. */
export function regionParts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  return {
    glaze: h.radialGradient
      .attrs({ id: id + "-fault", cx: ".5", cy: ".62", r: ".62", fx: ".62", fy: ".78" })
      .children(["0", ".3", ".7", "1"].map((offset, i) => h.stop.class("ps-glaze-" + i).attrs({ offset }))),
    /** Where State.Error ends. An octagonal plate and a second ring set it apart from a Done bowl. */
    fault: ([x, y, z]: Spot, radius: number): Shapes<Msg> => [
      iso.face(
        "ps-octagon",
        ...Array.from({ length: 8 }, (_, i) => ((i + 0.5) * Math.PI) / 4).map((turn): Spot => [
          x + radius * 1.5 * Math.cos(turn),
          y,
          z + radius * 1.5 * Math.sin(turn),
        ]),
      ),
      iso.ring([x, y, z], radius * 1.16, "ps-ring"),
      iso.ring([x, y, z], radius * 0.96, "iso-glaze ps-fault").attr("fill", "url(#" + id + "-fault)"),
      iso.ring([x, y - radius * 0.16, z], radius * 0.3, "iso-drain"),
    ],
    /** One region's sealed Exit. A failure takes the error glaze. */
    exit: (kind: "Failure" | "Success", block: Shapes<Msg>) =>
      h.g
        .class("ps-exit")
        .attr("data-exit", kind)
        .children(...block),
    /** A command's key. */
    cap: ([x, y, z]: Spot, name: string, hx: number): Shapes<Msg> => {
      const box = { x, z, hx, hz: 0.5, r: 0.22 }
      return [
        ...iso.shadow(box, y),
        ...iso.solid({ ...box, y, h: 0.28 }),
        iso.inscribe(name, [x - hx + 0.24, y + 0.28, z + 0.19], 0.54),
      ]
    },
  }
}
