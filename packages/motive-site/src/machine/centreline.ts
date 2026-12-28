/** The path a ball's contact point follows. Milling and rolling both read it. */
export interface Station {
  readonly x: number
  readonly y: number
  readonly z: number
  /** Unit tangent. */
  readonly tx: number
  readonly ty: number
  readonly tz: number
  /** Unit normal from the floor toward the ball's centre. */
  readonly nx: number
  readonly ny: number
  readonly nz: number
}

export interface Track {
  readonly name: string
  readonly length: number
  readonly step: number
  readonly stations: readonly Station[]
}

/** A corner in plan, rounded to `radius`. All lengths are centimetres. */
export type Corner = readonly [x: number, z: number, radius?: number]
export type Knot = readonly [s: number, y: number]

const step = 0.05

type Plan = { readonly length: number; readonly at: (s: number) => readonly [x: number, z: number] }

function line(ax: number, az: number, bx: number, bz: number): Plan {
  const length = Math.hypot(bx - ax, bz - az)
  return { length, at: (s) => [ax + ((bx - ax) * s) / length, az + ((bz - az) * s) / length] }
}

function plan(corners: readonly Corner[]): readonly Plan[] {
  const parts: Plan[] = []
  let [px, pz] = corners[0]!
  for (let i = 1; i < corners.length; i++) {
    const [cx, cz, radius = 0] = corners[i]!
    const next = corners[i + 1]
    if (!next || !radius) {
      if (Math.hypot(cx - px, cz - pz) > 1e-6) parts.push(line(px, pz, cx, cz))
      px = cx
      pz = cz
      continue
    }
    const inLength = Math.hypot(cx - px, cz - pz)
    const outLength = Math.hypot(next[0] - cx, next[1] - cz)
    const ux = (cx - px) / inLength
    const uz = (cz - pz) / inLength
    const vx = (next[0] - cx) / outLength
    const vz = (next[1] - cz) / outLength
    const turn = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)
    const trim = radius * Math.tan(Math.abs(turn) / 2)
    if (trim > inLength + 1e-6 || trim > outLength + 1e-6)
      throw new RangeError(`Corner ${i} needs ${trim.toFixed(2)} cm on each side`)
    const ax = cx - ux * trim
    const az = cz - uz * trim
    if (inLength - trim > 1e-6) parts.push(line(px, pz, ax, az))
    const side = Math.sign(turn)
    const ox = ax - uz * radius * side
    const oz = az + ux * radius * side
    const from = Math.atan2(az - oz, ax - ox)
    parts.push({
      length: radius * Math.abs(turn),
      at: (s) => {
        const angle = from + (side * s) / radius
        return [ox + radius * Math.cos(angle), oz + radius * Math.sin(angle)]
      },
    })
    px = cx + vx * trim
    pz = cz + vz * trim
  }
  return parts
}

function interpolate(knots: readonly Knot[], s: number): number {
  let i = 1
  while (i < knots.length - 1 && knots[i]![0] < s) i++
  const [s0, y0] = knots[i - 1]!
  const [s1, y1] = knots[i]!
  return y0 + (y1 - y0) * Math.min(1, Math.max(0, (s - s0) / (s1 - s0)))
}

/** Points are evenly spaced, so their index gives arc length directly. */
export function fromPoints(
  name: string,
  points: ReadonlyArray<readonly [x: number, y: number, z: number]>,
  normal?: (i: number) => readonly [number, number, number] | undefined,
): Track {
  let length = 0
  const stations = points.map(([x, y, z], i): Station => {
    const a = points[Math.max(0, i - 1)]!
    const b = points[Math.min(points.length - 1, i + 1)]!
    const run = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1
    if (i) length += Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1], z - points[i - 1]![2])
    const tx = (b[0] - a[0]) / run
    const ty = (b[1] - a[1]) / run
    const tz = (b[2] - a[2]) / run
    const own = normal?.(i)
    if (own) return { x, y, z, tx, ty, tz, nx: own[0], ny: own[1], nz: own[2] }
    const flat = Math.hypot(tx, tz) || 1
    return { x, y, z, tx, ty, tz, nx: (-tx * ty) / flat, ny: flat, nz: (-tz * ty) / flat }
  })
  return { name, length, step: length / (stations.length - 1), stations }
}

export function route(
  name: string,
  corners: readonly Corner[],
  elevation: (length: number) => readonly Knot[],
): Track {
  const parts = plan(corners)
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const knots = elevation(length)
  const count = Math.ceil(length / step)
  const points: Array<readonly [number, number, number]> = []
  for (let i = 0; i <= count; i++) {
    const s = (i / count) * length
    let rest = s
    let part = parts[0]!
    for (const candidate of parts) {
      part = candidate
      if (rest <= candidate.length || candidate === parts.at(-1)) break
      rest -= candidate.length
    }
    const [x, z] = part.at(Math.min(rest, part.length))
    // Ease the knots over 8 mm, so the slope never jumps under a ball.
    let y = 0
    for (let k = -4; k <= 4; k++) y += interpolate(knots, Math.min(length, Math.max(0, s + k * 0.1)))
    points.push([x, y / 9, z])
  }
  return fromPoints(name, points)
}

export function at(track: Track, s: number): Station {
  const { stations } = track
  const place = Math.min(stations.length - 1, Math.max(0, s / track.step))
  const i = Math.min(stations.length - 2, Math.floor(place))
  const f = place - i
  const a = stations[i]!
  const b = stations[i + 1]!
  const mix = (p: number, q: number) => p + (q - p) * f
  return {
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    tx: mix(a.tx, b.tx),
    ty: mix(a.ty, b.ty),
    tz: mix(a.tz, b.tz),
    nx: mix(a.nx, b.nx),
    ny: mix(a.ny, b.ny),
    nz: mix(a.nz, b.nz),
  }
}

/** Arc length of the station nearest a point in plan. */
export function nearest(track: Track, x: number, z: number): number {
  let best = 0
  let gap = Infinity
  track.stations.forEach((station, i) => {
    const d = (station.x - x) ** 2 + (station.z - z) ** 2
    if (d < gap) {
      gap = d
      best = i
    }
  })
  return best * track.step
}
