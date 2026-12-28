import { at, fromPoints, nearest, route, type Corner, type Knot, type Track } from "./centreline.js"

/** Centimetres. Each deck is 300 mm square and runs 12 mm steel balls. */
export const ballRadius = 0.6
export const pitch = 1.2
/** From the base of one deck to the base of the next. */
export const storey = 36
export const half = 15

export interface Tile {
  readonly x: number
  readonly z: number
  readonly w: number
  readonly d: number
  readonly top: number
}
/** A raised or sunken rounded shape. A radius equal to both halves makes a disc. */
export interface Feature {
  readonly x: number
  readonly z: number
  readonly hx: number
  readonly hz: number
  readonly r: number
  /** Height of the plateau. `slope` tilts it along x. */
  readonly y: number
  readonly slope?: number
  readonly kind: "raise" | "sink"
  readonly bevel: number
}
/** A glazed cobalt bowl: part of a sphere, with a drain through its floor. */
export interface Dish {
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly floor: number
  readonly sphere: number
  readonly drain: number
  /**
   * Above the part a ball rolls in, the dish opens in a straight cone this wide, up to a rounded
   * lip on its tile. Without one, the sphere itself runs up to the lip.
   */
  readonly flare?: number
}
export interface Plate {
  readonly x: number
  readonly z: number
  readonly hx: number
  readonly hz: number
  readonly r: number
  readonly top: number
}
export interface Cut {
  readonly track: Track
  readonly from: number
  readonly to: number
}
export interface Deck {
  readonly tiles: readonly Tile[]
  readonly features: readonly Feature[]
  readonly dish: Dish
  /** Every channel cut into a tile. Bridges are separate parts, so they are left out. */
  readonly milled: readonly Cut[]
  readonly plate?: Plate
}

/** The milled channel. Its floor is wider than the ball, so contact stays on the centreline. */
export const groove = { radius: 0.85, knee: 0.765, draft: 2.06, fillet: 0.24 }
export function grooveRise(offset: number): number {
  const d = Math.abs(offset)
  if (d <= groove.knee) return groove.radius - Math.sqrt(groove.radius ** 2 - d * d)
  return groove.radius - Math.sqrt(groove.radius ** 2 - groove.knee ** 2) + (d - groove.knee) * groove.draft
}
export function dishRise({ floor, sphere }: Dish, distance: number) {
  return floor + sphere - Math.sqrt(Math.max(0, sphere ** 2 - distance * distance))
}
/** How far from its centre a dish's lip begins. */
export const dishWidth = ({ radius, flare }: Dish) => flare ?? radius
/** The cone of a flared dish: where it leaves the sphere, how steeply it climbs, and how wide its lip is. */
export function dishCone(dish: Dish, top: number) {
  if (dish.flare === undefined) return
  const [knee, lip] = [1.41, 0.16]
  const rise = dishRise(dish, knee)
  // The lip starts at the cone's own slope and turns level across its width.
  return { knee, rise, flare: dish.flare, lip, slope: (top - rise) / (dish.flare - knee + lip / 2) }
}

/**
 * Enter a dish along `forward`, `orbit` from its centre, and spiral down to `rest`.
 * The path blends from the upright channel to the bowl's inward normal.
 */
function dishTrack(
  name: string,
  dish: Dish,
  from: { readonly lead: number; readonly y: number; readonly fall: number },
  forward: readonly [number, number],
  side: readonly [number, number],
  orbit: number,
  turns: number,
  rest: number,
): Track {
  const points: Array<readonly [number, number, number]> = []
  const normals: Array<readonly [number, number, number]> = []
  const push = (dx: number, dz: number, channel: number) => {
    const y = Math.min(channel, dishRise(dish, Math.min(Math.hypot(dx, dz), dish.radius)))
    const blend = Math.min(1, Math.max(0, (channel - y) / 0.12))
    const nx = (-dx / dish.sphere) * blend
    const nz = (-dz / dish.sphere) * blend
    points.push([dish.x + dx, y, dish.z + dz])
    normals.push([nx, Math.sqrt(1 - nx * nx - nz * nz), nz])
  }
  const count = Math.round(from.lead / 0.05)
  for (let i = 0; i <= count; i++) {
    const run = (from.lead * i) / count
    const u = run - from.lead
    push(side[0] * orbit + forward[0] * u, side[1] * orbit + forward[1] * u, from.y - run * from.fall)
  }
  const sweep = turns * 2 * Math.PI
  for (let angle = 0.03; angle <= sweep;) {
    const r = orbit + (rest - orbit) * (angle / sweep) ** 1.25
    const f = r * Math.sin(angle)
    const p = r * Math.cos(angle)
    push(forward[0] * f + side[0] * p, forward[1] * f + side[1] * p, 99)
    angle += 0.05 / Math.max(r, 0.2)
  }
  return fromPoints(name, points, (i) => normals[i])
}
const whole = (track: Track): Cut => ({ track, from: 0, to: track.length })
/**
 * The end of a channel, from where `path` starts into its flared dish. It turns in over the bowl,
 * as a ball does when it tips in. So the channel ends in the open, short of the far wall. It falls
 * a little faster than the path, to stay clear of the ball.
 */
function mouth({ x, z }: Dish, { stations }: Track): Cut {
  const start = stations[0]!
  const corners: readonly Corner[] = [
    [start.x, start.z],
    [start.x, z + 0.9, 0.7],
    [x, z],
  ]
  return whole(
    route("mouth", corners, (length) => [
      [0, start.y],
      [length, start.y - 0.08 * length],
    ]),
  )
}
const disc = (x: number, z: number, r: number) => ({ x, z, hx: r, hz: r, r })

// Floor 1. Diverter, dual-gate rocker, stair lift, overpass and funnel bowl.

export const seat = { x: 6.05, a: -9.9, b: -6.1 }
export const lift = { x: -3, foot: 12.8, front: 12.2, tread: 1.2, floor: 1.2, rise: 1.2, slots: 5 }
export const treadZ = (j: number) => lift.front - lift.tread * (j + 0.5)
const landing = lift.floor + lift.rise * lift.slots
const bowl: Dish = { x: 11.35, z: -11.35, radius: 2.75, floor: 2.0, sphere: 3.4, drain: 0.78 }

export const overpass = route(
  "overpass",
  [
    [lift.x, treadZ(2 * lift.slots - 1)],
    [lift.x, -12.7, 2.7],
    [-13, -12.7, 2.34],
    [-13, -8, 2.34],
    [-9.4, -8],
  ],
  (length): readonly Knot[] => [
    [0, landing],
    [0.7, landing - 0.03],
    [10.8, 5.5],
    [15.1, 4.82],
    [18.8, 3.8],
    [20.2, 3.74],
    [length, 3.55],
  ],
)
/** The span leaves the lift and lands on a ramp cast into the back tile. */
export const span = { from: 0.45, to: nearest(overpass, -6.35, -12.7) }
const ramp = { from: -6.2, to: -10.4, z: -12.7, half: 1.32 }

function lane(name: string, z: number) {
  return route(
    name,
    [
      [-9.4, -8],
      [-8.72, -8, 1.6],
      [-6.86, z, 1.6],
      [seat.x, z],
    ],
    (length) => [
      [0, 3.55],
      [length - seat.x, 3.12],
      [length, 2.95],
    ],
  )
}
export const laneA = lane("laneA", seat.a)
export const laneB = lane("laneB", seat.b)
export const bowlPath = dishTrack(
  "bowl",
  bowl,
  { lead: bowl.x - seat.x, y: 2.95, fall: 0.075 },
  [1, 0],
  [0, 1],
  seat.a - bowl.z,
  1.5,
  0.2,
)

/** Two ribbons carry released balls home. They part after the seam and meet before the lift. */
const home: readonly Corner[] = [
  [lift.x, 13.6, 0.8],
  [lift.x, lift.foot],
]
const homeward = (length: number): readonly Knot[] => [
  [0, 2.95],
  [1.4, 2.8],
  [11.3, 2],
  [14, 1.95],
  [length - 10.4, 1.42],
  [length - 0.8, 1.215],
  [length, lift.floor],
]
export const returns: readonly Track[] = [
  route(
    "ribbon",
    [
      [seat.x, seat.b],
      [12.4, seat.b, 2.6],
      [12.4, 4.4, 2.1],
      [3.6, 4.4, 2.1],
      [3.6, 8.9, 2.1],
      [8.7, 8.9, 2.1],
      [8.7, 13.6, 2.1],
      ...home,
    ],
    homeward,
  ),
  route("sweep", [[seat.x, seat.b], [12.4, seat.b, 2.6], [12.4, 13.6, 3], ...home], homeward),
]
export const feeder = route(
  "feeder",
  [
    [-6.6, 4.4],
    [-12.3, 4.4, 2.1],
    [-12.3, 8.9, 2.1],
    [-7.2, 8.9, 2.1],
    [-7.2, 13.6, 2.1],
    [lift.x, 13.6, 0.8],
    [lift.x, lift.foot],
  ],
  (length) => [
    [0, 2.1],
    [length - 0.8, 1.23],
    [length, lift.floor],
  ],
)
/** Two rings over the deck mark where a hand may drop a ball. */
export const inlets = [
  { track: overpass, s: nearest(overpass, -13, -10.35), post: -1 },
  { track: feeder, s: nearest(feeder, -12.3, 6.6), post: -1 },
] as const

export const vane = { x: -7.05, z: -8, reach: 2.15, swing: 0.36, y: 4.46 }
/** Two flip-dots beside the diverter, far lane first. The span never hides them. */
export const dotRadius = 0.42
export const dotSpots = [
  { x: -9.3, z: -5.55 },
  { x: -9.3, z: -4.45 },
] as const
export const beam = { x: 6.9, z: -8, half: 3.05, width: 0.46, height: 0.5, y: 3.42 }
export const gateBlocks = [
  { x: 4.2, z: seat.a, hx: 2.15, hz: 1.78 },
  { x: 4.2, z: seat.b, hx: 2.15, hz: 1.78 },
] as const

const top: Deck = {
  tiles: [
    { x: -15, z: -15, w: 15, d: 15, top: 4.4 },
    { x: 0, z: -15, w: 15, d: 15, top: 3.5 },
    { x: 0, z: 0, w: 15, d: 15, top: 2.6 },
    { x: -15, z: 0, w: 15, d: 15, top: 2.6 },
  ],
  features: [
    ...gateBlocks.map((block): Feature => ({ ...block, r: 0.42, y: 4.55, kind: "raise", bevel: 0.24 })),
    {
      x: (ramp.from + ramp.to) / 2,
      z: ramp.z,
      hx: (ramp.from - ramp.to) / 2,
      hz: ramp.half,
      r: 0.4,
      y: 4.98,
      slope: 0.27,
      kind: "raise",
      bevel: 0.2,
    },
    ...dotSpots.map((dot): Feature => ({
      ...disc(dot.x, dot.z, dotRadius + 0.05),
      y: 3.95,
      kind: "sink",
      bevel: 0.03,
    })),
    // The rocker hangs in its own slot, clear of both channels when it drops.
    { x: beam.x, z: beam.z, hx: 0.42, hz: beam.half + 0.18, r: 0.3, y: 1.9, kind: "sink", bevel: 0.08 },
    {
      x: lift.x,
      z: (lift.front + 0.3) / 2,
      hx: 1.24,
      hz: (lift.front - 0.3) / 2 + 0.06,
      r: 0.12,
      y: 0.4,
      kind: "sink",
      bevel: 0.08,
    },
  ],
  dish: bowl,
  milled: [
    { track: overpass, from: span.to, to: overpass.length },
    whole(laneA),
    whole(laneB),
    { track: bowlPath, from: 0, to: 4.2 },
    ...returns.map(whole),
    whole(feeder),
  ],
}

// Floor 2. The kinematic socket sits in the running circuit, beside the nested well.

const tileTop = 3.4
export const module = { half: 3.18, height: 1.5, depth: 0.66 }
export const bay = { x: -2.6, z: 7, half: 3.32, floor: tileTop - module.height - 0.98 }
export const moduleSeat = tileTop - module.height
/** Where the ball runs inside a seated tile. */
const tileFloor = tileTop - module.depth
/** Three balls at 120 degrees fix all six degrees of freedom. */
export const socketBalls = [0, 1, 2].map((i) => {
  const angle = -Math.PI / 4 + (i * 2 * Math.PI) / 3
  return { x: bay.x + 1.72 * Math.cos(angle), y: bay.floor + 0.52, z: bay.z + 1.72 * Math.sin(angle) }
})
/** The tile rides a guide post at the corner its channel never crosses. */
export const guide = { x: bay.x + bay.half + 0.75, z: bay.z - bay.half - 0.75, height: 9.4 }

const hatch: Dish = {
  x: 12.3,
  z: -6.5,
  radius: 1.7,
  floor: 1.05,
  sphere: 2,
  drain: 0.78,
  flare: 2.4,
}
const westX = -11.4
const southZ = 12.7
const eastX = hatch.x - 1
const inletEdge = bay.x - module.half
const outletEdge = bay.z + module.half
const circuit = (length: number, crossing: number): readonly Knot[] => [
  [0, 3.45],
  [crossing - 5, 2.82],
  [crossing, tileFloor + 0.02],
  [crossing + 5, tileFloor - 0.04],
  [length, 1.75],
]
/** The siding through the socket, then the way round it. They share both ends. */
export const runs: readonly Track[] = [
  route(
    "through",
    [
      [bowl.x, bowl.z],
      [westX, bowl.z, 2.6],
      [westX, bay.z, 2],
      [bay.x, bay.z, module.half],
      [bay.x, southZ, 1.9],
      [eastX, southZ, 2.4],
      [eastX, hatch.z + 1.7],
    ],
    (length) => circuit(length, 45),
  ),
  route(
    "round",
    [
      [bowl.x, bowl.z],
      [westX, bowl.z, 2.6],
      [westX, southZ, 2.4],
      [eastX, southZ, 2.4],
      [eastX, hatch.z + 1.7],
    ],
    (length) => circuit(length, 45),
  ),
]
const through = runs[0]!
/** A ball waits here, clear of the bay, until a tile is seated. */
export const pinStop = nearest(through, inletEdge - 1.05, bay.z)
export const stopPin = { x: inletEdge - 0.29, z: bay.z }
export const moduleSpan = {
  from: nearest(through, inletEdge, bay.z),
  to: nearest(through, bay.x, outletEdge),
}
export const hatchPath = dishTrack(
  "hatch",
  hatch,
  { lead: 1.7, y: 1.75, fall: 0.03 },
  [0, -1],
  [-1, 0],
  1,
  1.25,
  0.2,
)

/** Openings of the four chambers, in centimetres. Each is 0.58 of the one around it. */
export const chamberSizes = [6.4, 3.7, 2.15, 1.25] as const
export const nest = { x: 2.2, z: -4.2, wall: 1.15, rim: 5.7, step: 1.15, pit: 0.12 }

const second: Deck = {
  tiles: [
    { x: -15, z: -15, w: 30, d: 16, top: 3.9 },
    { x: -15, z: 1, w: 18, d: 14, top: tileTop },
    { x: 3, z: 1, w: 12, d: 14, top: 3.1 },
  ],
  features: [
    {
      x: nest.x,
      z: nest.z,
      hx: chamberSizes[0] / 2 + nest.wall,
      hz: chamberSizes[0] / 2 + nest.wall,
      r: 0.8,
      y: nest.rim,
      kind: "raise",
      bevel: 0.3,
    },
    {
      x: nest.x,
      z: nest.z,
      hx: chamberSizes[0] / 2,
      hz: chamberSizes[0] / 2,
      r: 0.36,
      y: nest.pit,
      kind: "sink",
      bevel: 0.16,
    },
    { x: bay.x, z: bay.z, hx: bay.half, hz: bay.half, r: 0.5, y: bay.floor, kind: "sink", bevel: 0.14 },
  ],
  dish: hatch,
  milled: [
    { track: through, from: 0, to: moduleSpan.from },
    { track: through, from: moduleSpan.to, to: through.length },
    whole(runs[1]!),
    mouth(hatch, hatchPath),
  ],
}

// Floor 3. One permit, four lanes and a dial.

export const laneZ = [4.2, 6.2, 8.2, 10.2] as const
export const pocketX = 4.5
export const queueGap = 1.58
const scupper: Dish = {
  x: 5,
  z: -5.6,
  radius: 1.7,
  floor: 0.8,
  sphere: 2,
  drain: 0.78,
  flare: 2.55,
}
const feedBend = 1.5
export const feeds: readonly Track[] = laneZ.map((z, i) =>
  route(
    "feed" + (i + 1),
    [
      [hatch.x, hatch.z],
      [hatch.x, z, feedBend],
      [pocketX, z],
    ],
    (length) => {
      const seam = -hatch.z
      const branch = seam + z - feedBend
      return [
        [0, 2.46],
        [seam, 2.3],
        [branch, 2.3 - 0.012 * (branch - seam)],
        [length - 5.6, 2.16],
        [length, 2.08],
      ]
    },
  ),
)
export const queueSensor = feeds.map((track, i) => nearest(track, 10.4, laneZ[i]!))
export const exits: readonly Track[] = laneZ.map((z, i) =>
  route(
    "exit" + (i + 1),
    [
      [pocketX, z],
      [1.7, z, 1.2],
      [1.7, -0.75, 1.3],
      [scupper.x - 1, -2.75, 1.3],
      [scupper.x - 1, scupper.z + 1.6],
    ],
    (length) => {
      const joined = 2.8 - 1.2 + 1.2 * (Math.PI / 2)
      return [
        [0, 2.08],
        [0.6, 2.05],
        [joined, 1.5 + 0.034 * (length - joined)],
        [length, 1.5],
      ]
    },
  ),
)
export const scupperPath = dishTrack(
  "scupper",
  scupper,
  { lead: 1.6, y: 1.5, fall: 0.03 },
  [0, -1],
  [-1, 0],
  1,
  1.25,
  0.2,
)
export const brass: Plate = { x: 6.62, z: 8.82, hx: 3.78, hz: 5.62, r: 0.5, top: 2.78 }
export const dial = { x: 7.3, z: 12.62, radius: 1.12 }

const third: Deck = {
  tiles: [
    { x: -15, z: -15, w: 15, d: 15, top: 3 },
    { x: 0, z: -15, w: 15, d: 15, top: 3 },
    { x: 0, z: 0, w: 15, d: 15, top: 2.6 },
    { x: -15, z: 0, w: 15, d: 15, top: 2.6 },
  ],
  features: [{ ...brass, y: brass.top, kind: "raise", bevel: 0.09 }],
  dish: scupper,
  plate: brass,
  milled: [...feeds.map(whole), ...exits.map(whole), mouth(scupper, scupperPath)],
}

// Floor 4. A knife switch, and a stamp press that takes one ball for each impression.

const bedTop = 2.8
/** The tape carries one numbered frame to each pitch, and eight feed holes to each frame. */
const tapePitch = 5.6
export const feedHoles = 8
/**
 * The capstan's teeth run in the feed holes, so its rim moves with the paper. It stands where the
 * index of one frame ends and the mark of the last begins.
 */
const teeth = 6
export const capstan = {
  x: 6.15,
  teeth,
  radius: (teeth * tapePitch) / feedHoles / (2 * Math.PI),
  /** Radians for one frame. */
  turn: (feedHoles / teeth) * 2 * Math.PI,
}
const cup = { radius: 2.05, floor: 1.72, sphere: 2.6, drain: 0.72 }
/**
 * Balls wait round the cup's wall and go to its centre one at a time. In radians: how far round
 * the first of them waits, how far behind it each of the others does, and the last turn in.
 */
const wall = { orbit: 1.6, inner: 1.5, sweep: 3.5, gap: 1.13, turn: 1.22 }
/** A ball falls into the cup beside its wall, and the cup stands clear of the arm. */
const fallsAt = wall.orbit * (1 - ballRadius / cup.sphere)
const cupX = 6.1
const lean = Math.acos((cupX - scupper.x) / fallsAt)
const intake: Dish = {
  ...cup,
  x: cupX,
  z: scupper.z + fallsAt * Math.sin(lean),
}
/** Backward from the chute, round the right-hand side, and in from the front. */
function cupTrack() {
  const point = (angle: number): readonly [number, number, number] => {
    const { inner, orbit, sweep, turn } = wall
    const r =
      angle < sweep
        ? orbit + ((inner - orbit) * angle) / sweep
        : inner * (1 - Math.min(1, (angle - sweep) / turn) ** 1.25)
    const a = Math.PI + lean + angle
    return [intake.x + r * Math.cos(a), dishRise(intake, r), intake.z + r * Math.sin(a)]
  }
  // Walk it finely, then set the stations at even steps, as every other track has them.
  const fine = 0.002
  const walk = [{ angle: 0, s: 0 }]
  for (let i = 1; i * fine < wall.sweep + wall.turn + fine; i++) {
    const [ax, ay, az] = point((i - 1) * fine)
    const [bx, by, bz] = point(i * fine)
    walk.push({ angle: i * fine, s: walk[i - 1]!.s + Math.hypot(bx - ax, by - ay, bz - az) })
  }
  const length = walk.at(-1)!.s
  const count = Math.round(length / 0.05)
  let i = 0
  const points = Array.from({ length: count + 1 }, (_, k) => {
    while (i < walk.length - 1 && walk[i]!.s < (k / count) * length) i++
    return point(walk[i]!.angle)
  })
  const track = fromPoints("cup", points, (k) => {
    const [x, , z] = points[k]!
    const [nx, nz] = [(intake.x - x) / intake.sphere, (intake.z - z) / intake.sphere]
    return [nx, Math.sqrt(1 - nx * nx - nz * nz), nz]
  })
  const stops = [0, 1, 2].map(
    (k) => walk.find(({ angle }) => angle >= wall.sweep - k * wall.gap)!.s * (track.length / length),
  )
  return { track, stops: [track.length, ...stops] }
}
/** Where balls stand in the cup: one on the trip at its centre, and the rest round the wall behind it. */
export const { track: pocketPath, stops: cupStops } = cupTrack()
/** The brass plunger under the first ball. It dips under a ball's weight, and drops to let it go. */
export const trip = { x: intake.x, z: intake.z, y: intake.floor, radius: 0.68, dip: 0.11, drop: 2.1 }
export const knife = {
  x: 0.4,
  hinge: 12.4,
  pivot: bedTop + 0.55 + 1.2,
  gauge: 1.7,
  blade: 7.4,
  bar: 6.7,
  jaw: 5.2,
  closed: 0.06,
  open: 1.12,
  base: { x: 0.4, z: 9.1, hx: 2.95, hz: 4.75, top: bedTop + 0.55 },
}
/** The paper runs along x and hangs over the right edge. `lift` is its height off the bed. */
export const tape = { z: -0.6, half: 1.2, slot: -7.2, edge: 15, pitch: tapePitch, y: bedTop + 0.02 }
export const stamp = {
  x: 1.6,
  z: tape.z,
  clevis: -6.4,
  pivot: bedTop + 1.75,
  reach: 5.8,
  /** Radians above contact. Ten millimetres over the paper, then parked clear of it. */
  hover: Math.asin(1 / 5.8),
  parked: 0.52,
}
const bed: Deck = {
  tiles: [
    { x: -15, z: -15, w: 30, d: 17.2, top: bedTop },
    { x: -15, z: 2.2, w: 30, d: 12.8, top: bedTop },
  ],
  features: [
    {
      x: 4.2,
      z: tape.z,
      hx: 11.6,
      hz: tape.half + 0.12,
      r: 0.1,
      y: bedTop - 0.1,
      kind: "sink",
      bevel: 0.05,
    },
    { x: tape.slot, z: tape.z, hx: 0.3, hz: tape.half + 0.3, r: 0.28, y: 0.3, kind: "sink", bevel: 0.08 },
    {
      x: knife.base.x,
      z: knife.base.z,
      hx: knife.base.hx + 0.08,
      hz: knife.base.hz + 0.08,
      r: 0.55,
      y: bedTop - 0.3,
      kind: "sink",
      bevel: 0.08,
    },
  ],
  dish: intake,
  milled: [],
}

export const decks: readonly [Deck, Deck, Deck, Deck] = [top, second, third, bed]
/** Where each deck lets go of a ball, and so where the deck below receives it. */
export const chutes = [bowl, hatch, scupper].map(({ x, z }) => ({ x, z }))

/** The largest magazine never overflows the shortest lane. */
export const magazine = [
  { ball: 1, lane: 3 },
  { ball: 2, lane: 1 },
  { ball: 3, lane: 4 },
  { ball: 4, lane: 2 },
  { ball: 5, lane: 3 },
  { ball: 6, lane: 4 },
  { ball: 7, lane: 1 },
  { ball: 8, lane: 2 },
  { ball: 9, lane: 3 },
  { ball: 10, lane: 4 },
] as const

export function queueStop(lane: number, index: number): number {
  const { length } = feeds[lane - 1]!
  return index === 0 ? length : length - queueGap - pitch * (index - 1)
}
export function centre(track: Track, s: number): readonly [number, number, number] {
  const p = at(track, s)
  return [p.x + p.nx * ballRadius, p.y + p.ny * ballRadius, p.z + p.nz * ballRadius]
}
