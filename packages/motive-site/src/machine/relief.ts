import { dishCone, dishRise, groove, grooveRise, type Deck, type Feature, type Tile } from "./layout.js"

/** Steep walls lean by half a millimetre, so the baked normals can resolve them. */
export const wall = 0.05
export const edge = { gap: 0.03, bevel: 0.11 }
/** Map one square of the deck to every baked texture. */
export const region = { min: -15.5, size: 31 }
export const reach = 2.1

export interface Channel {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly tx: number
  readonly tz: number
  readonly slope: number
}
/** A curve that mesh edges must follow, given as a signed distance and the levels that matter. */
export interface Contour {
  readonly at: (x: number, z: number) => number
  readonly levels: readonly number[]
  /** The steep band between two levels, and which way it faces along the gradient. */
  readonly wall?: { readonly from: number; readonly to: number; readonly face: 1 | -1 }
}
export interface Relief {
  readonly deck: Deck
  readonly channels: ReadonlyArray<readonly Channel[]>
  readonly heightAt: (x: number, z: number, tile?: Tile) => number
  readonly contours: (tile: Tile) => readonly Contour[]
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export function rounded(px: number, pz: number, hx: number, hz: number, r: number) {
  const qx = Math.abs(px) - hx + r
  const qz = Math.abs(pz) - hz + r
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r
}
/** How far a quarter-round of radius `b` has dropped at depth `t` from its edge. */
function round(t: number, b: number) {
  const d = b - clamp(t, 0, b)
  return b - Math.sqrt(b * b - d * d)
}
function shape(feature: Feature, x: number, z: number, h: number) {
  const d = rounded(x - feature.x, z - feature.z, feature.hx, feature.hz, feature.r)
  if (feature.kind === "raise") {
    if (d > wall) return h
    const top = feature.y + (feature.slope ?? 0) * (x - feature.x)
    const y =
      d <= 0 ? top - round(-d, feature.bevel) : top - feature.bevel + (h - top + feature.bevel) * (d / wall)
    return Math.max(h, y)
  }
  if (d >= feature.bevel) return h
  const lip = h - round(d, feature.bevel)
  return d >= 0 ? lip : Math.min(h, lip + (feature.y - lip) * clamp(-d / wall, 0, 1))
}
/** A cut meets the surface it was made in with a small fillet. */
export function join(h: number, cut: number) {
  const e = Math.max(groove.fillet - Math.abs(h - cut), 0) / groove.fillet
  return Math.min(h, cut) - (e * e * groove.fillet) / 4
}
function trim(tile: Tile, x: number, z: number) {
  const t = Math.min(x - tile.x, tile.x + tile.w - x, z - tile.z, tile.z + tile.d - z) - edge.gap
  return round(t, edge.bevel)
}

const cell = 1
const fine = 0.25
const column = (x: number, z: number) => Math.floor(x / cell) * 4096 + Math.floor(z / cell)

/** The one height function of a deck. Meshes sample it here, and the bake repeats it per texel. */
export function createRelief(deck: Deck): Relief {
  const { dish, features, tiles } = deck
  const holds = (tile: Tile, x: number, z: number) =>
    x >= tile.x && x < tile.x + tile.w && z >= tile.z && z < tile.z + tile.d
  const own = (tile: Tile) => features.filter((item) => holds(tile, item.x, item.z))
  const dishTile = tiles.find((tile) => holds(tile, dish.x, dish.z))
  const cone = dishTile && dishCone(dish, dishTile.top)
  const cache = new Map(tiles.map((tile) => [tile, own(tile)]))

  function base(tile: Tile, x: number, z: number): number {
    let h = tile.top
    for (const feature of cache.get(tile)!) h = shape(feature, x, z, h)
    if (tile !== dishTile) return h
    const d = Math.hypot(x - dish.x, z - dish.z)
    if (cone && d >= cone.knee) {
      if (d < cone.flare) h = cone.rise + cone.slope * (d - cone.knee)
      else if (d < cone.flare + cone.lip)
        h = tile.top - (cone.slope * cone.lip * (1 - (d - cone.flare) / cone.lip) ** 2) / 2
    } else if (d < dish.radius) h = dishRise(dish, d)
    else if (d < dish.radius + 0.1) h -= round(d - dish.radius, 0.1)
    if (d < dish.drain) h -= 1.7 * clamp((dish.drain - d) / wall, 0, 1)
    return h
  }

  // Milled runs, with a short overrun at each end so neighbouring cuts always meet.
  const channels = deck.milled.map(({ track, from, to }) => {
    const run = track.stations
      .filter((_, i) => i * track.step >= from - 1e-6 && i * track.step <= to + 1e-6)
      .map(({ x, y, z, tx, ty, tz }): Channel => {
        const flat = Math.hypot(tx, tz) || 1
        return { x, y, z, tx: tx / flat, tz: tz / flat, slope: ty / flat }
      })
    const extend = (p: Channel, by: number): Channel => ({
      ...p,
      x: p.x + p.tx * by,
      z: p.z + p.tz * by,
      y: p.y + p.slope * by,
    })
    return [extend(run[0]!, -0.5), ...run, extend(run.at(-1)!, 0.5)]
  })
  interface Near extends Channel {
    readonly run: number
  }
  const near = new Map<number, Near[]>()
  for (const [run, channel] of channels.entries())
    for (const station of channel) {
      const p = { ...station, run }
      for (let x = p.x - reach; x < p.x + reach + cell; x += cell)
        for (let z = p.z - reach; z < p.z + reach + cell; z += cell) {
          const key = column(x, z)
          const list = near.get(key)
          if (!list) near.set(key, [p])
          else if (list.at(-1) !== p) list.push(p)
        }
    }
  /** The stations that can shape any point of one small square, still in run order. */
  const shaping = new Map<number, readonly Near[]>()
  // Reuse the distance and per-run bounds while filling the fine grid. Only the
  // stations that can actually cut a square need to live as long as the square.
  const ceiling = new Float64Array(channels.length)
  const distances: number[] = []
  function around(x: number, z: number): readonly Near[] {
    const [i, j] = [Math.floor(x / fine), Math.floor(z / fine)]
    const key = i * 4096 + j
    const known = shaping.get(key)
    if (known) return known
    const [cx, cz, slack] = [(i + 0.5) * fine, (j + 0.5) * fine, fine * Math.SQRT1_2]
    const all = near.get(column(x, z)) ?? []
    ceiling.fill(Infinity)
    for (let k = 0; k < all.length; k++) {
      const p = all[k]!
      const d = Math.hypot(p.x - cx, p.z - cz)
      distances[k] = d
      // No point of the square is cut higher than this by each run.
      if (d + slack < reach) ceiling[p.run] = Math.min(ceiling[p.run]!, p.y + grooveRise(d + slack))
    }
    const kept: Near[] = []
    for (let k = 0; k < all.length; k++) {
      const p = all[k]!
      if (p.y + grooveRise(Math.max(0, distances[k]! - slack)) <= ceiling[p.run]!) kept.push(p)
    }
    shaping.set(key, kept)
    return kept
  }
  /** The milled surface at a point, or a height above everything where nothing was cut. */
  function cutAt(x: number, z: number): number {
    let best = 99
    for (const p of around(x, z)) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d < reach * reach) best = Math.min(best, p.y + grooveRise(Math.sqrt(d)))
    }
    return best
  }
  /** Which of the two lowest cuts wins here. It changes sign along the ridge between them. */
  const lows = new Float64Array(channels.length)
  function ridge(x: number, z: number): number {
    lows.fill(99)
    for (const p of around(x, z)) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d < reach * reach) lows[p.run] = Math.min(lows[p.run]!, p.y + grooveRise(Math.sqrt(d)))
    }
    let first = 0
    for (let run = 1; run < lows.length; run++) if (lows[run]! < lows[first]!) first = run
    let second = -1
    // Runs that share a channel cut the same surface, so look past those.
    for (let run = 0; run < lows.length; run++)
      if (lows[run]! < 99 && lows[run]! > lows[first]! + 2e-3 && (second < 0 || lows[run]! < lows[second]!))
        second = run
    if (second < 0) return 4
    return (lows[first]! - lows[second]!) * (first < second ? 1 : -1)
  }

  return {
    deck,
    channels,
    heightAt(x, z, tile = tiles.find((item) => holds(item, x, z))) {
      return tile ? join(base(tile, x, z), cutAt(x, z)) - trim(tile, x, z) : 0
    },
    contours(tile) {
      const out = cache.get(tile)!.map((item): Contour => {
        const at = (x: number, z: number) => rounded(x - item.x, z - item.z, item.hx, item.hz, item.r)
        const b = item.bevel
        return item.kind === "raise"
          ? { at, levels: [wall, 0, -0.08 * b, -0.35 * b, -b], wall: { from: 0, to: wall, face: 1 } }
          : { at, levels: [-wall, 0, 0.08 * b, 0.35 * b, b], wall: { from: -wall, to: 0, face: -1 } }
      })
      if (tile === dishTile) {
        const from = (radius: number) => (x: number, z: number) =>
          Math.hypot(x - dish.x, z - dish.z) - radius
        if (cone) {
          out.push({ at: from(cone.knee), levels: [0] })
          out.push({ at: from(cone.flare), levels: [-0.04, 0, 0.04, 0.08, 0.12, cone.lip] })
        } else out.push({ at: from(dish.radius), levels: [0, 0.035, 0.1] })
        out.push({ at: from(dish.drain), levels: [-0.1, -wall, 0], wall: { from: -wall, to: 0, face: -1 } })
      }
      // Last, the rim of every channel, where its flank meets whatever it was cut from.
      out.push({
        at: (x, z) => Math.min(4, cutAt(x, z) - base(tile, x, z)),
        levels: [-groove.fillet, 0, groove.fillet],
      })
      out.push({ at: ridge, levels: [0] })
      return out
    },
  }
}
