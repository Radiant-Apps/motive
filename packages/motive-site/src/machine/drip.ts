import type { Plant } from "./plant.js"

/** Milliseconds between marbles while somebody is reading. */
export const dripEvery = 4000
/** Balls on the top deck, in the lanes, in the cup, and on all four decks, beyond which a tick adds nothing. */
export const headroom = { top: 6, lanes: 13, cup: 3, all: 32 } as const

/**
 * What a calm hand adds on one tick: a ball at the top, one above the lanes when they have room,
 * and enough to keep the press busy while somebody watches it. The page keeps the clock, so the
 * plant itself stays deterministic.
 */
export function drip(plant: Plant, atPress = false, atSchedule = false) {
  if (plant.balls.length >= headroom.all) return
  const on = (floor: number) => plant.balls.filter((ball) => ball.floor === floor)
  if (on(0).length < headroom.top) plant.drop(1)
  const lanes = on(2)
  const incoming = lanes.filter((ball) => ball.mark === "free").length
  const calm = atSchedule ? incoming < 2 : incoming === 0 && lanes.every((ball) => ball.mark !== "leaving")
  if (calm && lanes.length < headroom.lanes) plant.supply(2, 1)
  const short = headroom.cup - on(3).length
  if (atPress && short > 0) plant.supply(3, short)
}
