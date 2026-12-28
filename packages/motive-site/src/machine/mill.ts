import type { Tile } from "./layout.js"
import { edge, type Contour, type Relief } from "./relief.js"

/** One deck's surface as plain arrays, so a worker can cut it and hand it over. */
export interface Milled {
  readonly position: Float32Array<ArrayBuffer>
  readonly normal: Float32Array<ArrayBuffer>
  readonly index: Uint32Array<ArrayBuffer>
}

/** Grid lines that fall exactly on every straight edge, so walls stay crisp. */
function gridLines(from: number, size: number, step: number): number[] {
  const a = from + edge.gap
  const b = from + size - edge.gap
  const marks = [0, 0.02, 0.055, edge.bevel].flatMap((d) => [a + d, b - d])
  const fixed = [...new Set([a, b, ...marks].map((v) => Math.round(v * 1e4) / 1e4))]
    .filter((v) => v >= a - 1e-6 && v <= b + 1e-6)
    .sort((p, q) => p - q)
    .filter((v, i, all) => i === 0 || v - all[i - 1]! > 0.008)
  const out: number[] = []
  for (let i = 0; i < fixed.length - 1; i++) {
    const count = Math.max(1, Math.round((fixed[i + 1]! - fixed[i]!) / step))
    for (let k = 0; k < count; k++) out.push(fixed[i]! + ((fixed[i + 1]! - fixed[i]!) * k) / count)
  }
  out.push(fixed.at(-1)!)
  return out
}

/** How many vertices or triangles to work through between pauses. */
const slice = 3000

/** Cut every triangle that crosses a level of a contour, so edges run along the curve. */
function* follow(points: number[], tris: number[], { at, levels }: Contour) {
  const values: number[] = []
  for (let i = 0; i < points.length; i += 2) {
    values.push(at(points[i]!, points[i + 1]!))
    if (i % slice === 0) yield
  }
  for (const level of levels) {
    split(points, tris, values, at, level)
    yield
  }
}
function split(points: number[], tris: number[], field: number[], at: Contour["at"], level: number) {
  const f = (x: number, z: number) => at(x, z) - level
  // Most triangles are entirely on one side. Classify each vertex once and only
  // assemble the corners of triangles that actually need splitting.
  const signs = new Int8Array(field.length)
  for (let i = 0; i < field.length; i++) {
    const d = field[i]! - level
    signs[i] = Math.abs(d) < 1e-3 ? 0 : Math.sign(d)
  }
  const cuts = new Map<number, number>()
  const cross = (a: number, b: number) => {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const key = lo * 4194304 + hi
    const known = cuts.get(key)
    if (known !== undefined) return known
    const [ax, az, bx, bz] = [points[lo * 2]!, points[lo * 2 + 1]!, points[hi * 2]!, points[hi * 2 + 1]!]
    let [s, t] = [0, 1]
    const sign = signs[lo]!
    for (let i = 0; i < 12; i++) {
      const m = (s + t) / 2
      if (Math.sign(f(ax + (bx - ax) * m, az + (bz - az) * m)) === sign) s = m
      else t = m
    }
    const made = points.length / 2
    points.push(ax + (bx - ax) * t, az + (bz - az) * t)
    field.push(level)
    cuts.set(key, made)
    return made
  }
  const total = tris.length
  for (let i = 0; i < total; i += 3) {
    const x = signs[tris[i]!]!
    const y = signs[tris[i + 1]!]!
    const z = signs[tris[i + 2]!]!
    if (Math.min(x, y, z) >= 0 || Math.max(x, y, z) <= 0) continue
    // Rotate the triangle to put its on-curve vertex (or the lone sign) first.
    const onCurve = x === 0 || y === 0 || z === 0
    const start = onCurve ? (x === 0 ? 0 : y === 0 ? 1 : 2) : y === z ? 0 : x === z ? 1 : 2
    const a = tris[i + start]!
    const b = tris[i + ((start + 1) % 3)]!
    const c = tris[i + ((start + 2) % 3)]!
    if (onCurve) {
      const m = cross(b, c)
      tris[i] = a
      tris[i + 1] = b
      tris[i + 2] = m
      tris.push(a, m, c)
      continue
    }
    const p = cross(a, b)
    const q = cross(a, c)
    tris[i] = a
    tris[i + 1] = p
    tris[i + 2] = q
    tris.push(p, b, c, p, c, q)
  }
}

/**
 * One deck, milled. Normals point up, except on walls. The bake holds the true ones.
 * The work comes in short slices, so a page without workers can breathe between them.
 */
export function* mill({ deck, contours, heightAt }: Relief, step: number): Generator<void, Milled> {
  const position: number[] = []
  const normal: number[] = []
  const index: number[] = []
  function* cut(tile: Tile) {
    const xs = gridLines(tile.x, tile.w, step)
    const zs = gridLines(tile.z, tile.d, step)
    const points: number[] = []
    const tris: number[] = []
    for (const z of zs) for (const x of xs) points.push(x, z)
    for (let j = 0; j < zs.length - 1; j++)
      for (let i = 0; i < xs.length - 1; i++) {
        const a = j * xs.length + i
        const b = a + xs.length
        if ((i + j) % 2) tris.push(a, b, b + 1, a, b + 1, a + 1)
        else tris.push(a, b, a + 1, a + 1, b, b + 1)
      }
    const curves = contours(tile)
    for (const curve of curves) yield* follow(points, tris, curve)

    // Mark the tile edges once per vertex. Only edges shared by both ends need a skirt.
    const rim = new Uint8Array(points.length / 2)
    const first = position.length / 3
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i]!
      const z = points[i + 1]!
      const front = Math.abs(z - zs.at(-1)!) < 1e-6 ? 1 : Math.abs(z - zs[0]!) < 1e-6 ? 2 : 0
      const side = Math.abs(x - xs.at(-1)!) < 1e-6 ? 4 : Math.abs(x - xs[0]!) < 1e-6 ? 8 : 0
      rim[i / 2] = front | side
      position.push(x, heightAt(x, z, tile), z)
      normal.push(0, 1, 0)
      if (i % slice === 0) yield
    }
    const walls = curves.flatMap((curve) => (curve.wall ? [{ at: curve.at, ...curve.wall }] : []))
    const twins = walls.map(() => new Map<number, number>())
    function wallVertex(side: number, v: number, x: number, y: number, z: number) {
      const copies = twins[side]!
      let twin = copies.get(v)
      if (twin === undefined) {
        const { at, face } = walls[side]!
        const h = 1e-3
        const gx = at(x + h, z) - at(x - h, z)
        const gz = at(x, z + h) - at(x, z - h)
        const size = Math.hypot(gx, gz) || 1
        twin = position.length / 3
        position.push(x, y, z)
        normal.push((face * gx) / size, 0, (face * gz) / size)
        copies.set(v, twin)
      }
      index.push(twin)
    }

    function skirt(edge: number, x: number, y: number, z: number, u: number, h: number, w: number) {
      const start = position.length / 3
      const nx = edge & 3 ? 0 : edge & 4 ? 1 : -1
      const nz = edge & 1 ? 1 : edge & 2 ? -1 : 0
      position.push(x, y, z, x, 0, z, u, h, w, u, 0, w)
      for (let m = 0; m < 4; m++) normal.push(nx, 0, nz)
      index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
    }
    for (let i = 0; i < tris.length; i += 3) {
      if (i % slice === 0) yield
      const a = tris[i]!
      const b = tris[i + 1]!
      const c = tris[i + 2]!
      const ax = points[a * 2]!
      const az = points[a * 2 + 1]!
      const ay = position[(first + a) * 3 + 1]!
      const bx = points[b * 2]!
      const bz = points[b * 2 + 1]!
      const by = position[(first + b) * 3 + 1]!
      const cx = points[c * 2]!
      const cz = points[c * 2 + 1]!
      const cy = position[(first + c) * 3 + 1]!
      // A wall is far steeper than any channel's flank. It carries its own outward normal.
      let side = -1
      if (walls.length) {
        const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
        const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
        const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if (Math.abs(ny) < 0.3 * Math.hypot(nx, ny, nz)) {
          for (let k = 0; k < walls.length; k++) {
            const item = walls[k]!
            const d = item.at((ax + bx + cx) / 3, (az + bz + cz) / 3)
            if (d > item.from && d < item.to) {
              side = k
              break
            }
          }
        }
      }
      if (side < 0) index.push(first + a, first + b, first + c)
      else {
        wallVertex(side, a, ax, ay, az)
        wallVertex(side, b, bx, by, bz)
        wallVertex(side, c, cx, cy, cz)
      }
      const ab = rim[a]! & rim[b]!
      const bc = rim[b]! & rim[c]!
      const ca = rim[c]! & rim[a]!
      if (ab) skirt(ab, ax, ay, az, bx, by, bz)
      if (bc) skirt(bc, bx, by, bz, cx, cy, cz)
      if (ca) skirt(ca, cx, cy, cz, ax, ay, az)
    }
  }
  for (const tile of deck.tiles) yield* cut(tile)
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    index: new Uint32Array(index),
  }
}
