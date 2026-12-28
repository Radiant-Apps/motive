import { at } from "./centreline.js"
import { bay, brass, dial, feeds, inlets, knife, laneZ, module, moduleSeat, nest, vane } from "./layout.js"
import type { Floor } from "./plant.js"

/** A place on one deck, in that deck's own centimetres. */
export type Point = readonly [x: number, y: number, z: number]
/** CSS pixels from a corner of the canvas or of a window. */
export type Spot = readonly [x: number, y: number]
export interface Size {
  readonly width: number
  readonly height: number
}
export interface Box extends Size {
  readonly left: number
  readonly top: number
}
export type CalloutName = "drop" | "flip" | "socket" | "well" | "dial" | "supply" | "power"
export interface Callout {
  readonly floor: Floor
  /** Where the leader touches the part. */
  readonly at: Point
  /** On a narrow page the camera can leave a part behind. Its card then waits on the side this lies. */
  readonly middle?: Point
  /**
   * From there to the near edge of the card, in CSS pixels, on a wide page, a narrow page
   * and the flat plan. Zero centres the card on that axis.
   */
  readonly wide: Spot
  readonly narrow: Spot
  readonly plan: Spot
}

const ring = at(inlets[1].track, inlets[1].s)
const lane = feeds[0]!
const mouth = at(lane, lane.length - 5.6)
/** One instruction beside each part a hand can move. */
export const callouts: Readonly<Record<CalloutName, Callout>> = {
  drop: {
    floor: 0,
    at: [ring.x - 0.7, ring.y + 2.2, ring.z - 0.7],
    wide: [0, -46],
    narrow: [0, 122],
    plan: [-70, 0],
  },
  flip: {
    floor: 0,
    at: [vane.x - 0.5, vane.y + 0.2, vane.z],
    wide: [-160, -56],
    narrow: [56, -30],
    plan: [-150, 40],
  },
  socket: {
    floor: 1,
    at: [bay.x - module.half, moduleSeat + 3.6, bay.z - module.half],
    wide: [-60, -70],
    middle: [bay.x, bay.floor, bay.z],
    narrow: [-20, -30],
    plan: [-40, -24],
  },
  well: {
    floor: 1,
    at: [nest.x - 3.45, nest.rim, nest.z - 3.45],
    wide: [0, -44],
    middle: [nest.x, nest.rim, nest.z],
    narrow: [0, -24],
    plan: [0, -40],
  },
  dial: {
    floor: 2,
    at: [dial.x - dial.radius * 0.7, brass.top + 0.2, dial.z + dial.radius * 0.7],
    wide: [-24, 56],
    narrow: [0, 48],
    plan: [-100, 0],
  },
  supply: {
    floor: 2,
    at: [mouth.x, mouth.y + 1.2, laneZ[0]],
    wide: [28, -44],
    narrow: [0, -40],
    plan: [40, -30],
  },
  power: {
    floor: 3,
    at: [knife.base.x + knife.base.hx, knife.base.top, knife.base.z + 0.6],
    wide: [40, 46],
    narrow: [12, 40],
    plan: [40, 0],
  },
}

const edge = 12
const gap = 10
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const along = (from: number, offset: number, size: number) =>
  offset > 0 ? from + offset : offset < 0 ? from + offset - size : from - size / 2

/** Set each card beside its part, inside the window, and clear of the cards set before it. */
export function arrange(
  window: Size,
  cards: ReadonlyArray<{ readonly at: Spot; readonly offset: Spot; readonly size: Size }>,
): readonly Box[] {
  const set: Box[] = []
  for (const { at: part, offset, size } of cards) {
    const lowest = Math.max(edge, window.height - edge - size.height)
    const left = clamp(
      along(part[0], offset[0], size.width),
      edge,
      Math.max(edge, window.width - edge - size.width),
    )
    let top = clamp(along(part[1], offset[1], size.height), edge, lowest)
    for (const other of set) {
      if (left >= other.left + other.width + gap || other.left >= left + size.width + gap) continue
      const above = other.top - gap - size.height
      const below = other.top + other.height + gap
      if (top >= below || top <= above) continue
      const nearer = top - above < below - top ? above : below
      top = nearer < edge ? below : nearer > lowest ? above : nearer
    }
    set.push({ left, top, ...size })
  }
  return set
}

/** The nearest point on a rounded card, for the end of its leader. */
export function touch({ left, top, width, height }: Box, [x, y]: Spot): Spot {
  const round = Math.min(height / 2, 18)
  if (y > top + round / 2 && y < top + height - round / 2) return [x < left ? left : left + width, y]
  return [clamp(x, left + round, left + width - round), y < top ? top : top + height]
}

interface Fitted {
  readonly floor: Floor
  readonly spec: Callout
  readonly node: HTMLElement
  readonly card: HTMLElement
  readonly tip: HTMLElement
  readonly leader: HTMLElement
  /** The card, and the first chip in it, which the leader meets. */
  size: Size
  chip: Box
}
export interface Callouts {
  /** The floors whose instructions show. */
  readonly show: (near: (floor: Floor) => boolean, heroCovered: boolean) => void
  /** Put every card on the floors that show beside its part. */
  readonly place: (project: (floor: Floor, point: Point) => Spot, style: "wide" | "narrow" | "plan") => void
  /** The room on the screen for each floor's cards, measured from the corner of their layer. */
  readonly resize: (windows: readonly Box[]) => void
  readonly hover: (action: string | undefined) => void
  /** The visitor has found this part, so its beacon rests. */
  readonly calm: (node: Element | null) => void
}

/**
 * One soft ring from a beacon. It ends, so nothing animates while the page is at rest. The ring is a
 * disc of its own, grown by a transform, so the compositor can run it without painting the page.
 */
export function pulse(beacon: Element | null | undefined) {
  beacon?.animate(
    [
      { opacity: 0.6, transform: "scale(1)" },
      { opacity: 0, transform: "scale(3.57)" },
    ],
    {
      id: "motive-beacon",
      pseudoElement: "::after",
      duration: 1100,
      easing: "cubic-bezier(.2,.6,.3,1)",
    },
  )
}

/** Move the page's own buttons to the parts they work. Nothing here reads layout. */
export function createCallouts(host: HTMLElement, resized: () => void, signal: AbortSignal): Callouts {
  const ratio = () => Math.max(1, devicePixelRatio)
  const layers = [...host.querySelectorAll<HTMLElement>("[data-cues]")]
  const all = Object.entries(callouts).map(([name, spec]): Fitted => {
    const node = host.querySelector<HTMLElement>(`[data-cue="${name}"]`)!
    return {
      floor: spec.floor,
      spec,
      node,
      card: node.querySelector<HTMLElement>(".ms-card")!,
      tip: node.querySelector<HTMLElement>(".ms-tip")!,
      leader: node.querySelector<HTMLElement>(".ms-leader")!,
      size: { width: 0, height: 0 },
      chip: { left: 0, top: 0, width: 0, height: 0 },
    }
  })
  let rooms: readonly Size[] = []
  // Layout is already clean when this runs, so these reads cost nothing.
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const item = all.find(({ card }) => card === target)
      if (!item) continue
      const { offsetWidth: width, offsetHeight: height } = item.card
      item.size = { width, height }
      const [first, second] = item.card.children as HTMLCollectionOf<HTMLElement>
      // Chips in a row share the leader. In a column it belongs to the first.
      item.chip =
        second && second.offsetTop > first!.offsetTop
          ? { left: first!.offsetLeft, top: 0, width: first!.offsetWidth, height: first!.offsetHeight }
          : { left: 0, top: 0, width, height }
    }
    resized()
  })
  for (const { card } of all) sizes.observe(card)

  const shown = (floor: Floor) => layers[floor]!.hasAttribute("data-near")
  const beat = setInterval(() => {
    const waiting = all.filter(({ node }) => !node.hasAttribute("data-used"))
    if (!waiting.length) clearInterval(beat)
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    for (const { floor, node } of waiting) if (shown(floor)) pulse(node.querySelector(".ms-beacon"))
  }, 2800)
  signal.addEventListener(
    "abort",
    () => {
      clearInterval(beat)
      sizes.disconnect()
    },
    { once: true },
  )
  const move = (node: HTMLElement, value: string) => {
    if (node.style.transform !== value) node.style.transform = value
  }
  for (const node of layers) node.inert = !node.hasAttribute("data-near")
  return {
    show(near, heroCovered) {
      for (const [floor, node] of layers.entries()) {
        const on = near(floor as Floor)
        if (node.hasAttribute("data-near") !== on) node.toggleAttribute("data-near", on)
        const inert = !on || (floor === 0 && heroCovered)
        if (node.inert !== inert) node.inert = inert
      }
    },
    resize(next) {
      rooms = next
      for (const [floor, { left, top }] of next.entries())
        move(layers[floor]!, `translate3d(${left}px, ${top}px, 0)`)
    },
    place(project, style) {
      const snap = (value: number) => Math.round(value * ratio()) / ratio()
      for (const [floor, room] of rooms.entries()) {
        if (!shown(floor as Floor)) continue
        const here = all.filter((item) => item.floor === floor)
        const outside = ([x, y]: Spot) => x < 0 || y < 0 || x > room.width || y > room.height
        const cards = here.map(({ size, spec }) => {
          const part = project(floor as Floor, spec.at)
          return spec.middle && outside(part)
            ? { at: project(floor as Floor, spec.middle), offset: [0, 0] as const, size, away: true }
            : { at: part, offset: spec[style], size, away: outside(part) }
        })
        const boxes = arrange(room, cards)
        for (const [i, { card, chip, leader, node, tip }] of here.entries()) {
          const {
            at: [x, y],
            away,
          } = cards[i]!
          const { left, top } = boxes[i]!
          const [tx, ty] = touch({ ...chip, left: left + chip.left, top: top + chip.top }, [x, y])
          const length = Math.hypot(tx - x, ty - y)
          // A part outside the window has nothing to point at.
          if (node.hasAttribute("data-away") !== away) node.toggleAttribute("data-away", away)
          move(card, `translate3d(${snap(left)}px, ${snap(top)}px, 0)`)
          move(tip, `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`)
          const turn = Math.atan2(ty - y, tx - x).toFixed(4)
          move(
            leader,
            `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${turn}rad) scaleX(${length.toFixed(1)})`,
          )
        }
      }
    },
    hover(action) {
      for (const { node } of all) {
        const on = action !== undefined && node.querySelector(`[data-do="${action}"]`) !== null
        if (node.hasAttribute("data-hot") !== on) node.toggleAttribute("data-hot", on)
      }
    },
    calm: (node) => node?.closest("[data-cue]")?.setAttribute("data-used", ""),
  }
}
