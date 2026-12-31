import type { SiteView } from "../../components/Html.js"
import type { Flat, Footprint, Isometric, Shapes, Solid, Spot } from "../../components/isometric.js"

/** The parts both plates are built from. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>) {
  return {
    /** A state standing on something, with its shadow. */
    block: (body: Solid): Shapes<Msg> => [
      ...iso.shadow({ ...body, hx: body.hx + 0.08, hz: body.hz + 0.08 }, body.y),
      ...iso.solid(body),
    ],
    /** The edge of a state, lit while the state is active. */
    edge: (name: string, body: Footprint, y: number, on: boolean) =>
      iso.score(body, y, "gs-edge").attrs({ "data-state": name, "data-on": on ? "" : undefined }),
    /** One rule: a brass plank from the state that declares it, with the event's name on it. */
    plank: ({ from, to, z, hz, y }: Plank): Shapes<Msg> =>
      iso.solid({
        x: (from + to) / 2,
        z,
        hx: (to - from) / 2,
        hz,
        y: y - 0.26,
        h: 0.26,
        r: 0.03,
        material: "brass",
      }),
    /** The event on a plank, centered on `spot`. */
    label: (text: string, spot: Spot, size: number) =>
      iso.inscribe(text, spot, size, "iso-engraving iso-flat gs-on-brass").attr("text-anchor", "middle"),
    /** Two rings mark a terminal state, so nothing rests on its color. */
    terminal: (spot: Spot, radius: number): Shapes<Msg> => [
      iso.ring(spot, radius * 1.42, "gs-final"),
      ...iso.bowl(spot, radius),
    ],
    /** The child a parent enters first. */
    first: ([x, y, z]: Spot) =>
      h.g
        .class("gs-first")
        .children(
          iso.ring([x, y, z], 0.13, "gs-dot"),
          iso.face("gs-dot", [x + 0.26, y, z - 0.2], [x + 0.6, y, z], [x + 0.26, y, z + 0.2]),
        ),
  }
}
interface Plank {
  readonly from: number
  readonly to: number
  readonly z: number
  readonly hz: number
  /** Its upper side, level with the states it joins. */
  readonly y: number
}

/** Rolls a marble through some spots without slowing down in between. */
export function roll(
  name: string,
  place: (spot: Spot) => Flat,
  stops: readonly Spot[],
  lift: ReadonlySet<number> = new Set(),
) {
  const legs = stops
    .slice(1)
    .map(([x, y, z], i) => Math.hypot(x - stops[i]![0], y - stops[i]![1], z - stops[i]![2]))
  const length = legs.reduce((sum, leg) => sum + leg, 0)
  let run = 0
  const frames = stops.map((spot, i) => {
    const [x, y] = place(spot)
    const share = Math.round((run / length) * 1000) / 10
    run += legs[i] ?? 0
    const ease = lift.has(i)
      ? "cubic-bezier(.2, .6, .5, 1)"
      : lift.has(i - 1)
        ? "cubic-bezier(.5, 0, .9, .6)"
        : i === 0
          ? "cubic-bezier(.5, 0, .25, 1)"
          : "cubic-bezier(.3, .4, .4, 1)"
    return `${share}% { transform: translate(${x.toFixed(1)}px, ${y.toFixed(1)}px); animation-timing-function: ${ease}; }`
  })
  return { css: `@keyframes ${name} { ${frames.join(" ")} }`, ms: Math.round(320 + length * 62) }
}
