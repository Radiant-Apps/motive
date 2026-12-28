import { at, type Track } from "./centreline.js"
import { laneName, strokeMs, type Commit, type Controller, type MachineState } from "./controller.js"
import {
  ballRadius,
  bowlPath,
  cupStops,
  decks,
  exits,
  feeder,
  feeds,
  hatchPath,
  inlets,
  laneA,
  laneB,
  lift,
  magazine,
  moduleSpan,
  overpass,
  pinStop,
  pitch,
  pocketPath,
  queueGap,
  queueSensor,
  queueStop,
  returns,
  runs,
  scupperPath,
  stamp,
  knife,
  storey,
  treadZ,
  trip,
  vane,
} from "./layout.js"

export type Floor = 0 | 1 | 2 | 3
/**
 * The body of the machine. Balls roll under gravity along the milled centrelines
 * and trip sensors. Each sensor sends one event to the chart. Every actuator
 * moves toward the committed snapshot and never ahead of it.
 */
export interface Ball {
  readonly id: number
  floor: Floor
  mode: "drop" | "roll" | "lift" | "sink"
  track: Track
  /** Arc length, and speed along it. */
  s: number
  v: number
  x: number
  y: number
  z: number
  vy: number
  /** Orientation as x, y, z, w. */
  spin: [number, number, number, number]
  mark: "free" | "refused" | "loaded" | "queued" | "leaving" | "boarded"
  lane: number
}

export interface Pose {
  vane: number
  dots: [number, number]
  tabs: [number, number]
  flash: [number, number]
  /** Radians about x. Positive dips the far lane. */
  dip: number
  drop: number
  treads: number
  /** The pin that holds balls back from an empty socket. One is up. */
  pin: number
  /** Height over the seat, tilt in radians, and how far the vermilion shows. */
  module: { y: number; tilt: number; band: number }
  /** How far each chamber floor is down, the ball's hop, and the refusal's flash. */
  nest: { down: [number, number, number]; hop: number; flash: number }
  front: [number, number, number, number]
  rear: [number, number, number, number]
  laneDots: [number, number, number, number]
  dial: number
  /** `feed` counts frames drawn past the head, `stamped` those with a mark, and `trip` the plunger's height. */
  press: { blade: number; arm: number; feed: number; power: number; stamped: number; trip: number }
}

/** What the press on floor 4 shows. Its own worker commits it. */
export interface PressView {
  /** Where the switch stands. The lamps and the worker follow it a moment later. */
  readonly closed: boolean
  readonly power: boolean
  /**
   * `ready` takes the next ball. `strike` holds a committed duty whose head may come down.
   * `wait` is everything the page has asked for and the journal has not answered.
   */
  readonly phase: "ready" | "strike" | "wait"
  /** The frame under the head, counted from one. */
  readonly frame: number
  /** The last impression the journal holds. */
  readonly stamped: number
}
export interface PressLink {
  readonly view: () => PressView
  /** A ball has tripped the press. */
  readonly trip: () => void
  /** The head has met the paper. */
  readonly contact: () => void
}
/** A press with no worker behind it, which commits at once. */
export function dryPress(frame = 0, stamped = frame): PressLink {
  return {
    view: () => ({
      closed: true,
      power: true,
      phase: frame > stamped ? "strike" : "ready",
      frame,
      stamped,
    }),
    trip() {
      frame++
    },
    contact() {
      stamped = frame
    },
  }
}

export interface Plant {
  readonly balls: readonly Ball[]
  readonly pose: Pose
  readonly active: () => boolean
  /** Whether anything on one deck moved in the last step. */
  readonly stirring: (floor: Floor) => boolean
  readonly step: (seconds: number) => void
  readonly drop: (count: number) => void
  /** Send balls down the chute into any floor below the top one. */
  readonly supply: (floor: 1 | 2 | 3, count: number) => void
  /**
   * Drop straight into a gate. A loaded gate refuses it, and nothing falls. With no room
   * for another ball there is nothing to load, so no event is sent.
   */
  readonly load: (gate: "A" | "B") => Commit | undefined
  readonly send: Controller["send"]
  readonly recurse: () => boolean
  readonly released: () => readonly number[]
}

// A steel ball on this scale crosses a tile in 0.2 s. Weaker gravity plays it
// at about two thirds speed. The rolling law and its 5/7 factor stay the same.
const gravity = 420
const rolling = 5 / 7
const drag = 0.07
const fall = 210
const tick = 1 / 240
/** Any ball can end up in a lane, so each deck holds only what its channels can. */
const room = [15, 9, 17, cupStops.length] as const
/** Spacing along a track. On a bend, balls are closer than the arc between them. */
const follow = 1.25
const followHome = 1.38
export const dipAngle = (3 * Math.PI) / 180

class Spring {
  v = 0
  constructor(
    public x: number,
    readonly omega: number,
    readonly damping: number,
  ) {}
  step(target: number, dt: number, omega = this.omega) {
    this.v += (omega ** 2 * (target - this.x) - 2 * this.damping * omega * this.v) * dt
    this.x += this.v * dt
    if (Math.abs(target - this.x) < 2e-4 && Math.abs(this.v) < 2e-3) {
      this.x = target
      this.v = 0
    }
  }
  moving(target: number) {
    return this.x !== target || this.v !== 0
  }
}

const ease = (t: number) => {
  const p = Math.min(1, Math.max(0, t))
  return p * p * p * (p * (p * 6 - 15) + 10)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const lanes = [0, 1, 2, 3] as const
type Four<A> = [A, A, A, A]
const policyStep = { Fifo: 0, StrictPriority: 1, Bounded: 2, WeightedFair: 3 }

/** Tracks that begin on one line, and tracks that end on one. */
const parting: ReadonlyArray<readonly Track[]> = [[laneA, laneB], returns, runs, feeds]
const merging: ReadonlyArray<readonly Track[]> = [[...returns, feeder], runs, exits]
const homes = new Set<Track>([...returns, feeder])
/** How far two tracks run before a ball on one clears a ball on the other. */
const common = new Map<Track, Map<Track, number>>()
for (const family of parting)
  for (const a of family) {
    const row = new Map<Track, number>()
    for (const b of family) {
      if (a === b) continue
      let s = 0
      for (; s < Math.min(a.length, b.length); s += 0.1) {
        const p = at(a, s)
        const q = at(b, s)
        if (Math.hypot(p.x - q.x, p.z - q.z) > 1.32) break
      }
      row.set(b, s)
    }
    common.set(a, row)
  }
/** The same at the far end, measured back from where they finish together. */
const joined = new Map<Track, Map<Track, number>>()
for (const family of merging)
  for (const a of family) {
    const row = new Map<Track, number>()
    for (const b of family) {
      if (a === b) continue
      let s = 0
      for (; s < Math.min(a.length, b.length); s += 0.1) {
        const p = at(a, a.length - s)
        const q = at(b, b.length - s)
        if (Math.hypot(p.x - q.x, p.z - q.z) > 1.32) break
      }
      row.set(b, s)
    }
    joined.set(a, row)
  }
/** What a ball rolls onto next, and the dish that takes one ball at a time. */
const next = new Map<Track, readonly Track[]>([
  [overpass, [laneA, laneB]],
  [laneB, returns],
  [laneA, [bowlPath]],
  ...runs.map((track) => [track, [hatchPath]] as const),
  ...exits.map((track) => [track, [scupperPath]] as const),
])
const dishes = [bowlPath, hatchPath, scupperPath, pocketPath] as const
/** Where the next ball waits while a dish is busy, from the start of the dish's own path. */
const outside = new Map<Track, number>([
  [bowlPath, 3],
  [hatchPath, -0.45],
  [scupperPath, -0.5],
])
/** Between two balls that circle the cup, along the path they touch. */
const cupGap = cupStops[1]! - cupStops[2]!
/** Seconds the capstan takes over one frame, and that a rescued impression stays in view. */
const feedTime = 0.66
const admire = 1.3
/** The siding is chosen while both ways round are still one channel. */
const fork = common.get(runs[0]!)!.get(runs[1]!)! - 3.4

function roll(ball: Ball, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number) {
  // Rolling without slip turns the ball about n × d through |d| / r.
  const ax = (ny * dz - nz * dy) / ballRadius
  const ay = (nz * dx - nx * dz) / ballRadius
  const az = (nx * dy - ny * dx) / ballRadius
  const angle = Math.hypot(ax, ay, az)
  if (angle < 1e-9) return
  const k = Math.sin(angle / 2) / angle
  const w = Math.cos(angle / 2)
  const x = ax * k
  const y = ay * k
  const z = az * k
  const [qx, qy, qz, qw] = ball.spin
  const turned: Ball["spin"] = [
    w * qx + x * qw + y * qz - z * qy,
    w * qy - x * qz + y * qw + z * qx,
    w * qz + x * qy - y * qx + z * qw,
    w * qw - x * qx - y * qy - z * qz,
  ]
  const size = Math.hypot(...turned)
  ball.spin = [turned[0] / size, turned[1] / size, turned[2] / size, turned[3] / size]
}

/** Give each ball its own starting orientation, so the etched marks never line up. */
function tumble(id: number): Ball["spin"] {
  const a = id * 2.399963
  const b = id * 1.618034
  const x = Math.sin(a) * 0.6
  const y = Math.cos(b) * 0.6
  const z = Math.sin(b + a) * 0.5
  const w = Math.cos(a * 0.7) + 1.2
  const size = Math.hypot(x, y, z, w)
  return [x / size, y / size, z / size, w / size]
}

export function createPlant(controller: Controller, press: PressLink = dryPress()): Plant {
  const balls: Ball[] = []
  let nextId = magazine.length + 1
  const pending = [0, 0, 0, 0]
  const since = [1, 1, 1, 1]
  let way = 0
  let seen = 0
  let phaseAt = 0
  let turns = 0
  let knocks = 0
  let policy = controller.state().policy
  const released: number[] = []

  const arm = new Spring(vane.swing, 24, 0.62)
  const dots = [new Spring(0, 15, 0.8), new Spring(Math.PI, 15, 0.8)] as const
  const tabs = [new Spring(0, 34, 0.42), new Spring(0, 34, 0.42)] as const
  const flash = [new Spring(0, 7, 1), new Spring(0, 7, 1)] as const
  const dip = new Spring(0, 19, 0.38)
  const sink = new Spring(0, 21, 0.72)
  const pin = () => new Spring(1, 42, 0.8)
  const front: Four<Spring> = [pin(), pin(), pin(), pin()]
  const rear: Four<Spring> = [pin(), pin(), pin(), pin()]
  const laneDots: Four<Spring> = [
    new Spring(Math.PI, 15, 0.8),
    new Spring(Math.PI, 15, 0.8),
    new Spring(Math.PI, 15, 0.8),
    new Spring(Math.PI, 15, 0.8),
  ]
  const stop = pin()
  const dial = new Spring(0, 17, 0.55)
  let meterWait = 0
  const height = new Spring(3.6, 8.5, 0.86)
  const tilt = new Spring(0, 9, 0.5)
  const band = new Spring(0, 14, 1)
  const down = [0, 1, 2].map(() => new Spring(0, 17, 0.62))
  const hop = new Spring(0, 24, 0.34)
  const refused = new Spring(0, 4.2, 1)
  const before = press.view()
  const blade = new Spring(before.closed ? knife.closed : knife.open, 26, 0.66)
  const stamper = new Spring(before.power ? stamp.parked : stamp.hover, 9, 0.92)
  const plunger = new Spring(0, 38, 0.72)
  /** The frame the paper is on its way to, and how much of the way it has gone. */
  const reel = { to: before.frame, gone: 1 }
  /** What the press showed at the last step. */
  let shown = before
  let lit = before.power
  let power = lit ? 1 : 0
  /** The last frame the head has met, the last impression a ball paid for, and a pause after a rescue. */
  let met = 0
  let spent = before.stamped
  let calm = 0
  const pose: Pose = {
    vane: arm.x,
    dots: [0, Math.PI],
    tabs: [0, 0],
    flash: [0, 0],
    dip: 0,
    drop: 0,
    treads: 0,
    pin: 1,
    module: { y: height.x, tilt: 0, band: 0 },
    nest: { down: [0, 0, 0], hop: 0, flash: 0 },
    front: [1, 1, 1, 1],
    rear: [1, 1, 1, 1],
    laneDots: [Math.PI, Math.PI, Math.PI, Math.PI],
    dial: 0,
    press: {
      blade: blade.x,
      arm: stamper.x,
      feed: before.frame,
      power,
      stamped: before.stamped,
      trip: 0,
    },
  }

  function spawn(id: number, floor: Floor, track: Track, s: number, fields: Partial<Ball> = {}): Ball {
    const p = at(track, s)
    const ball: Ball = {
      id,
      floor,
      mode: "roll",
      track,
      s,
      v: 0,
      x: p.x + p.nx * ballRadius,
      y: p.y + p.ny * ballRadius,
      z: p.z + p.nz * ballRadius,
      vy: 0,
      spin: tumble(id),
      mark: "free",
      lane: 0,
      ...fields,
    }
    balls.push(ball)
    return ball
  }
  for (const { ball, lane } of magazine) {
    const index = magazine.filter((item) => item.lane === lane && item.ball < ball).length
    spawn(ball, 2, feeds[lane - 1]!, queueStop(lane, index), { lane, mark: "queued" })
  }
  // Three balls stand at the socket, ready for a tile.
  for (let i = 0; i < 3; i++) spawn(nextId++, 1, runs[0]!, pinStop - i * (follow + 0.01))
  // Three have already come all the way down, so the press has work.
  for (const s of cupStops.slice(0, 3)) spawn(nextId++, 3, pocketPath, s)

  const on = (track: Track) => balls.filter((ball) => ball.track === track && ball.mode !== "lift")
  const living = (floor: number) => balls.filter((ball) => ball.floor === floor)
  const toEnd = (ball: Ball) => ball.track.length - ball.s
  /** A ball in the drain blocks its dish until it has dropped by its own height. */
  const gone = (ball: Ball) => ball.mode === "sink" && ball.y < decks[ball.floor].dish.floor - ballRadius
  const busy = (track: Track, but?: Ball) =>
    balls.some((ball) => ball !== but && ball.track === track && !gone(ball))

  function observe() {
    for (const commit of controller.commits()) {
      if (commit.id <= seen) continue
      seen = commit.id
      if (commit.entered.some((path) => path.startsWith("Lift."))) phaseAt = commit.at
      if (commit.outcome !== "Unhandled") continue
      const gate = commit.trigger === "GateA/Load" ? 0 : commit.trigger === "GateB/Load" ? 1 : undefined
      if (gate !== undefined) {
        // A refused load kicks the lock tab and rattles the beam. No state moved.
        tabs[gate].v += 11
        flash[gate].x = 1
        dip.v += (gate ? 1 : -1) * 0.32
      } else if (commit.trigger === "Snap") height.v += 5
    }
    const count = controller.descent.refusals()
    if (count !== knocks) {
      // There is no fifth chamber. The ball meets solid floor.
      knocks = count
      hop.v = 13
      refused.x = 1
    }
    const state = controller.state()
    if (state.policy !== policy) {
      turns += (policyStep[state.policy] - policyStep[policy] + 4) % 4
      policy = state.policy
    }
    return state
  }

  /** The ball on the press's trip, once it has rolled home. */
  const tripped = () =>
    balls.find(({ mode, s, track }) => track === pocketPath && mode === "roll" && s > cupStops[0]! - 0.02)
  /** One ball at a time leaves the cup's wall for its centre, so none can touch as they pass. */
  function stopInCup(ball: Ball) {
    const ahead = balls.filter((other) => other.track === pocketPath && other.s > ball.s && !gone(other))
    const [first] = ahead.sort((a, b) => a.s - b.s)
    if (!first) return plunger.x > -0.3 ? cupStops[0]! : cupStops[1]!
    if (first.s <= cupStops[1]!) return first.s - cupGap
    return cupStops[first.s > cupStops[0]! - 0.02 ? 1 : 2]!
  }

  /** Where another ball stands along this path, if it is on this path at all. */
  function standing(track: Track, other: Ball): number | undefined {
    if (other.track === track) return other.s
    const head = common.get(track)?.get(other.track)
    if (head !== undefined && other.s < head) return other.s
    // Yield to a ball that is nearer the junction, once it is close enough to matter.
    const tail = joined.get(track)?.get(other.track)
    if (tail !== undefined && toEnd(other) < tail + 3) return track.length - toEnd(other)
    return next.get(track)?.includes(other.track) && other.s < 3.2 ? track.length + other.s : undefined
  }

  function stopFor(ball: Ball, state: MachineState): number {
    const { track } = ball
    let limit = track === laneA || track === laneB || homes.has(track) ? track.length : Infinity
    if (homes.has(track)) {
      for (const other of balls)
        if (other.mode === "lift" && other.z > lift.front - lift.tread) {
          // The ball on the lowest tread blocks the foot until it has moved clear.
          const clear = Math.hypot(lift.foot - other.z, other.y - lift.floor - ballRadius)
          limit = Math.min(limit, track.length - Math.max(0, followHome - clear))
        }
    } else if (ball.mark === "queued") {
      const lane = laneName(ball.lane)
      const index = state.queue
        .filter((item) => item.lane === lane)
        .findIndex((item) => item.ball === ball.id)
      // The rear pin keeps the queue off the ball in the pocket.
      const open = index === 0 && rear[ball.lane - 1]!.x < 0.35
      limit =
        open || (index === 0 && ball.s > track.length - queueGap + 0.05)
          ? track.length
          : queueStop(ball.lane, Math.max(1, index))
    } else if (ball.mark === "leaving") limit = track.length
    // An open socket keeps its pin up. A ball already past the pin rolls on.
    else if (
      track === runs[0] &&
      ball.s <= pinStop + 0.01 &&
      (stop.x > 0.3 || state.socket.state !== "Seated")
    )
      limit = pinStop
    const dish = next.get(track)?.[0]
    const lip = dish && outside.get(dish)
    if (dish && lip !== undefined && track !== laneA && busy(dish))
      limit = Math.min(limit, track.length + lip)
    if (track === bowlPath && ball.s <= 3 && balls.some((b) => b.track === track && b.s > 3 && !gone(b)))
      limit = Math.min(limit, 3)
    if (track === pocketPath) limit = stopInCup(ball)
    else if (dishes.some((item) => item === track)) limit = Math.min(limit, track.length)

    const spacing = homes.has(track) || exits.includes(track) ? followHome : follow
    for (const other of balls) {
      if (other === ball || other.floor !== ball.floor || other.mode === "lift" || gone(other)) continue
      const ahead = standing(track, other)
      if (ahead === undefined || ahead < ball.s || (ahead === ball.s && other.id > ball.id)) continue
      const queued = ball.mark === "queued" && other.mark === "queued"
      limit = Math.min(limit, ahead - (queued ? pitch : spacing))
    }
    return limit
  }

  function place(ball: Ball) {
    const p = at(ball.track, ball.s)
    const x = p.x + p.nx * ballRadius
    const y = p.y + p.ny * ballRadius
    const z = p.z + p.nz * ballRadius
    roll(ball, x - ball.x, y - ball.y, z - ball.z, p.nx, p.ny, p.nz)
    ball.x = x
    ball.y = y
    ball.z = z
  }
  function transfer(ball: Ball, track: Track, s: number, v = ball.v) {
    ball.track = track
    ball.s = s
    ball.v = v
    ball.mark = "free"
  }

  function chooseLane(state: MachineState) {
    const load = lanes.map(
      (i) =>
        state.queue.filter((item) => item.lane === laneName(i + 1)).length +
        on(feeds[i]!).filter((ball) => ball.mark === "free").length,
    )
    return [2, 4, 1, 3].reduce((best, lane) => (load[lane - 1]! < load[best - 1]! ? lane : best))
  }
  /** The mouth of a chute is clear, and the deck below has room for one more. */
  function clear(floor: Floor) {
    if (balls.some((ball) => ball.mode === "sink" && ball.floor === floor - 1)) return false
    if (living(floor).length >= room[floor]) return false
    if (floor === 3)
      return !balls.some((ball) => ball.track === pocketPath && (ball.mode === "drop" || ball.s < cupGap))
    const mouths = floor === 1 ? runs : feeds
    return !balls.some((ball) => mouths.includes(ball.track) && (ball.mode === "drop" || ball.s < 3.4))
  }
  function arrive(floor: Floor) {
    if (floor === 1) return { track: runs[1]!, lane: 0 }
    if (floor === 3) return { track: pocketPath, lane: 0 }
    const lane = chooseLane(controller.state())
    return { track: feeds[lane - 1]!, lane }
  }

  function moveRolling(ball: Ball, state: MachineState) {
    const { track } = ball
    const slope = -at(track, ball.s).ty
    const limit = stopFor(ball, state)
    ball.v += (rolling * gravity * slope - drag * ball.v * Math.abs(ball.v)) * tick
    // Glaze is slick, but a ball that reaches the trip still comes to rest.
    if (track === pocketPath && ball.s > cupStops[1]!) ball.v *= 1 - 1.3 * tick
    const to = ball.s + ball.v * tick
    if (to >= limit && ball.v >= 0) {
      // A ball already past its stop waits where it is. It never jumps back.
      ball.s = Math.max(ball.s, limit - 1e-3)
      // Only a ball with clear track behind it may rebound.
      const alone = !balls.some((other) => {
        const behind = other === ball || other.floor !== ball.floor ? undefined : standing(track, other)
        return behind !== undefined && behind < ball.s && behind > ball.s - 4
      })
      ball.v = alone && ball.v > 2.4 && track !== pocketPath ? -0.2 * ball.v : 0
      touch(ball, limit, state)
    } else ball.s = Math.max(0, to)
    pass(ball, state)
    place(ball)
  }

  function touch(ball: Ball, limit: number, state: MachineState) {
    const { track } = ball
    const gate = track === laneA ? "A" : track === laneB ? "B" : undefined
    if (gate) {
      const first = limit > track.length - 0.01
      const full = state.gates[gate] !== null
      if (ball.mark === "loaded") return
      if (first && ball.mark === "refused" && full) return
      if (!first && (ball.mark === "refused" || !full)) return
      const commit = controller.send({ _tag: `Gate${gate}/Load`, ball: ball.id })
      ball.mark = commit.outcome === "Step" ? "loaded" : "refused"
    } else if (homes.has(track) && ball.mark === "free" && ball.s > track.length - 0.02) {
      controller.send({ _tag: "Lift/Board", ball: ball.id })
      ball.mark = "boarded"
    }
  }

  function pass(ball: Ball, state: MachineState) {
    const { track } = ball
    const ended = ball.s >= track.length - 1e-6
    const over = ball.s - track.length
    if (track === overpass && ended) {
      let { route } = controller.state()
      const chosen = route === "A" ? laneA : laneB
      const other = route === "A" ? laneB : laneA
      // Never let repeated one-sided flips starve the partner gate or back a lane up to the diverter.
      if (
        (on(chosen).length >= 4 && on(other).length === 0) ||
        (on(chosen).length >= 6 && on(other).length < on(chosen).length)
      ) {
        controller.send({ _tag: "Flip" })
        route = controller.state().route
      }
      transfer(ball, route === "A" ? laneA : laneB, over)
      controller.send({ _tag: "Passed", ball: ball.id })
    } else if (runs.includes(track) && ended) transfer(ball, hatchPath, over)
    else if (exits.includes(track) && ended) transfer(ball, scupperPath, over)
    else if (track === runs[1] && ball.s > fork && ball.s < fork + 1 && ball.mark === "free") {
      // The siding takes three. Once it is full, balls roll on round.
      const waiting = on(runs[0]!).filter((item) => item.s > fork && item.s < pinStop + 0.1).length
      if (waiting < 3) ball.track = runs[0]!
      else ball.mark = "boarded"
    } else if (ball.mark === "free" && ball.lane && track === feeds[ball.lane - 1]) {
      if (ball.s >= queueSensor[ball.lane - 1]!) {
        controller.send({ _tag: "Queue", ball: ball.id, lane: laneName(ball.lane) })
        ball.mark = "queued"
      }
    } else if (track !== pocketPath && dishes.some((item) => item === track)) {
      const below = (ball.floor + 1) as Floor
      if (ball.s < track.length - 0.01 || !clear(below)) return
      ball.mode = "sink"
      ball.vy = 0
    } else if (ball.mark === "loaded" && state.rocker === "Released" && sink.x > 0.6) {
      if (track === laneA) transfer(ball, bowlPath, 0, 3)
      else {
        way = 1 - way
        transfer(ball, returns[way]!, 0, 2)
      }
    } else if (ball.mark === "leaving" && front[ball.lane - 1]!.x < 0.25) {
      transfer(ball, exits[ball.lane - 1]!, 0, 2)
      ball.lane = 0
    }
  }

  function moveLifted(state: MachineState) {
    const { phase, treads } = state.lift
    const held = new Set(treads)
    const t = controller.now() - phaseAt
    const approach = ease(t / (strokeMs.Stroke * 0.3))
    const raised =
      phase === "Lifting"
        ? ease((t / strokeMs.Stroke - 0.3) / 0.66)
        : phase === "Discharging"
          ? 1
          : phase === "Returning"
            ? 1 - ease(t / strokeMs.Lower)
            : 0
    pose.treads = raised
    for (const ball of balls) {
      if (ball.mode === "lift" && !held.has(ball.id)) {
        ball.mode = "roll"
        transfer(ball, overpass, 0, 4)
        continue
      }
      const slot = treads.indexOf(ball.id)
      if (slot < 0) continue
      if (ball.mode !== "lift") {
        ball.mode = "lift"
        ball.mark = "free"
      }
      const from = slot === 0 ? lift.foot : treadZ(2 * slot - 1)
      const moving = treadZ(2 * slot)
      const fixed = treadZ(2 * slot + 1)
      const z =
        phase === "Lifting"
          ? mix(from, moving, approach)
          : phase === "Discharging"
            ? mix(moving, fixed, ease(t / strokeMs.Settle))
            : fixed
      const y = lift.floor + lift.rise * (slot + (phase === "Lifting" ? raised : 1)) + ballRadius
      roll(ball, lift.x - ball.x, 0, z - ball.z, 0, 1, 0)
      ball.x = lift.x
      ball.y = y
      ball.z = z
    }
  }

  function moveFalling(ball: Ball) {
    ball.vy -= fall * tick
    ball.y += ball.vy * tick
    if (ball.mode === "sink") {
      const { dish } = decks[ball.floor]
      ball.x += (dish.x - ball.x) * 14 * tick
      ball.z += (dish.z - ball.z) * 14 * tick
      if (ball.y > -1.4 || ball.floor === 3) return
      // Through the slab and into the chute. The deck below measures from its own base.
      const floor = (ball.floor + 1) as Floor
      const { track, lane } = arrive(floor)
      const { nx, nz, x, z } = at(track, 0)
      Object.assign(ball, { floor, track, lane, s: 0, v: 0, mark: "free", mode: "drop" })
      ball.x = x + nx * ballRadius
      ball.y += storey
      ball.z = z + nz * ballRadius
      return
    }
    const p = at(ball.track, ball.s)
    const ground = p.y + p.ny * ballRadius
    if (ball.y > ground || ball.vy > 0) return
    ball.y = ground
    // A long fall is spent in the cup. A short one still bounces.
    ball.vy = -Math.max(ball.vy * 0.32, -30)
    if (ball.vy > 9) return
    ball.vy = 0
    ball.mode = "roll"
    ball.v = ball.mark === "loaded" ? 0 : 6
  }

  function host(state: MachineState) {
    // This is the Meter activity's body. It finishes once the outlet can take a ball.
    if (state.holder === null || state.beats === 0) return
    if (meterWait > 0) {
      stirred[2] = true
      return
    }
    if (balls.some((ball) => ball.mark === "leaving")) return
    const ball = balls.find((item) => item.id === state.holder)
    if (!ball || ball.mark !== "queued" || ball.s < ball.track.length - 0.02) return
    const exit = exits[ball.lane - 1]!
    for (const other of balls) {
      if (!exits.includes(other.track)) continue
      const place = exit.length - toEnd(other)
      if (place > -3 && place < 4.4) return
    }
    controller.release(ball.id)
    ball.mark = "leaving"
    meterWait = 0.65
    released.push(ball.lane)
    if (released.length > 12) released.shift()
  }

  function settleDial(state: MachineState) {
    if (!state.outlet && Math.abs(dial.x - (turns * Math.PI) / 2) < 0.05)
      controller.send({ _tag: "Detent" })
  }

  function targets(state: MachineState) {
    const holderLane = state.queue.find((item) => item.ball === state.holder)?.lane
    const frontTargets = lanes.map((i) => {
      const leaving = balls.some(
        (ball) =>
          (ball.mark === "leaving" && ball.lane === i + 1) ||
          (ball.track === exits[i] && ball.mode === "roll" && ball.s < 1.25),
      )
      return leaving ? 0 : holderLane === laneName(i + 1) ? 0.66 : 1
    })
    const rearTargets = lanes.map((i) => {
      const track = feeds[i]!
      const first = state.queue.find((item) => item.lane === laneName(i + 1))
      const ball = first && balls.find((item) => item.id === first.ball)
      const pocketed = on(track).some((item) => item.s > track.length - 0.75)
      const waiting = ball?.mark === "queued" && ball.s < track.length - 0.75
      return waiting && !pocketed && front[i].x > 0.6 && ball.s > track.length - queueGap - 0.4 ? 0 : 1
    })
    const { socket } = state
    const seated = socket.state === "Seated"
    // The tile lifts only once its channel is empty, and its pin drops only once it is down.
    const crossing = on(runs[0]!).some((b) => b.s > pinStop + 0.05 && b.s < moduleSpan.to + 0.8)
    const nearPin = on(runs[0]!).some((b) => b.s > pinStop + 0.02 && b.s < pinStop + 1.4)
    const open = controller.descent.open()
    return {
      arm: state.route === "A" ? vane.swing : -vane.swing,
      dots: state.route === "A" ? [0, Math.PI] : [Math.PI, 0],
      dip: state.rocker === "HalfReady" ? (state.gates.A !== null ? -dipAngle : dipAngle) : 0,
      sink: state.rocker === "Released" && controller.ticking() ? 1 : 0,
      stop: (seated && height.x < 0.03) || nearPin ? 0 : 1,
      height: seated || crossing ? 0 : socket.state === "Rejected" ? 1.9 : 3.6,
      tilt: socket.state === "Rejected" && !crossing ? (4 * Math.PI) / 180 : 0,
      band: socket.state === "Rejected" ? 1 : 0,
      down: [0, 1, 2].map((i) => (open[i] ? 1 : 0)),
      front: frontTargets,
      rear: rearTargets,
      laneDots: lanes.map((i) => (holderLane === laneName(i + 1) ? 0 : Math.PI)),
      dial: (turns * Math.PI) / 2,
      blade: press.view().closed ? knife.closed : knife.open,
    }
  }
  type Targets = ReturnType<typeof targets>
  const pairs = (goal: Targets): ReadonlyArray<readonly [Floor, Spring, number]> => [
    [0, arm, goal.arm],
    [0, dots[0], goal.dots[0]!],
    [0, dots[1], goal.dots[1]!],
    [0, tabs[0], 0],
    [0, tabs[1], 0],
    [0, flash[0], 0],
    [0, flash[1], 0],
    [0, dip, goal.dip],
    [0, sink, goal.sink],
    [1, stop, goal.stop],
    [1, height, goal.height],
    [1, tilt, goal.tilt],
    [1, band, goal.band],
    ...down.map((spring, i): readonly [Floor, Spring, number] => [1, spring, goal.down[i]!]),
    [1, hop, 0],
    [1, refused, 0],
    ...lanes.flatMap((i): Array<readonly [Floor, Spring, number]> => [
      [2, front[i], goal.front[i]!],
      [2, rear[i], goal.rear[i]!],
      [2, laneDots[i], goal.laneDots[i]!],
    ]),
    [2, dial, goal.dial],
    [3, blade, goal.blade],
  ]

  /**
   * One ball, one frame, one impression. A ball trips the press, and the journal answers with
   * the next frame. The capstan draws it under the head, and the head comes down once.
   */
  function runPress() {
    shown = press.view()
    const { closed, frame, phase, power: on, stamped } = shown
    if (frame !== reel.to) {
      // The roll moves one frame at a time. A longer jump is an earlier visit's, already wound.
      reel.gone = frame === reel.to + 1 ? 0 : 1
      reel.to = frame
    }
    const feeding = reel.gone < 1
    reel.gone = Math.min(1, reel.gone + tick / feedTime)
    if (on !== lit) {
      lit = on
      calm = on ? admire : 0
      // A brake takes the arm wherever the cut finds it.
      if (!on) stamper.v = 0
    }
    // The lamps die in 90 ms and take longer to warm.
    const lamp = on ? Math.min(1, power + tick / 0.42) : Math.max(0, power - tick / 0.09)

    const falling = phase === "strike" && on && closed && !feeding
    const goal = !on ? stamp.hover : frame === stamped ? stamp.parked : falling ? 0 : stamp.hover
    stamper.step(goal, tick, falling ? 15 : undefined)
    if (falling && met !== frame && stamper.x < 0.004) {
      met = frame
      press.contact()
    }

    // Each impression the journal gains lets its ball go.
    const ball = tripped()
    if (stamped === spent + 1 && ball) {
      ball.mode = "sink"
      ball.vy = 0
    }
    spent = stamped
    const leaving = balls.some(({ floor, mode }) => floor === 3 && mode === "sink")
    const sunk = leaving ? -trip.drop : ball ? -trip.dip : 0
    plunger.step(sunk, tick)
    const idle = frame === stamped && stamper.x > stamp.parked * 0.92
    if (idle) calm = Math.max(0, calm - tick)
    const asks = ball?.mode === "roll" && phase === "ready" && on
    if (asks && idle && !calm && plunger.x < -0.8 * trip.dip) press.trip()

    if (feeding || asks || lamp !== power || stamper.moving(goal) || plunger.moving(sunk)) stirred[3] = true
    power = lamp
  }

  /** A hand drops balls through two rings on the top deck. Chutes feed the others. */
  function feedDrops(dt: number) {
    // A full cup sends the rest back, so a dark press never leaves a hand waiting.
    pending[3] = Math.max(0, Math.min(pending[3]!, room[3] - living(3).length))
    for (const floor of [0, 1, 2, 3] as const) {
      since[floor]! += dt
      if (!pending[floor]) continue
      if (floor) {
        if (since[floor]! < 0.5 || !clear(floor)) continue
        const { track, lane } = arrive(floor)
        spawn(nextId++, floor, track, 0, { mode: "drop", y: storey - 3, vy: -40, lane })
      } else {
        if (since[0]! < 0.24) continue
        // Prefer the ring beside the drop callout; spill to the overpass ring only when busy.
        const order = [1, 0] as const
        const chosen = order.find((idx) => {
          const { track, s } = inlets[idx]!
          return !on(track).some(
            (ball) => ball.s + ball.v * 0.45 > s - 2.6 && ball.s < s + (ball.v < 0 ? 4 : 2),
          )
        })
        if (chosen === undefined) continue
        const { track, s } = inlets[chosen]!
        spawn(nextId++, 0, track, s, { mode: "drop", y: at(track, s).y + 8.4, vy: -6 })
      }
      pending[floor]!--
      since[floor] = 0
    }
  }

  function publish() {
    pose.vane = arm.x
    pose.dots = [dots[0].x, dots[1].x]
    pose.tabs = [tabs[0].x, tabs[1].x]
    pose.flash = [flash[0].x, flash[1].x]
    pose.dip = dip.x
    pose.drop = sink.x
    pose.pin = stop.x
    pose.module = { y: Math.max(0, height.x), tilt: tilt.x, band: band.x }
    pose.nest = { down: [down[0]!.x, down[1]!.x, down[2]!.x], hop: Math.max(0, hop.x), flash: refused.x }
    pose.front = [front[0].x, front[1].x, front[2].x, front[3].x]
    pose.rear = [rear[0].x, rear[1].x, rear[2].x, rear[3].x]
    pose.laneDots = [laneDots[0].x, laneDots[1].x, laneDots[2].x, laneDots[3].x]
    pose.dial = dial.x
    pose.press = {
      blade: blade.x,
      arm: Math.max(0, stamper.x),
      feed: reel.to - 1 + ease(reel.gone),
      power,
      stamped: Math.max(met === reel.to ? met : 0, press.view().stamped),
      trip: plunger.x,
    }
  }

  let resting = false
  const stirred = [true, true, true, true]
  function step(seconds: number) {
    const count = Math.max(1, Math.round(Math.min(seconds, 0.1) / tick))
    for (let i = 0; i < count; i++) {
      stirred.fill(false)
      controller.advance(tick * 1000)
      const state = observe()
      feedDrops(tick)
      moveLifted(state)
      for (const ball of balls) {
        const { s, v } = ball
        if (ball.mode === "roll") {
          moveRolling(ball, controller.state())
          if (Math.abs(ball.s - s) > 1e-5 || Math.abs(v) > 0.05) stirred[ball.floor] = true
        } else {
          stirred[ball.floor] = true
          if (ball.mode !== "lift") moveFalling(ball)
        }
      }
      for (let j = balls.length - 1; j >= 0; j--)
        if (balls[j]!.floor === 3 && balls[j]!.y < -0.7) balls.splice(j, 1)
      if (meterWait > 0) meterWait = Math.max(0, meterWait - tick)
      settleDial(observe())
      host(controller.state())
      const goal = targets(observe())
      for (const [floor, spring, target] of pairs(goal)) {
        spring.step(target, tick)
        if (spring.moving(target)) stirred[floor] = true
      }
      runPress()
    }
    publish()
    if (controller.ticking()) stirred[0] = true
    if (controller.descent.running()) stirred[1] = true
    resting = !stirred.includes(true) && pending.every((n) => !n)
  }

  return {
    balls,
    pose,
    step,
    active() {
      // A journal can arrive while everything is still.
      const now = press.view()
      return !resting || (Object.keys(now) as Array<keyof PressView>).some((key) => now[key] !== shown[key])
    },
    stirring: (floor) => stirred[floor]!,
    released: () => released,
    drop(count) {
      const wasEmpty = pending[0] === 0
      pending[0] = Math.min(pending[0]! + count, Math.max(0, room[0] - living(0).length))
      if (wasEmpty && pending[0]! > 0) since[0] = Math.max(since[0]!, 0.24)
      resting = false
    },
    supply(floor, count) {
      pending[floor] = Math.min(pending[floor]! + count, 5)
      resting = false
    },
    recurse() {
      resting = false
      return controller.descent.recurse()
    },
    send(command) {
      resting = false
      if (command._tag === "Turn") meterWait = 0
      return controller.send(command)
    },
    load(gate) {
      resting = false
      const track = gate === "A" ? laneA : laneB
      if (controller.state().gates[gate] === null) {
        const seat = track.length
        const occupied = living(0).some((ball) => {
          const s = standing(track, ball)
          return s !== undefined && Math.abs(s - seat) < follow + 1
        })
        if (occupied || living(0).length + pending[0]! >= room[0]) return undefined
      }
      const id = nextId
      const commit = controller.send({ _tag: `Gate${gate}/Load`, ball: id })
      if (commit.outcome === "Step") {
        nextId++
        const p = at(track, track.length)
        spawn(id, 0, track, track.length, { mode: "drop", y: p.y + 7, vy: -6, mark: "loaded" })
      }
      return commit
    },
  }
}
