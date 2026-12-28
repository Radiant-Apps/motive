import { BufferAttribute, BufferGeometry, LatheGeometry, Matrix4, ShapeUtils, Vector2 } from "three"
import { grooveRise, lift, module, overpass, span, stamp, tape } from "../layout.js"
import type { Milled } from "../mill.js"
import { join as meet, rounded } from "../relief.js"

type Point = readonly [number, number]

function assemble(position: ArrayLike<number>, index: ArrayLike<number>) {
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3))
  geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1))
  return geometry
}

/** Split shared vertices wherever two faces meet at more than `angle`. */
export function crease(source: BufferGeometry, angle = 0.62): BufferGeometry {
  const flat = source.index ? source.toNonIndexed() : source
  const at = flat.getAttribute("position").array
  const count = at.length / 3
  const face = new Float32Array(count * 3)
  const size = new Float64Array(count)
  const normal = new Float32Array(count * 3)
  // The corners that meet at one place form a chain, found by where they stand.
  const place = Int32Array.from(at, (value) => Math.round(value * 2000))
  const mask = 2 ** Math.ceil(Math.log2(count * 2)) - 1
  const slots = new Int32Array(mask + 1).fill(-1)
  const next = new Int32Array(count).fill(-1)
  const last = new Int32Array(count)
  const heads: number[] = []
  function join(corner: number) {
    const [x, y, z] = [place[corner * 3]!, place[corner * 3 + 1]!, place[corner * 3 + 2]!]
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask
    for (let head; (head = slots[slot]!) >= 0; slot = (slot + 1) & mask)
      if (place[head * 3] === x && place[head * 3 + 1] === y && place[head * 3 + 2] === z) {
        next[last[head]!] = corner
        last[head] = corner
        return
      }
    slots[slot] = last[corner] = corner
    heads.push(corner)
  }
  for (let i = 0; i < count; i += 3) {
    const o = i * 3
    const [ux, uy, uz] = [at[o + 3]! - at[o]!, at[o + 4]! - at[o + 1]!, at[o + 5]! - at[o + 2]!]
    const [vx, vy, vz] = [at[o + 6]! - at[o]!, at[o + 7]! - at[o + 1]!, at[o + 8]! - at[o + 2]!]
    for (let k = i; k < i + 3; k++) {
      face[k * 3] = uy * vz - uz * vy
      face[k * 3 + 1] = uz * vx - ux * vz
      face[k * 3 + 2] = ux * vy - uy * vx
      size[k] = Math.hypot(face[k * 3]!, face[k * 3 + 1]!, face[k * 3 + 2]!) || 1
      join(k)
    }
  }
  const limit = Math.cos(angle)
  for (const head of heads)
    for (let i = head; i >= 0; i = next[i]!) {
      const [fx, fy, fz, own] = [face[i * 3]!, face[i * 3 + 1]!, face[i * 3 + 2]!, limit * size[i]!]
      let x = 0
      let y = 0
      let z = 0
      for (let j = head; j >= 0; j = next[j]!) {
        const [gx, gy, gz] = [face[j * 3]!, face[j * 3 + 1]!, face[j * 3 + 2]!]
        if (fx * gx + fy * gy + fz * gz < own * size[j]!) continue
        x += gx
        y += gy
        z += gz
      }
      const length = Math.hypot(x, y, z) || 1
      normal[i * 3] = x / length
      normal[i * 3 + 1] = y / length
      normal[i * 3 + 2] = z / length
    }
  flat.setAttribute("normal", new BufferAttribute(normal, 3))
  return flat
}

function offset(profile: readonly Point[], inset: number): readonly Point[] {
  if (!inset) return profile
  return profile.map((p, i) => {
    const a = profile.at(i - 1)!
    const b = profile[(i + 1) % profile.length]!
    const [ax, ay] = [p[0] - a[0], p[1] - a[1]]
    const [bx, by] = [b[0] - p[0], b[1] - p[1]]
    const al = Math.hypot(ax, ay) || 1
    const bl = Math.hypot(bx, by) || 1
    const nx = ay / al + by / bl
    const ny = -ax / al - bx / bl
    const nl = Math.hypot(nx, ny) || 1
    const miter = Math.min(1.6, 2 / nl)
    return [p[0] - (nx / nl) * inset * miter, p[1] - (ny / nl) * inset * miter]
  })
}

/**
 * Loft a counter-clockwise profile along y through [height, inset] sections, then cap it.
 * The inset sections turn hard edges into bevels that can hold a highlight.
 */
export function loft(
  profile: readonly Point[],
  sections: readonly Point[],
  angle?: number,
): BufferGeometry {
  return skin(
    sections.map(([y, inset]) => [y, offset(profile, inset)]),
    [true, true],
    angle,
  )
}
/** Join rings of equal length in order, from one end to the other, and cap the ends that close. */
function skin(
  rings: ReadonlyArray<readonly [y: number, ring: readonly Point[]]>,
  closed: readonly [first: boolean, last: boolean],
  angle?: number,
): BufferGeometry {
  const position: number[] = []
  const index: number[] = []
  const n = rings[0]![1].length
  for (const [y, ring] of rings) for (const [x, z] of ring) position.push(x, y, -z)
  for (let s = 0; s < rings.length - 1; s++)
    for (let i = 0; i < n; i++) {
      const a = s * n + i
      const b = s * n + ((i + 1) % n)
      index.push(a, b, a + n, b, b + n, a + n)
    }
  const last = (rings.length - 1) * n
  for (const cap of [0, 1] as const) {
    if (!closed[cap]) continue
    const contour = rings.at(-cap)![1].map(([x, z]) => new Vector2(x, z))
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, []))
      if (cap) index.push(last + a!, last + b!, last + c!)
      else index.push(c!, b!, a!)
  }
  return crease(assemble(position, index), angle)
}
/** A square chamber floor with the next chamber's opening through it, or a pocket sunk in it. */
export function chamberMesh(outer: number, inner: number, thick: number, pocket?: number): BufferGeometry {
  const outside = roundRect(outer, outer, Math.min(0.32, outer * 0.16))
  const hole = roundRect(inner, inner, Math.min(0.3, inner * 0.2))
  const top = bevelled(-thick, 0, 0.09).slice(4)
  const lip = Math.min(0.11, inner * 0.1)
  const turn = [0, 1, 2, 3].map((i) => (i / 3) * (Math.PI / 2))
  return skin(
    [
      [-thick, outside],
      ...top.map(([y, inset]) => [y, offset(outside, inset)] as const),
      ...turn.map((a) => [-lip * (1 - Math.cos(a)), offset(hole, -lip * (1 - Math.sin(a)))] as const),
      [pocket === undefined ? -thick : -pocket, hole],
    ],
    [false, pocket !== undefined],
  )
}
/** A round head with a straight drive slot, over the dark floor of the slot and its counterbore. */
export function screwMesh(): BufferGeometry {
  const [radius, slot] = [0.235, 0.034]
  const from = Math.asin(slot / radius)
  const cheek = Array.from({ length: 19 }, (_, i): Point => {
    const a = from + (i / 18) * (Math.PI - 2 * from)
    return [radius * Math.cos(a), radius * Math.sin(a)]
  })
  const dark = () => [0.07, 0.065, 0.06] as const
  return merge([
    loft(cheek, bevelled(0, 0.062, 0.02)),
    loft(cheek, bevelled(0, 0.062, 0.02)).rotateY(Math.PI),
    tint(cylinder(0.3, -0.03, 0.008, 0.004, 40), dark),
    lathe(
      [
        [0.292, 0.004],
        [0.3, 0.022],
        [0.335, 0.022],
        [0.345, 0.002],
      ],
      40,
    ),
  ])
}
/** The paper: up out of its slot, flat across the bed, then over the edge. */
export function tapeMesh(): BufferGeometry {
  const { slot, edge: lip, y, half, z } = tape
  const path: Array<readonly [number, number]> = [[slot, y - 1.6]]
  for (let i = 0; i <= 40; i++) {
    const t = i / 40
    const e = t * t * (3 - 2 * t)
    path.push([
      slot + t * 3.4,
      y - 0.2 + 0.9 * Math.sin(Math.PI * Math.min(1, t * 1.02)) * (1 - e * 0.35) + 0.212 * e,
    ])
  }
  for (let x = slot + 3.6; x < lip - 1.3; x += 0.3) path.push([x, y + 0.012])
  for (let i = 0; i <= 26; i++) {
    const a = (i / 26) * 1.5
    path.push([lip - 1.2 + 1.7 * Math.sin(a), y - 1.7 * (1 - Math.cos(a))])
  }
  const [ex, ey] = path.at(-1)!
  for (let i = 1; i <= 22; i++) {
    const t = i / 22
    path.push([ex + 0.12 * t + 0.55 * Math.sin(t * 2.4) * t, ey - t * 6.4])
  }
  const runs = [0]
  for (let i = 1; i < path.length; i++)
    runs.push(runs[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]))
  const head = runs[path.findIndex(([x], i) => i > 41 && x >= stamp.x)]!
  const under = path.find(([x], i) => i > 41 && x >= stamp.x)![0]
  const position: number[] = []
  const paper: number[] = []
  const index: number[] = []
  const across = 6
  path.forEach(([x, h], i) => {
    for (let c = 0; c <= across; c++) {
      const v = c / across
      position.push(x, h, z + (2 * v - 1) * half)
      paper.push(runs[i]! - head + (under - stamp.x), v)
      if (i && c) {
        const at = i * (across + 1) + c
        index.push(at - across - 2, at - across - 1, at - 1, at - 1, at - across - 1, at)
      }
    }
  })
  const geometry = assemble(position, index)
  geometry.setAttribute("paper", new BufferAttribute(new Float32Array(paper), 2))
  geometry.computeVertexNormals()
  return geometry
}

export function roundRect(hx: number, hz: number, r: number, steps = 6): Point[] {
  const out: Point[] = []
  const corners = [
    [hx - r, hz - r, 0],
    [-hx + r, hz - r, 1],
    [-hx + r, -hz + r, 2],
    [hx - r, -hz + r, 3],
  ] as const
  for (const [cx, cz, turn] of corners)
    for (let i = 0; i <= steps; i++) {
      const a = (turn + i / steps) * (Math.PI / 2)
      out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)])
    }
  return out
}
export function block(hx: number, hz: number, r: number, y0: number, y1: number, bevel: number) {
  return loft(roundRect(hx, hz, r), bevelled(y0, y1, bevel))
}
/** Quarter-rounds at both ends, in three facets that smooth into one highlight. */
export function bevelled(y0: number, y1: number, b: number): Point[] {
  const steps = [0, 1, 2, 3].map((i) => (i / 3) * (Math.PI / 2))
  return [
    ...steps.map((a): Point => [y0 + b * (1 - Math.cos(a)), b * (1 - Math.sin(a))]),
    ...steps.reverse().map((a): Point => [y1 - b * (1 - Math.cos(a)), b * (1 - Math.sin(a))]),
  ]
}
export function lathe(points: readonly Point[], segments = 40): BufferGeometry {
  return crease(
    new LatheGeometry(
      points.map(([x, y]) => new Vector2(x, y)),
      segments,
    ),
  )
}
export function cylinder(r: number, y0: number, y1: number, b: number, segments = 32): BufferGeometry {
  return lathe(
    [[0, y0], ...bevelled(y0, y1, b).map(([y, inset]): Point => [r - inset, y]), [0, y1]],
    segments,
  )
}
export function place(geometry: BufferGeometry, x: number, y: number, z: number, turn = 0): BufferGeometry {
  return geometry.applyMatrix4(new Matrix4().makeRotationY(turn).setPosition(x, y, z))
}

/** Join parts that share a finish into one draw call. */
export function merge(parts: readonly BufferGeometry[]): BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part))
  const count = flat.reduce((sum, part) => sum + part.getAttribute("position").count, 0)
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const ao = new Float32Array(count).fill(1)
  const color = new Float32Array(count * 3).fill(1)
  let at = 0
  for (const part of flat) {
    position.set(part.getAttribute("position").array, at * 3)
    normal.set(part.getAttribute("normal").array, at * 3)
    if (part.hasAttribute("ao")) ao.set(part.getAttribute("ao").array, at)
    if (part.hasAttribute("color")) color.set(part.getAttribute("color").array, at * 3)
    at += part.getAttribute("position").count
  }
  const out = new BufferGeometry()
  out.setAttribute("position", new BufferAttribute(position, 3))
  out.setAttribute("normal", new BufferAttribute(normal, 3))
  out.setAttribute("ao", new BufferAttribute(ao, 1))
  out.setAttribute("color", new BufferAttribute(color, 3))
  for (const part of new Set([...parts, ...flat])) part.dispose()
  return out
}
export function tint(geometry: BufferGeometry, color: (y: number) => readonly [number, number, number]) {
  const position = geometry.getAttribute("position")
  const values = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) values.set(color(position.getY(i)), i * 3)
  geometry.setAttribute("color", new BufferAttribute(values, 3))
  return geometry
}

/** What the mill cut, ready to draw. */
export function reliefMesh(geometry: BufferGeometry, { position, normal, index }: Milled) {
  geometry.setAttribute("position", new BufferAttribute(position, 3))
  geometry.setAttribute("normal", new BufferAttribute(normal, 3))
  geometry.setIndex(new BufferAttribute(index, 1))
}

/** The channel's section with walls around it, counter-clockwise from the lower left. */
function channelSection(half: number, below: number): Array<readonly [u: number, v: number, ao: number]> {
  const out: Array<readonly [number, number, number]> = []
  const r = 0.1
  const arc = (cx: number, cy: number, from: number, ao: number) => {
    for (let i = 0; i <= 3; i++) {
      const a = from + (i / 3) * (Math.PI / 2)
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), ao])
    }
  }
  const rim = 0.64
  arc(-half + r, below + r, Math.PI, 0.55)
  arc(half - r, below + r, -Math.PI / 2, 0.55)
  arc(half - r, rim - r, 0, 1)
  const inner = 0.9
  out.push([inner, rim - 0.03, 1])
  for (let i = 12; i >= -12; i--) {
    const u = (i / 12) * 0.83
    const v = grooveRise(u)
    out.push([u, v, 0.5 + 0.5 * Math.min(1, v / rim) ** 0.8])
  }
  out.push([-inner, rim - 0.03, 1])
  arc(-half + r, rim - r, Math.PI / 2, 1)
  return out
}

/** The span, swept along the same stations the ball follows across it. */
export function spanMesh(): BufferGeometry {
  const section = channelSection(1.06, -0.3)
  const n = section.length
  const position: number[] = []
  const ao: number[] = []
  const index: number[] = []
  const from = Math.floor(span.from / overpass.step)
  const to = Math.ceil(span.to / overpass.step)
  const picked = overpass.stations.filter(
    (_, i) => i >= from && i <= to && ((i - from) % 3 === 0 || i === to),
  )
  picked.forEach((p, i) => {
    const flat = Math.hypot(p.tx, p.tz)
    const inset = i === 0 || i === picked.length - 1 ? 0.03 : 0
    for (const [u, v, shade] of section) {
      const k = 1 - inset
      const lateral = u * k
      const lift = v + (v < 0 ? inset : -inset * 0.5)
      position.push(
        p.x - (p.tz / flat) * lateral + p.nx * lift,
        p.y + p.ny * lift,
        p.z + (p.tx / flat) * lateral + p.nz * lift,
      )
      ao.push(shade)
    }
  })
  for (let s = 0; s < picked.length - 1; s++)
    for (let i = 0; i < n; i++) {
      const a = s * n + i
      const b = s * n + ((i + 1) % n)
      index.push(a, a + n, b, b, a + n, b + n)
    }
  const cap = ShapeUtils.triangulateShape(
    section.map(([u, v]) => new Vector2(u, v)),
    [],
  )
  const last = (picked.length - 1) * n
  for (const [a, b, c] of cap) index.push(a!, b!, c!, last + c!, last + b!, last + a!)
  const geometry = assemble(position, index)
  geometry.setAttribute("ao", new BufferAttribute(new Float32Array(ao), 1))
  return crease(geometry)
}

/** One stair: a block with the channel cut through its top. */
export function treadMesh(floor: number, bottom: number, z: number): BufferGeometry {
  const profile = channelSection(1.06, bottom - floor).map(([u, v]): Point => [u, v])
  const half = lift.tread / 2 - 0.02
  return place(loft(profile, bevelled(-half, half, 0.05)).rotateX(Math.PI / 2), lift.x, floor, z)
}

/** A loose track tile with a quarter-turn milled into it. */
export function moduleMesh(): BufferGeometry {
  const { half, height, depth } = module
  const step = half / 44
  const lines = [0, 0.02, 0.06, 0.12]
  const axis = lines.map((d) => -half + d)
  for (let v = -half + 0.12 + step; v < half - 0.13; v += step) axis.push(v)
  axis.push(...lines.map((d) => half - d).reverse())
  const drop = (d: number) => {
    const o = 0.12 - Math.min(0.12, d)
    return 0.12 - Math.sqrt(0.0144 - o * o)
  }
  const position: number[] = []
  const ao: number[] = []
  const index: number[] = []
  const n = axis.length
  for (const z of axis)
    for (const x of axis) {
      const d = Math.abs(Math.hypot(x + half, z - half) - half)
      const y = meet(height, height - depth + grooveRise(d))
      position.push(x, y - drop(-rounded(x, z, half, half, 0)), z)
      ao.push(1 - 0.5 * Math.min(1, (height - y) / depth))
    }
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1)
    }
  const top = assemble(position, index)
  top.setAttribute("ao", new BufferAttribute(new Float32Array(ao), 1))
  top.computeVertexNormals()
  const walls: number[] = []
  const wallIndex: number[] = []
  const sides = [
    axis.map((_, i) => (n - 1) * n + i),
    axis.map((_, i) => n - 1 - i),
    axis.map((_, j) => (n - j) * n - 1),
    axis.map((_, j) => j * n),
  ]
  for (const side of sides) {
    const start = walls.length / 3
    for (const at of side) {
      const [x, y, z] = [position[at * 3]!, position[at * 3 + 1]!, position[at * 3 + 2]!]
      walls.push(x, y, z, x, 0.12, z)
    }
    for (let i = 0; i < side.length - 1; i++) {
      const a = start + i * 2
      wallIndex.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
  }
  return merge([top, crease(assemble(walls, wallIndex))])
}

/** A knurled rim: `teeth` shallow flutes around a disc. */
export function knurled(radius: number, teeth: number, y0: number, y1: number): BufferGeometry {
  const profile: Point[] = []
  for (let i = 0; i < teeth; i++)
    for (const [k, r] of [
      [0, radius - 0.045],
      [0.3, radius],
      [0.7, radius],
    ] as const) {
      const a = ((i + k) / teeth) * Math.PI * 2
      profile.push([r * Math.cos(a), r * Math.sin(a)])
    }
  return loft(profile, bevelled(y0, y1, 0.07), 0.5)
}
/** A wheel whose teeth fit the tape's feed holes, turned about y. The first tooth points along x. */
export function sprocket(radius: number, teeth: number, y0: number, y1: number): BufferGeometry {
  const turn = (2 * Math.PI) / teeth
  const [root, tip] = [0.07 / radius, 0.035 / radius]
  const profile = Array.from({ length: teeth }, (_, i) =>
    [
      [-root, radius],
      [-tip, radius + 0.13],
      [tip, radius + 0.13],
      ...[0, 1, 2, 3, 4].map((k) => [root + ((turn - 2 * root) * k) / 5, radius] as const),
    ].map(([a, r]): Point => [r! * Math.cos(i * turn + a!), r! * Math.sin(i * turn + a!)]),
  ).flat()
  return loft(profile, bevelled(y0, y1, 0.055))
}
