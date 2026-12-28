import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import ts from "typescript-ts6"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { bundleBrowser } from "../scripts/build-site.mjs"
import { arrange, callouts, touch, type Box } from "../src/machine/callouts.js"
import { createGovernor, ladder, type Quality } from "../src/machine/scene/quality.js"
import { at } from "../src/machine/centreline.js"
import { createController, lawFor } from "../src/machine/controller.js"
import { drip, dripEvery, headroom } from "../src/machine/drip.js"
import { excerpts } from "../src/machine/excerpts.js"
import {
  ballRadius,
  bowlPath,
  capstan,
  cupStops,
  decks,
  exits,
  feedHoles,
  feeder,
  feeds,
  grooveRise,
  hatchPath,
  knife,
  laneA,
  laneB,
  overpass,
  pitch,
  pocketPath,
  returns,
  runs,
  scupperPath,
  stamp,
  tape,
} from "../src/machine/layout.js"
import { createMill } from "../src/machine/millWorker.js"
import { createPlant, dipAngle, dryPress, type Ball } from "../src/machine/plant.js"
import { openPress, pressKey } from "../src/machine/pressSession.js"
import { paperOf, pressRuntime, type Journal, type PressResponse } from "../src/machine/pressWorker.js"
import { headline, summary } from "../src/machine/readout.js"
import { createRelief } from "../src/machine/relief.js"

const dist = join(import.meta.dirname, "../dist")
const requireBrowser = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }

function machine(press?: Parameters<typeof createPlant>[1]) {
  const controller = createController()
  const plant = createPlant(controller, press)
  const run = (seconds: number, visit?: () => void) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      plant.step(1 / 60)
      visit?.()
    }
  }
  function rest(limit = 120, visit?: () => void) {
    let t = 0
    for (; t < limit && (t === 0 || plant.active()); t += 1 / 60) {
      plant.step(1 / 60)
      visit?.()
    }
    return t
  }
  return { controller, plant, run, rest }
}
/** The closest any two balls on one deck have come. Balls in a drain are out of the way. */
function closest(balls: readonly Ball[]) {
  let gap = Infinity
  for (const [i, a] of balls.entries())
    for (const b of balls.slice(i + 1))
      if (a.floor === b.floor && a.mode !== "sink" && b.mode !== "sink")
        gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
  return gap
}

describe("top deck", () => {
  it("dips the rocker three degrees on one ball and releases on the second", () => {
    const { controller, plant, run } = machine()
    expect(controller.state().rocker).toBe("Idle")
    expect(plant.load("A")?.outcome).toBe("Step")
    expect(controller.state().rocker).toBe("HalfReady")
    run(3)
    expect(Math.abs(plant.pose.dip)).toBeCloseTo(dipAngle, 3)
    expect((dipAngle * 180) / Math.PI).toBeCloseTo(3, 9)
    const second = plant.load("B")
    expect(second?.entered).toContain("Rocker.Released")
    run(0.6)
    expect(plant.pose.drop).toBeGreaterThan(0.6)
    run(2)
    expect(controller.state()).toMatchObject({ rocker: "Idle", gates: { A: null, B: null } })
  })

  it("refuses a second load without moving the chart", () => {
    const { controller, plant, run } = machine()
    plant.load("A")
    run(2)
    const { seq } = controller.state()
    const balls = plant.balls.length
    const refused = plant.load("A")
    expect(refused).toMatchObject({ outcome: "Unhandled", entered: [], exited: [], seq })
    expect(plant.balls).toHaveLength(balls)
    plant.step(1 / 60)
    expect(plant.pose.flash[0]).toBeGreaterThan(0.8)
    expect(plant.pose.flash[1]).toBe(0)
  })

  it("carries balls up five steps, over the bridge and down the bowl to floor 2", () => {
    const { controller, plant, rest } = machine()
    plant.drop(6)
    const routes: string[] = []
    const fell = new Set<number>()
    const first = new Set(plant.balls.map((ball) => ball.id))
    const seconds = rest(150, () => {
      const { route } = controller.state()
      if (routes.at(-1) !== route) routes.push(route)
      for (const ball of plant.balls) if (!first.has(ball.id) && ball.floor > 0) fell.add(ball.id)
    })
    expect(routes.slice(0, 5)).toEqual(["A", "B", "A", "B", "A"])
    expect(plant.active()).toBe(false)
    expect(seconds).toBeLessThan(140)
    expect(controller.state().lift.treads).toHaveLength(5)
    expect(fell.size).toBeGreaterThanOrEqual(4)
  })

  it("drops all five balls on +5 even on top of steady drip and never soft-locks under one-sided flips", () => {
    const { controller, plant, run } = machine()
    plant.drop(5)
    run(2)
    expect(plant.balls.filter((ball) => ball.floor === 0).length).toBeGreaterThanOrEqual(5)
    let releases = 0
    plant.drop(5)
    for (let frame = 0; frame < 60 * 30; frame++) {
      // Keep forcing the diverter back to Route A on every frame it flips to B.
      if (controller.state().route === "B") plant.send({ _tag: "Flip" })
      if (frame % 240 === 0) drip(plant)
      plant.step(1 / 60)
      if (controller.state().rocker === "Released") releases++
    }
    expect(releases).toBeGreaterThan(0)
    expect(plant.balls.filter((ball) => ball.track === laneA).length).toBeLessThanOrEqual(6)
    expect(closest(plant.balls)).toBeGreaterThan(pitch - 0.02)
  })
})

describe("compose and nest", () => {
  it("takes Motive's own verdict on a duplicate tag", () => {
    expect(lawFor("GateC")).toBeNull()
    expect(lawFor("GateA")).toBe("SiblingTagsMustBeDistinct")
    const { controller, plant, rest } = machine()
    plant.send({ _tag: "Snap", tag: "GateA" })
    expect(controller.state().socket).toEqual({
      state: "Rejected",
      tag: "GateA",
      law: "SiblingTagsMustBeDistinct",
    })
    rest()
    expect((plant.pose.module.tilt * 180) / Math.PI).toBeCloseTo(4, 2)
    expect(plant.pose).toMatchObject({ pin: 1, module: { band: 1 } })
  })

  it("holds balls at an empty socket and rolls them through a seated tile", () => {
    const { controller, plant, rest } = machine()
    rest()
    const waiting = plant.balls.filter((ball) => ball.floor === 1).map((ball) => ball.id)
    expect(waiting).toHaveLength(3)
    plant.send({ _tag: "Snap", tag: "Relay" })
    const crossed = new Set<number>()
    const heights = new Set<number>()
    rest(120, () => {
      for (const ball of plant.balls)
        if (ball.floor === 1 && ball.track === runs[0] && Math.abs(ball.x + 2.6) < 0.4 && ball.z > 8) {
          heights.add(plant.pose.module.y)
          crossed.add(ball.id)
        }
    })
    expect(controller.state().socket).toEqual({ state: "Seated", tag: "Relay" })
    expect([...heights]).toEqual([0])
    expect(crossed).toEqual(new Set(waiting))
  })

  it("never lifts the tile from under a ball", () => {
    const { plant, run, rest } = machine()
    plant.send({ _tag: "Snap", tag: "Relay" })
    let lifted = 0
    for (let i = 0; i < 6; i++) {
      run(0.55)
      plant.send(i % 2 ? { _tag: "Snap", tag: "Relay" } : { _tag: "Eject" })
      run(0.4, () => {
        const riding = plant.balls.some(
          (b) =>
            b.track === runs[0] && Math.abs(b.x + 2.6) < 2.6 && Math.abs(b.z - 7) < 2.6 && b.floor === 1,
        )
        if (riding) lifted = Math.max(lifted, plant.pose.module.y)
      })
    }
    expect(lifted).toBeLessThan(0.05)
    expect(rest()).toBeLessThan(120)
  })

  it("nests three chambers deep, is refused a fourth, and unwinds", () => {
    const { controller, plant, rest } = machine()
    rest()
    const { descent } = controller
    expect(plant.recurse()).toBe(true)
    expect(plant.recurse()).toBe(false)
    const depths: number[] = []
    let low = 0
    rest(20, () => {
      if (depths.at(-1) !== descent.depth()) depths.push(descent.depth())
      low = Math.max(low, Math.min(...plant.pose.nest.down))
    })
    expect(depths).toEqual([0, 1, 2, 3, 2, 1, 0])
    expect(low).toBeGreaterThan(0.95)
    expect(descent.refusal()).toEqual({
      _tag: "RecursiveDepthExceeded",
      chart: "Chamber",
      depth: 4,
      maximumDepth: 3,
    })
    expect(descent.state()).toBe("Level")
    expect(plant.pose.nest.down).toEqual([0, 0, 0])
    expect(plant.recurse()).toBe(true)
  })
})

describe("schedule", () => {
  it("meters in the order the running scheduler grants", () => {
    const { controller, plant, rest } = machine()
    const orders = new Map<string, readonly number[]>()
    for (let i = 0; i < 4; i++) {
      const order = controller.forecast()
      orders.set(controller.state().policy, order)
      expect(order[0]).toBe(controller.state().holder)
      plant.send({ _tag: "Turn" })
      // No permit exists until the dial clicks home. Then the new policy grants it.
      expect(controller.state()).toMatchObject({ outlet: 0, holder: null })
      const [next] = controller.forecast()
      let first: number | undefined
      rest(90, () => {
        first ??= plant.balls.find((ball) => ball.mark === "leaving")?.id
      })
      expect(first).toBe(next)
    }
    expect(orders.get("Fifo")).toEqual([1, 2, 3, 4, 5, 6])
    expect(new Set([...orders.values()].map((order) => order.join())).size).toBe(4)
  })

  it("lets five out for five that arrive", () => {
    const { controller, plant, rest } = machine()
    rest()
    const before = plant.released().length
    plant.supply(2, 5)
    expect(rest(60)).toBeLessThan(60)
    expect(plant.released().length - before).toBe(5)
    expect(controller.state().queue).toHaveLength(10)
  })

  // A returning ball has a low number but stands last in its lane. Claims keyed by ball
  // number would let a new policy grant it first, and the lane would lock.
  it("never grants a ball that stands behind another when the policy changes", () => {
    const { controller, plant, rest } = machine()
    for (let i = 0; i < 8; i++) {
      plant.supply(2, 2)
      plant.send({ _tag: "Turn" })
      expect(rest(60)).toBeLessThan(60)
      const { beats, holder, queue } = controller.state()
      expect(beats).toBe(0)
      const lane = queue.find((item) => item.ball === holder)!.lane
      expect(queue.find((item) => item.lane === lane)!.ball).toBe(holder)
    }
  })
})

/** Radians the arm hangs above the paper, as centimetres at its head. */
const lift = (arm: number) => Math.sin(arm) * stamp.reach

describe("ball-driven press", () => {
  it("spends one ball on one frame and one impression, and rests when the cup is empty", () => {
    const { plant, rest } = machine()
    const down = () => plant.balls.filter((ball) => ball.floor === 3).length
    expect(down()).toBe(3)
    const marks: Array<{ readonly mark: number; readonly under: number; readonly lift: number }> = []
    let slid = 0
    let feed = 0
    const seconds = rest(60, () => {
      const { press } = plant.pose
      const height = lift(press.arm)
      if (press.stamped !== (marks.at(-1)?.mark ?? 0))
        marks.push({ mark: press.stamped, under: press.feed, lift: height })
      if (press.feed !== feed && height < 0.6) slid++
      feed = press.feed
    })
    // The head meets a still frame squarely, and the paper never slides under a lowered head.
    expect(marks.map(({ mark, under }) => [mark, under])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ])
    expect(Math.max(...marks.map((item) => item.lift))).toBeLessThan(0.1)
    expect(slid).toBe(0)
    expect(seconds).toBeLessThan(9)
    expect(down()).toBe(0)
    expect(plant.pose.press).toMatchObject({ arm: stamp.parked, feed: 3, stamped: 3, trip: 0 })
    plant.supply(3, 2)
    rest(60)
    expect(plant.pose.press).toMatchObject({ feed: 5, stamped: 5 })
  })

  it("draws the paper at the capstan's rim, with a tooth in a feed hole at every stop", () => {
    expect(capstan.turn * capstan.radius).toBeCloseTo(tape.pitch, 9)
    const hole = tape.pitch / feedHoles
    expect((2 * Math.PI * capstan.radius) / capstan.teeth).toBeCloseTo(hole, 9)
    const holes = (capstan.x - stamp.x) / hole - 0.5
    expect(holes).toBeCloseTo(Math.round(holes), 9)
    expect((capstan.turn / (2 * Math.PI)) * capstan.teeth).toBeCloseTo(feedHoles, 9)
  })

  it("keeps the balls in the cup apart", () => {
    const stands = cupStops.map((s) => at(pocketPath, s))
    const centres = stands.map((p) => [
      p.x + p.nx * ballRadius,
      p.y + p.ny * ballRadius,
      p.z + p.nz * ballRadius,
    ])
    for (const [i, a] of centres.entries())
      for (const b of centres.slice(i + 1))
        expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)).toBeGreaterThan(pitch - 0.02)
  })

  it("holds the arm ten millimetres up in the dark while the cup fills, then strikes once", () => {
    const press = dryPress()
    let power = true
    let contacts = 0
    const { plant, run, rest } = machine({
      trip: press.trip,
      contact() {
        contacts++
        press.contact()
      },
      view: () => ({ ...press.view(), closed: power, power }),
    })
    // Cut while the head is on its way down.
    for (let i = 0; i < 600 && !(press.view().frame === 2 && lift(plant.pose.press.arm) < 0.7); i++)
      plant.step(1 / 240)
    expect(contacts).toBe(1)
    power = false
    run(0.1)
    expect(plant.pose.press.power).toBe(0)
    let low = Infinity
    let gap = Infinity
    plant.supply(3, 5)
    rest(60, () => {
      low = Math.min(low, lift(plant.pose.press.arm))
      gap = Math.min(gap, closest(plant.balls))
    })
    expect(low).toBeGreaterThan(0.4)
    expect(gap).toBeGreaterThan(pitch - 0.02)
    expect(lift(plant.pose.press.arm)).toBeCloseTo(1, 3)
    expect(plant.pose.press).toMatchObject({ blade: knife.open, feed: 2, stamped: 1 })
    expect(plant.balls.filter((ball) => ball.floor === 3)).toHaveLength(cupStops.length)
    expect(contacts).toBe(1)
    // Nothing moves, so only the switch itself can wake the machine.
    expect(plant.active()).toBe(false)
    power = true
    expect(plant.active()).toBe(true)
    run(1.2)
    expect(contacts).toBe(2)
    expect(plant.pose.press).toMatchObject({ power: 1, stamped: 2 })
    rest(60)
    expect(plant.pose.press.stamped).toBe(5)
  })

  it("backs the whole tower up behind a dark press, and drains it again", () => {
    const press = dryPress()
    let power = true
    const { plant, run } = machine({ ...press, view: () => ({ ...press.view(), closed: power, power }) })
    let gap = Infinity
    let most = 0
    let cup = 0
    let frame = 0
    const watch = () => {
      if (frame++ % 240 === 0) drip(plant, power)
      gap = Math.min(gap, closest(plant.balls))
      most = Math.max(most, plant.balls.length)
      cup = Math.max(cup, plant.balls.filter((ball) => ball.floor === 3).length)
    }
    run(20, watch)
    power = false
    run(180, watch)
    const { stamped } = press.view()
    expect(cup).toBe(cupStops.length)
    expect(most).toBeLessThanOrEqual(headroom.all + 1)
    power = true
    run(40, watch)
    expect(press.view().stamped).toBeGreaterThan(stamped + 12)
    expect(gap).toBeGreaterThan(pitch - 0.02)
    expect(plant.balls.length).toBeLessThan(headroom.all)
  })
})

describe("track geometry", () => {
  const tracks = [overpass, laneA, laneB, feeder, ...returns, ...runs, ...feeds, ...exits]
  it("keeps every track running downhill with a drivable slope", () => {
    for (const track of tracks) {
      expect(track.stations.filter((p) => !Object.values(p).every(Number.isFinite))).toEqual([])
      expect([track.name, track.stations.filter((p) => p.ty >= 0 || p.ty <= -0.4)]).toEqual([
        track.name,
        [],
      ])
    }
  })

  it("hands a ball from each track to the next without a jump", () => {
    const joins = [
      [laneA, bowlPath],
      [laneB, returns[0]!],
      [laneB, returns[1]!],
      ...runs.map((track) => [track, hatchPath] as const),
      ...exits.map((track) => [track, scupperPath] as const),
      ...feeds.map((track, i) => [track, exits[i]!] as const),
    ] as const
    const broken = joins.filter(([from, to]) => {
      const a = at(from, from.length)
      const b = at(to, 0)
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) >= 0.06 || a.tx * b.tx + a.tz * b.tz <= 0.98
    })
    expect(broken.map(([from]) => from.name)).toEqual([])
  })

  it("leaves clearance between a ball and the milled wall", () => {
    for (let d = 0.05; d < ballRadius; d += 0.01) {
      const ball = ballRadius - Math.sqrt(ballRadius ** 2 - d * d)
      expect(ball - grooveRise(d)).toBeGreaterThan(0)
    }
  })

  const bowls = [
    { floor: "second", deck: decks[1], path: hatchPath, flare: 2.4, top: 3.9 },
    { floor: "third", deck: decks[2], path: scupperPath, flare: 2.55, top: 3 },
  ]
  it.each(bowls)(
    "rolls a ball into the $floor floor's bowl without sinking into the steel",
    ({ deck, path }) => {
      const { heightAt } = createRelief(deck)
      let sunk = 0
      // Stations are 0.05 apart, so this looks between them too.
      for (let s = 0; s <= 1; s += 0.02) {
        const p = at(path, s)
        const [x, y, z] = [p.x + p.nx * ballRadius, p.y + p.ny * ballRadius, p.z + p.nz * ballRadius]
        // The ball leans as it tips in, and may touch well to one side of its lowest point.
        for (let dx = -0.4; dx <= 0.4; dx += 0.04)
          for (let dz = -0.4; dz <= 0.4; dz += 0.04)
            sunk = Math.max(sunk, ballRadius - Math.hypot(dx, heightAt(x + dx, z + dz) - y, dz))
      }
      expect(sunk).toBeLessThan(5e-3)
    },
  )

  it.each(bowls)("opens the $floor floor's round rim only for its channel", ({ deck, flare, top }) => {
    const { heightAt } = createRelief(deck)
    const { x, z } = deck.dish
    // The channel comes in from the left and the front. Every other bearing has the same wall.
    const bearings = Array.from({ length: 17 }, (_, i) => ((i - 12) * Math.PI) / 12)
    const ring = (r: number) => bearings.map((a) => heightAt(x + r * Math.cos(a), z + r * Math.sin(a)))
    for (const r of [1.41, 2, flare]) {
      const wall = ring(r)
      expect([r, Math.max(...wall) - Math.min(...wall)]).toEqual([r, expect.closeTo(0, 3)])
      expect(wall[0]).toBeLessThan(top - 0.1)
    }
    for (const height of ring(flare + 0.16)) expect(height).toBeCloseTo(top, 3)
  })

  it.each([3, 9, 12, 27])("keeps balls apart and never jams under random hands, seed %i", (seed) => {
    const { controller, plant, rest } = machine()
    let state = seed * 7919
    const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const hands = [
      () => plant.drop(5),
      () => plant.drop(5),
      () => plant.send({ _tag: "Flip" }),
      () => plant.send({ _tag: "Turn" }),
      () => plant.load("A"),
      () => plant.load("B"),
      () => plant.supply(1, 3),
      () => plant.supply(2, 5),
      () => plant.supply(3, 3),
      () => plant.recurse(),
      () =>
        plant.send(
          controller.state().socket.state === "Seated" ? { _tag: "Eject" } : { _tag: "Snap", tag: "Relay" },
        ),
      () => plant.send({ _tag: "Snap", tag: "GateA" }),
    ]
    let gap = Infinity
    let stray = 0
    let most = 0
    for (let frame = 0; frame < 60 * 60; frame++) {
      if (random() < 0.012) hands[Math.floor(random() * hands.length)]!()
      plant.step(1 / 60)
      gap = Math.min(gap, closest(plant.balls))
      most = Math.max(most, plant.balls.length)
      for (const ball of plant.balls)
        if (ball.mode === "roll") {
          const p = at(ball.track, ball.s)
          const reach = Math.hypot(ball.x - p.x, ball.y - p.y, ball.z - p.z)
          stray = Math.max(stray, Math.abs(reach - ballRadius))
        }
    }
    expect(gap).toBeGreaterThan(pitch - 0.02)
    // Normals are interpolated between stations, which costs up to 40 microns in a tight bowl.
    expect(stray).toBeLessThan(5e-3)
    expect(most).toBeLessThanOrEqual(45)
    expect(rest(200)).toBeLessThan(200)
    expect(controller.state().beats).toBe(0)
  })
})

describe("steady drip", () => {
  it.each([
    ["an open", false],
    ["a seated", true],
  ])("keeps every deck moving and bounded with %s socket", (_, seated) => {
    const { controller, plant } = machine()
    if (seated) plant.send({ _tag: "Snap", tag: "Relay" })
    plant.drop(3)
    const most = [0, 0, 0, 0]
    const still = [0, 0, 0, 0]
    let total = 0
    let gap = Infinity
    const frames = 5 * 60 * 60
    for (let frame = 0; frame < frames; frame++) {
      if (frame % ((dripEvery / 1000) * 60) === 0) drip(plant, true)
      plant.step(1 / 60)
      gap = Math.min(gap, closest(plant.balls))
      total = Math.max(total, plant.balls.length)
      for (const floor of [0, 1, 2, 3] as const) {
        most[floor] = Math.max(most[floor]!, plant.balls.filter((ball) => ball.floor === floor).length)
        if (!plant.stirring(floor)) still[floor]!++
      }
    }
    // The four decks hold 45 between them. The drip leaves a hand room to add its own.
    expect(total).toBeLessThanOrEqual(headroom.all - 4)
    expect(most[0]).toBeLessThanOrEqual(headroom.top)
    // Three wait at the socket, and the rest go round it.
    expect(most[1]).toBeLessThanOrEqual(6)
    expect(most[2]).toBeLessThanOrEqual(headroom.lanes)
    expect(gap).toBeGreaterThan(pitch - 0.02)
    expect(still[0]! / frames).toBeLessThan(0.05)
    expect(still[2]! / frames).toBeLessThan(0.15)
    expect(most[3]).toBeLessThanOrEqual(cupStops.length)
    expect(still[3]! / frames).toBeLessThan(0.02)
    // A stamp about every two seconds, for as long as anybody watches.
    expect(plant.pose.press.stamped).toBeGreaterThan(5 * 60 * 0.4)
    expect(controller.state().beats).toBeLessThanOrEqual(1)
  })
})

describe("instructions", () => {
  const card = (x: number, y: number, offset: readonly [number, number]) => ({
    at: [x, y] as const,
    offset,
    size: { width: 160, height: 36 },
  })
  const apart = (a: Box, b: Box) =>
    a.left + a.width <= b.left ||
    b.left + b.width <= a.left ||
    a.top + a.height <= b.top ||
    b.top + b.height <= a.top

  it("sets a card beside its part, and keeps it inside a small window", () => {
    const room = { width: 800, height: 600 }
    expect(arrange(room, [card(400, 300, [-40, 50])])).toEqual([
      { left: 200, top: 350, width: 160, height: 36 },
    ])
    expect(arrange(room, [card(400, 300, [0, -40])])[0]).toMatchObject({ left: 320, top: 224 })
    for (const [x, y] of [
      [-500, -500],
      [2000, 40],
      [10, 5000],
    ] as const) {
      const [box] = arrange(room, [card(x, y, [20, 20])])
      expect(box!.left).toBeGreaterThanOrEqual(12)
      expect(box!.top).toBeGreaterThanOrEqual(12)
      expect(box!.left + 160).toBeLessThanOrEqual(788)
      expect(box!.top + 36).toBeLessThanOrEqual(588)
    }
  })

  it("moves the second card clear when two parts stand close together", () => {
    const room = { width: 390, height: 300 }
    for (let y = 0; y <= 300; y += 10) {
      const [first, second] = arrange(room, [card(200, 150, [0, 0]), card(210, y, [0, 0])])
      expect([y, apart(first!, second!)]).toEqual([y, true])
    }
  })

  it("ends each leader on the edge of its card", () => {
    const box = { left: 100, top: 100, width: 160, height: 36 }
    expect(touch(box, [20, 118])).toEqual([100, 118])
    expect(touch(box, [400, 118])).toEqual([260, 118])
    expect(touch(box, [180, 300])).toEqual([180, 136])
    expect(touch(box, [0, 0])).toEqual([118, 100])
  })

  it("points at a part on the floor it describes", () => {
    expect(Object.values(callouts).map(({ floor }) => floor)).toEqual([0, 0, 1, 1, 2, 2, 3])
    for (const { at: point } of Object.values(callouts)) {
      expect(Math.max(Math.abs(point[0]), Math.abs(point[2]))).toBeLessThan(15)
      expect(point[1]).toBeGreaterThan(1)
    }
  })

  it("fits every commit on its line without cutting a name", () => {
    const { controller, plant, run } = machine()
    plant.drop(6)
    plant.send({ _tag: "Snap", tag: "GateA" })
    plant.send({ _tag: "Snap", tag: "Relay" })
    for (let i = 0; i < 4; i++) {
      plant.send({ _tag: "Turn" })
      plant.load("A")
      plant.load("B")
      run(8)
    }
    const commits = controller.commits()
    expect(commits.length).toBeGreaterThan(40)
    // A 320 px phone, a 390 px phone and the desktop.
    for (const room of [26, 35, 43])
      expect(commits.map((commit) => headline(commit, room)).filter((line) => line.length > room)).toEqual(
        [],
      )
    const crowded = commits.find(({ trigger }) => trigger === "RockerReturn.Done")!
    expect(summary(crowded).result).toBe("GateA.Empty  GateB.Empty  Rocker.Idle")
    expect(headline(crowded, 26)).toBe("RockerReturn.Done → +3")
    expect(headline(plant.send({ _tag: "Turn" }), 26)).toBe("Turn → StrictPriority")
    expect(headline(crowded, 43)).toBe("RockerReturn.Done → GateA.Empty  +2")
  })
})

describe("press worker", () => {
  /** One worker generation over a shared database, with every journal it reports. */
  function boot(indexedDB: IDBFactory, generation: number) {
    const journals: Journal[] = []
    const failures: string[] = []
    const runtime = pressRuntime(indexedDB, (reply: PressResponse) => {
      if (reply._tag === "Journal") journals.push(reply.journal)
      else failures.push(reply.message)
    })
    runtime.postMessage({ _tag: "Boot", database: "press", instanceId: "one", generation })
    const until = (test: (journal: Journal) => boolean) =>
      expect
        .poll(() => {
          expect(failures).toEqual([])
          return journals.some(test)
        })
        .toBe(true)
    return { journals, until, ...runtime }
  }
  const strikesOf = (journal: Journal | undefined, impression: number) =>
    journal?.strikes.filter((strike) => strike.impression === impression)

  it("stamps as long as it is asked, and strikes the one a dead worker left exactly once", async () => {
    const indexedDB = new IDBFactory()
    const inFlight = (impression: number, delivery: number) => (journal: Journal) =>
      journal.impression === impression && journal.delivery === delivery
    async function stampOne(worker: ReturnType<typeof boot>, impression: number) {
      worker.postMessage({ _tag: "Impress", impression })
      await worker.until(inFlight(impression, 1))
      worker.postMessage({ _tag: "Contact", impression })
      await worker.until((journal) => journal.stamped === impression)
    }
    const first = boot(indexedDB, 1)
    await first.until(({ state }) => state === "Ready")
    for (const impression of [1, 2, 3, 4]) await stampOne(first, impression)
    // Asking again for an impression the journal already holds commits nothing.
    const { seq } = first.journals.at(-1)!
    first.postMessage({ _tag: "Impress", impression: 4 })
    first.postMessage({ _tag: "Impress", impression: 5 })
    await first.until(inFlight(5, 1))
    // The arm is above #5. Kill the worker there.
    await first.terminate()
    expect(first.journals.at(-1)).toMatchObject({ generation: 1, state: "Stamping", stamped: 4 })
    expect(first.journals.at(-1)!.seq).toBeLessThanOrEqual(seq + 2)
    expect(strikesOf(first.journals.at(-1), 5)).toEqual([])

    const second = boot(indexedDB, 2)
    await second.until(inFlight(5, 2))
    second.postMessage({ _tag: "Contact", impression: 5 })
    await second.until(({ stamped }) => stamped === 5)
    expect(second.journals.at(-1)).toMatchObject({ generation: 2, state: "Ready" })
    expect(strikesOf(second.journals.at(-1), 5)).toEqual([{ impression: 5, delivery: 2 }])
    await stampOne(second, 6)
    await second.terminate()
    expect(second.journals.at(-1)?.strikes.map(({ impression }) => impression)).toEqual([1, 2, 3, 4, 5, 6])

    // Coming back later reads the journal and strikes nothing.
    const third = boot(indexedDB, 3)
    await third.until(({ stamped }) => stamped === 6)
    expect(third.journals.at(-1)?.strikes).toHaveLength(6)
    await third.terminate()
  })

  it("finds the mark that a worker made just before it died, and does not strike again", async () => {
    const indexedDB = new IDBFactory()
    const first = boot(indexedDB, 1)
    first.postMessage({ _tag: "Impress", impression: 1 })
    await first.until(({ delivery, impression }) => impression === 1 && delivery === 1)
    await first.terminate()
    // The strike landed, but its commit never did.
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(paperOf("press"), 1)
      request.onsuccess = () => resolve(request.result)
    })
    db.transaction("strikes", "readwrite").objectStore("strikes").add({ impression: 1, delivery: 1 })
    db.close()

    const second = boot(indexedDB, 2)
    await second.until(({ stamped }) => stamped === 1)
    expect(second.journals.at(-1)?.strikes).toEqual([{ impression: 1, delivery: 1 }])
    await second.terminate()
  })
})

describe("press session", () => {
  /** One visit to the page: a machine, its press, and whatever earlier visits stored. */
  async function visit(stored: { readonly indexedDB: IDBFactory; readonly local: Map<string, string> }) {
    vi.stubGlobal("indexedDB", stored.indexedDB)
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.local.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.local.set(key, value),
    })
    const session = new AbortController()
    const press = await openPress(() => undefined, session.signal)
    const plant = createPlant(createController(), press)
    async function until(done: () => boolean) {
      for (let i = 0; i === 0 || (i < 6000 && !done()); i++) {
        await new Promise((resolve) => setImmediate(resolve))
        if (i % 240 === 0 && press.view().power) plant.supply(3, 2)
        plant.step(1 / 60)
      }
      expect(done()).toBe(true)
    }
    onTestFinished(() => press.dispose())
    return { plant, press, until, leave: () => press.dispose() }
  }
  const fresh = () => {
    onTestFinished(() => void vi.unstubAllGlobals())
    return { indexedDB: new IDBFactory(), local: new Map<string, string>() }
  }

  it("arrests a committed duty whenever the switch is pulled, and finishes it once", async () => {
    const { plant, press, until } = await visit(fresh())
    const arm = () => lift(plant.pose.press.arm)
    const { view } = press
    const moments: Record<string, () => boolean> = {
      "before the first worker is up": () => true,
      "while the paper feeds": () => plant.pose.press.feed % 1 > 0.2,
      "with the head almost down": () => view().phase === "strike" && arm() < 0.3 && arm() > 0,
      "as the head lands": () => plant.pose.press.stamped > view().stamped,
      "between two impressions": () => view().phase === "ready",
      "as the arm lifts": () => view().frame === view().stamped && arm() < 1,
    }
    let generation = 1
    for (const [name, moment] of Object.entries(moments)) {
      await until(moment)
      const marked = plant.pose.press.stamped
      press.kill()
      expect([name, view().closed]).toEqual([name, false])
      await until(() => press.status() === "cut" && !plant.active())
      expect(arm()).toBeCloseTo(1, 3)
      const held = press.report()!
      // Whatever the paper already carried is finished. The next frame waits, unmarked.
      expect([name, held.state, held.impression, held.effects]).toEqual([name, "Stamping", marked + 1, 0])
      expect(view()).toMatchObject({ frame: marked + 1, stamped: marked, power: false })
      expect(plant.pose.press).toMatchObject({ feed: marked + 1, stamped: marked })
      expect(press.generation()).toBe(generation)

      press.restore()
      await until(() => view().stamped === held.impression)
      expect([name, press.report()]).toMatchObject([
        name,
        { impression: held.impression, delivery: 2, effects: 1, state: "Ready" },
      ])
      expect(press.generation()).toBe(++generation)
      // The stream goes on, one delivery to a frame.
      await until(() => view().stamped === held.impression + 1)
      expect(press.report()).toMatchObject({ impression: held.impression + 1, delivery: 1, effects: 1 })
    }
    expect(generation).toBe(7)
  })

  it("comes back to the dark after a reload, and on to the next frame after one in the light", async () => {
    const stored = fresh()
    const first = await visit(stored)
    await first.until(() => first.press.view().stamped === 3)
    first.press.kill()
    await first.until(() => first.press.status() === "cut")
    const held = first.press.report()!
    void first.leave()

    const second = await visit(stored)
    expect(second.press.status()).toBe("cut")
    expect(second.press.report()).toEqual(held)
    expect(second.press.view()).toMatchObject({ frame: 4, stamped: 3, power: false })
    expect(second.plant.pose.press).toMatchObject({
      arm: stamp.hover,
      blade: knife.open,
      feed: 4,
      power: 0,
    })
    second.press.restore()
    await second.until(() => second.press.view().stamped === 4)
    expect(second.press.report()).toMatchObject({ impression: 4, delivery: 2, effects: 1 })
    await second.until(() => second.press.view().stamped === 5)
    void second.leave()

    const third = await visit(stored)
    await third.until(() => third.press.status() === "running")
    expect(third.press.generation()).toBe(3)
    // The roll is already wound to where the last visit left it.
    expect(third.plant.pose.press.feed).toBeGreaterThanOrEqual(5)
    await third.until(() => third.press.view().stamped === 7)
  })

  /** The browser as a slow page meets it: a request for the lock takes `ms` to be made. */
  function slowLocks(ms: number) {
    const { locks } = navigator
    const request = async (name: string, options: LockOptions, granted: LockGrantedCallback<unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      return locks.request(name, options, granted)
    }
    vi.stubGlobal("navigator", { locks: { request, query: () => locks.query() } })
  }
  const holders = async () =>
    ((await navigator.locks.query()).held ?? []).filter(({ name }) => name === pressKey).length

  it("saves the press of a slow page, whose free lock comes late", async () => {
    const stored = fresh()
    slowLocks(700)
    const first = await visit(stored)
    await first.until(() => first.press.view().stamped === 2)
    void first.leave()
    vi.unstubAllGlobals()
    const second = await visit(stored)
    await second.until(() => second.press.status() === "running")
    expect(second.press.generation()).toBe(2)
    expect(second.press.view().stamped).toBeGreaterThanOrEqual(2)
  })

  it("gives a second tab a press of its own, and leaves the saved one alone", async () => {
    const stored = fresh()
    const first = await visit(stored)
    await first.until(() => first.press.view().stamped === 2)
    const saved = stored.local.get(pressKey)
    const second = await visit(stored)
    await second.until(() => second.press.status() === "running")
    expect(second.press.generation()).toBe(1)
    expect(second.press.view().stamped).toBe(0)
    expect(stored.local.get(pressKey)).toBe(saved)
    expect(await holders()).toBe(1)
    // The second tab removes its own databases when it closes.
    const databases = async () => (await stored.indexedDB.databases()).map(({ name }) => name)
    expect((await databases()).length).toBe(4)
    await second.leave()
    await vi.waitFor(async () => expect((await databases()).length).toBe(2))
    expect(await databases()).toContain(JSON.parse(saved!).database)
  })

  it("keeps no lock for a page that goes away while it still waits", async () => {
    vi.stubGlobal("indexedDB", fresh().indexedDB)
    slowLocks(700)
    const session = new AbortController()
    const opening = openPress(() => undefined, session.signal)
    // By now the page has looked once, seen the lock free, and gone on waiting.
    await new Promise((resolve) => setTimeout(resolve, 400))
    session.abort()
    const press = await opening
    expect(await holders()).toBe(0)
    await press.dispose()
  })

  it("keeps no lock when its worker cannot be made", async () => {
    const stored = fresh()
    vi.stubGlobal("document", { documentElement: { dataset: {} } })
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("No worker")
        }
      },
    )
    await expect(visit(stored)).rejects.toThrow("No worker")
    await vi.waitFor(async () => expect(await holders()).toBe(0))
  })

  it("gives every tab a press of its own when the browser has no locks", async () => {
    const stored = fresh()
    vi.stubGlobal("navigator", {})
    const tabs = [await visit(stored), await visit(stored)]
    for (const { press, until } of tabs) {
      await until(() => press.status() === "running")
      expect(press.generation()).toBe(1)
    }
    expect((await stored.indexedDB.databases()).length).toBe(4)
    expect(stored.local.size).toBe(0)
  })

  it("closes without an error in a browser that refuses IndexedDB", async () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError")
    }
    vi.stubGlobal("navigator", {})
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    onTestFinished(() => void vi.restoreAllMocks())
    const stored = fresh()
    Object.assign(stored.indexedDB, { open: refuse, deleteDatabase: refuse })
    const { leave, press } = await visit(stored)
    await vi.waitFor(() => expect(press.status()).toBe("failed"))
    await leave()
  })

  it("stops looking for the lock when asking for it throws", async () => {
    const stored = fresh()
    const query = vi.fn<() => Promise<LockManagerSnapshot>>(async () => ({ held: [], pending: [] }))
    const request = () => {
      throw new Error("No request")
    }
    vi.stubGlobal("navigator", { locks: { request, query } })
    await expect(visit(stored)).rejects.toThrow("No request")
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(query).not.toHaveBeenCalled()
  })

  it("saves its press in a browser that cannot join two signals", async () => {
    const stored = fresh()
    vi.spyOn(AbortSignal, "any").mockImplementation(() => {
      throw new TypeError("AbortSignal.any is not a function")
    })
    onTestFinished(() => void vi.restoreAllMocks())
    const { press, until } = await visit(stored)
    await until(() => press.status() === "running")
    expect(stored.local.has(pressKey)).toBe(true)
  })
})

describe("page", () => {
  it.each(Object.entries(excerpts))(
    "keeps the %s excerpt syntactically complete and within the rail width",
    (_, { passages }) => {
      const text = passages.map(({ code }) => code).join("\n")
      expect(text.split("\n").filter((line) => line.length > 58)).toEqual([])
      const parsed = ts.transpileModule(text, {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
        reportDiagnostics: true,
      })
      expect(parsed.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual(
        [],
      )
    },
  )

  it("typechecks every displayed homepage excerpt against real Motive types", () => {
    const dir = mkdtempSync(join(import.meta.dirname, "../src/machine/.excerpt-check-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const code = (key: keyof typeof excerpts) => excerpts[key].passages.map((p) => p.code).join("\n")
    const files: Record<string, string> = {
      "compose.ts": `
import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Eject, Snap } from "../marbleMachine.js"
const Load = Schema.TaggedStruct("Load", { ball: Schema.Int })
const Gate = Component.make(({ namespace }) => {
  const local = namespace([Load])
  class Gate extends State.Compound<Gate>()("Gate") {
    static states = States.make(() => [Empty, Loaded])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {
    static rules = Rules.of<typeof Gate>()(this, ({ on }) => [
      on(local.Load, Loaded, ({ event }) => ({ ball: event.ball })),
    ])
  }
  class Loaded extends State.Atomic<Loaded>()("Loaded", { ball: Schema.Int }) {}
  return Gate
})
const rules = Rules.of<typeof Machine>()
class Diverter extends State.Atomic<Diverter>()("Diverter") {}
class Rocker extends State.Atomic<Rocker>()("Rocker") {}
class Escapement extends State.Atomic<Escapement>()("Escapement") {}
class Lift extends State.Atomic<Lift>()("Lift") {}
class Rejected extends State.Atomic<Rejected>()("Rejected", { tag: Schema.String, law: Schema.String }) {}
${code("compose")}
export const checked = Statechart.make(Machine, {
  accepts: [Snap, Eject, GateA.events.Load, GateB.events.Load],
})
`,
      "nest.ts": `
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Fall, Recurse } from "../chamber.js"
const rules = Rules.of<typeof Chamber>()
class Chamber extends State.Compound<Chamber>()("Chamber") {
  static states = States.make(() => [Level, Falling, Open, Rising, Closed])
}
class Level extends State.Atomic<Level>()("Level") {
  static rules = rules(this, ({ on }) => [on(Recurse, Falling)])
}
class Rising extends State.Atomic<Rising>()("Rising", { refused: Schema.Unknown }) {}
class Closed extends State.Done<Closed>()("Closed", Schema.Int) {}
${code("nest")}
export const checked = Self.make(Chamber)
`,
      "schedule.ts": `
import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
const Lanes: ResourceScheduling.Classes<"L1" | "L2" | "L3" | "L4"> = Resource.ServiceClass.make([
  "L1", "L2", "L3", "L4",
])
const outlet = Query.gen(function* () { return (yield* Escapement).outlet })
const rules = Rules.of<typeof Escapement>()
class Escapement extends State.Compound<Escapement>()("Escapement", { outlet: Resource.Capacity }) {
  static states = States.make(() => [Fifo, StrictPriority, Bounded, WeightedFair])
}
${code("schedule")}
export const checked = Statechart.make(Escapement, {
  input: Schema.Struct({}),
  init: () => [new Escapement({ outlet: 1 })],
})
`,
      "survive.ts": `
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Impress, Stamp } from "../press.js"
const rules = Rules.of<typeof Press>()
class Press extends State.Compound<Press>()("Press", { stamped: Schema.Int }) {
  static states = States.make(() => [Ready, Stamping])
}
${code("survive")}
export const checked = Statechart.make(Press, {
  input: Schema.Struct({}),
  accepts: [Impress],
  init: () => [new Press({ stamped: 0 })],
})
`,
    }
    const paths = Object.entries(files).map(([name, body]) => {
      const path = join(dir, name)
      writeFileSync(path, body)
      return path
    })
    const configPath = join(import.meta.dirname, "../tsconfig.json")
    const parsed = ts.parseJsonConfigFileContent(
      ts.readConfigFile(configPath, (file) => ts.sys.readFile(file)).config,
      ts.sys,
      join(import.meta.dirname, ".."),
    )
    const program = ts.createProgram({
      rootNames: paths,
      options: {
        ...parsed.options,
        composite: false,
        declaration: false,
        declarationMap: false,
        noEmit: true,
        incremental: false,
      },
    })
    const diagnostics = paths.flatMap((path) => {
      const source = program.getSourceFile(path)
      return source ? ts.getPreEmitDiagnostics(program, source) : []
    })
    expect(
      diagnostics.map(
        (d) => `${d.file?.fileName}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
      ),
    ).toEqual([])
  })

  it("loads three only on demand, and fails a bundle that needs it at once", async () => {
    const output = await bundleBrowser({ site: join(dist, "client/entry.js") })
    const isThree = (code: string) => code.includes("WebGLRenderer")
    const three = [...output].filter(([, code]) => isThree(code))
    expect(three).toHaveLength(1)
    expect(three[0]![0]).toMatch(/^chunks\/stage-/u)
    expect(gzipSync(three[0]![1], { level: 9 }).byteLength).toBeLessThan(220 * 1024)

    const dir = mkdtempSync(join(dist, "eager-"))
    onTestFinished(() => rmSync(dir, { recursive: true }))
    const eager = join(dir, "eager.js")
    writeFileSync(eager, 'import { Scene } from "three"\nconsole.log(new Scene())\n')
    await expect(bundleBrowser({ eager })).rejects.toThrow("3D dependency in eager browser bundle")
  })

  // There is no Worker here, as on an asset host at another origin.
  it("cuts a deck in slices when no worker will start, and drops it once stopped", async () => {
    const shop = createMill(0.5)
    shop.order(2)
    let breaths = 0
    const cut = await shop.take(2, createRelief(decks[2]), async () => {
      breaths++
    })
    expect(breaths).toBeGreaterThan(4)
    const { index, normal, position } = cut!
    expect(index.length).toBeGreaterThan(3000)
    expect(index.length % 3).toBe(0)
    expect(normal).toHaveLength(position.length)
    expect(position.every(Number.isFinite)).toBe(true)
    expect(index.every((corner) => corner * 3 < position.length)).toBe(true)
    for (let i = 0; i < normal.length; i += 3)
      expect(Math.hypot(normal[i]!, normal[i + 1]!, normal[i + 2]!)).toBeCloseTo(1, 3)

    const stopped = await shop.take(2, createRelief(decks[2]), async () => shop.stop())
    expect(stopped).toBeUndefined()
  })
})

describe("the picture's sharpness", () => {
  const phone = () => createGovernor(ladder(3, true, 1), true)
  const run = (governor: ReturnType<typeof phone>, seconds: (now: Quality) => number, count = 600) => {
    for (let i = 0; i < count; i++) governor.frame(seconds(governor.quality()))
    return governor.quality()
  }

  it("climbs on a phone that keeps pace, and steps back while the page scrolls", () => {
    const governor = phone()
    expect(governor.quality()).toEqual({ ratio: 1.5, rays: 1 })
    expect(run(governor, () => 1 / 60)).toEqual({ ratio: 2.5, rays: 4 })
    governor.travel(true)
    expect(governor.quality()).toEqual({ ratio: 1.5, rays: 1 })
    governor.travel(false)
    expect(governor.quality()).toEqual({ ratio: 2.5, rays: 4 })
  })

  it("settles below the first step that costs too much, and does not hunt", () => {
    const governor = phone()
    const cost = ({ ratio }: Quality) => (ratio > 1.5 ? 1 / 30 : 1 / 60)
    expect(run(governor, cost)).toEqual({ ratio: 1.5, rays: 4 })
    const seen = new Set<number>()
    for (let i = 0; i < 600; i++) {
      governor.frame(cost(governor.quality()))
      seen.add(governor.quality().ratio)
    }
    expect([...seen]).toEqual([1.5])
  })

  it("keeps a still picture sharp after a rough scroll", () => {
    const governor = phone()
    run(governor, () => 1 / 60)
    governor.travel(true)
    expect(run(governor, ({ ratio }) => ratio / 45).ratio).toBe(1)
    governor.travel(false)
    expect(governor.quality()).toEqual({ ratio: 2.5, rays: 4 })
  })

  it("does not blur for a device that saves power by drawing every other frame", () => {
    expect(run(phone(), () => 1 / 30)).toEqual({ ratio: 1.5, rays: 1 })
  })

  it("starts a desktop at its best, and never past the screen's own pixels on a phone", () => {
    expect(createGovernor(ladder(2, false, 4), false).quality()).toEqual({ ratio: 2, rays: 4 })
    for (const density of [1, 1.5, 2, 2.625, 3])
      for (const { ratio } of ladder(density, true, 1).steps) expect(ratio).toBeLessThanOrEqual(density)
  })
})
