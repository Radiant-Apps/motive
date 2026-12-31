import type { SiteView } from "../../components/Html.js"
import {
  camera,
  type Flat,
  isometric,
  type Isometric,
  type Shapes,
  type Sheet,
} from "../../components/isometric.js"
import { parts } from "../concepts/kit.js"

/** The tools one island is cut with. */
export interface Bench<Msg> {
  readonly iso: Isometric<Msg>
  readonly fit: ReturnType<typeof parts<Msg>>
}
/** An island's base, centred on its own origin, and how high the parts at the back of it stand. */
export interface Island<Msg> {
  readonly hx: number
  readonly hz: number
  readonly thick: number
  readonly rise: number
  readonly name: string
  readonly draw: (bench: Bench<Msg>, top: number) => Shapes<Msg>
}

const scale = 40
/** Room round an island for its shadow. */
const margin = 14
const project = camera({ scale, x: 0, y: 0 })

function frame({ hx, hz, rise }: Pick<Island<never>, "hx" | "hz" | "rise">) {
  const right = project([hx, 0, -hz])[0]
  const top = -project([-hx, rise, -hz])[1]
  const bottom = project([hx, 0, hz])[1]
  const sheet: Omit<Sheet, "id"> = { scale, x: right + margin, y: top + margin }
  return { sheet, width: 2 * (right + margin), height: top + bottom + 2 * margin }
}

/**
 * Two islands at one scale. A wide page lays them side by side, and a narrow one stacks them, so
 * each is drawn once. `offset` is how far the right one stands from the left, back along z.
 */
export function islands<Msg>(
  h: SiteView<Msg>,
  offset: Flat,
  [left, right]: readonly [Island<Msg>, Island<Msg>],
) {
  const [a, b] = [frame(left), frame(right)]
  const [across, down] = project([offset[0], 0, offset[1]])
  const wide = across + a.sheet.x + b.width - b.sheet.x
  const tall = a.height - a.sheet.y + b.sheet.y - down
  const percent = (value: number) => (value * 100).toFixed(2) + "%"
  const drawing = (side: "left" | "right", { sheet, width, height }: typeof a, island: Island<Msg>) => {
    const { name, hx, hz, thick, draw } = island
    const id = h.id(side)
    const iso = isometric<Msg>(h, { ...sheet, id })
    const fit = parts<Msg>(h, iso, id)
    return h.svg
      .class("iso", "hc-" + side)
      .attrs({ viewBox: `0 0 ${width.toFixed(1)} ${height.toFixed(1)}`, "aria-hidden": "true" })
      .style({ "--beside": percent(width / wide), "--alone": percent(width / Math.max(a.width, b.width)) })
      .children(
        iso.defs,
        fit.defs,
        ...iso.shadow({ hx, hz }),
        ...iso.solid({ hx, hz, h: thick, r: 0.42 }),
        iso.engrave(name, [-hx + 0.45, thick * 0.24, hz], Math.min(0.62, thick * 0.82)),
        ...draw({ iso, fit }, thick),
      )
  }
  return h.div
    .class("hc-islands")
    .style({ "--shape": (wide / tall).toFixed(4) })
    .children(drawing("left", a, left), drawing("right", b, right))
}
