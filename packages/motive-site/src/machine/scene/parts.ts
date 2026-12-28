import {
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Scene,
  TorusGeometry,
  Vector3,
  type Material,
  type Vector4,
} from "three"
import { at as along, nearest } from "../centreline.js"
import {
  ballRadius,
  bay,
  beam,
  brass,
  capstan,
  chamberSizes,
  chutes,
  decks,
  dial,
  dotRadius,
  dotSpots,
  feeds,
  gateBlocks,
  guide,
  inlets,
  knife,
  laneZ,
  lift,
  module,
  moduleSeat,
  nest,
  overpass,
  pocketPath,
  pocketX,
  runs,
  socketBalls,
  stamp,
  stopPin,
  storey,
  tape,
  treadZ,
  trip,
  vane,
} from "../layout.js"
import type { Milled } from "../mill.js"
import type { Floor, Plant, Pose } from "../plant.js"
import type { Relief } from "../relief.js"
import { keyDirection } from "./bake.js"
import { bow, keys } from "./ink.js"
import { ballMaterial, cobalt, dress, vermilion, type Uniforms } from "./materials.js"
import {
  bevelled,
  block,
  chamberMesh,
  cylinder,
  knurled,
  lathe,
  loft,
  merge,
  moduleMesh,
  place,
  reliefMesh,
  roundRect,
  screwMesh,
  spanMesh,
  sprocket,
  tapeMesh,
  tint,
  treadMesh,
} from "./mesh.js"

const maxBalls = 32
type Part = Mesh<BufferGeometry, Material>
interface Kit {
  readonly scene: Scene
  readonly uniforms: Uniforms
  readonly materials: Materials
  readonly add: (geometry: BufferGeometry, material: Material, cast?: boolean, parent?: Object3D) => Part
  readonly many: (
    geometry: BufferGeometry,
    material: Material,
    count: number,
    cast?: boolean,
  ) => InstancedMesh
}
type Follow = (plant: Plant) => void
/** Texels to a side of the live shadow map, the penumbra in those texels, and samples to a pixel. */
export interface Softness {
  readonly map: number
  readonly radius: number
  readonly taps: number
}
export interface DeckScene {
  readonly index: Floor
  readonly scene: Scene
  readonly key: DirectionalLight
  readonly uniforms: Uniforms
  readonly materials: Materials
  /** Instanced parts, which three never culls by itself. */
  readonly swarm: readonly InstancedMesh[]
  readonly setSurface: (surface: Milled) => void
  readonly follow: Follow
  readonly dispose: () => void
}

function makeMaterials(uniforms: Uniforms, { taps }: Softness) {
  function physical(fields: ConstructorParameters<typeof MeshPhysicalMaterial>[0]) {
    const material = new MeshPhysicalMaterial(fields)
    material.defines = { ...material.defines, SHADOW_TAPS: taps }
    return material
  }
  return {
    relief: dress(physical({ clearcoat: 1 }), uniforms, { kind: "relief" }),
    body: dress(physical({ clearcoat: 1 }), uniforms, { kind: "body" }),
    riser: dress(physical({ clearcoat: 1 }), uniforms, { kind: "body", crown: lift.x }),
    tread: dress(physical({ metalness: 1, roughness: 0.29 }), uniforms, {
      kind: "part",
      brush: [52, 60, 1.6],
      crown: lift.x,
    }),
    satin: dress(physical({ metalness: 1, roughness: 0.29 }), uniforms, {
      kind: "part",
      brush: [52, 60, 1.6],
    }),
    plain: dress(physical({ metalness: 1, roughness: 0.24 }), uniforms, { kind: "part" }),
    brassy: dress(physical({ metalness: 1, roughness: 0.25, vertexColors: true }), uniforms, {
      kind: "part",
    }),
    paint: dress(
      physical({
        metalness: 0,
        roughness: 0.3,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
        vertexColors: true,
      }),
      uniforms,
      { kind: "part" },
    ),
    band: dress(physical({ roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 }), uniforms, {
      kind: "part",
    }),
    alarm: dress(physical({ roughness: 0.4 }), uniforms, { kind: "part" }),
    copper: dress(physical({ color: "#cf8a5c", metalness: 0.82, roughness: 0.38 }), uniforms, {
      kind: "part",
      brush: [40, 5, 46],
    }),
    bakelite: dress(
      physical({ color: "#0b0b0c", roughness: 0.52, clearcoat: 0.18, clearcoatRoughness: 0.36 }),
      uniforms,
      { kind: "part" },
    ),
    paper: dress(physical({ color: "#e9e4d6", roughness: 0.86, side: 2 }), uniforms, {
      kind: "part",
      paper: true,
    }),
    ball: ballMaterial(uniforms),
  }
}
type Materials = ReturnType<typeof makeMaterials>

const flat = (color: Color) => () => [color.r, color.g, color.b] as const
const pit = () => [0.05, 0.045, 0.04] as const
const at = new Object3D()
const matrix = new Matrix4()
const color = new Color()
const steelTab = new Color("#9aa0a8")

/** The posts, the spine and the chute that carry the deck above this one. */
function* structure(floor: 1 | 2 | 3): Generator<void, BufferGeometry[]> {
  const top = storey - 1.3
  const parts: BufferGeometry[] = []
  for (const [x, z] of [
    [-13.6, 13.6],
    [13.6, -13.6],
    [-13.9, -13.9],
  ] as const) {
    const foot = decks[floor].tiles.find(
      (tile) => x >= tile.x && x < tile.x + tile.w && z >= tile.z && z < tile.z + tile.d,
    )!.top
    parts.push(
      place(cylinder(0.42, foot - 0.02, top, 0.04, 40), x, 0, z),
      place(cylinder(0.74, foot - 0.02, foot + 0.34, 0.07, 40), x, 0, z),
      place(cylinder(0.74, top - 0.5, top, 0.07, 40), x, 0, z),
    )
    yield
  }
  // Three rods guide a falling ball. They end above the cup, so it can roll out.
  const { x, z } = chutes[floor - 1]!
  const mouth = along(floor === 1 ? runs[1]! : floor === 2 ? feeds[0]! : pocketPath, 0).y
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 2 * Math.PI + 0.35
    parts.push(
      place(cylinder(0.07, mouth + 3.1, top, 0.02, 12), x + 0.94 * Math.cos(a), 0, z + 0.94 * Math.sin(a)),
    )
  }
  for (const y of [mouth + 3.2, mouth + 11, mouth + 19, mouth + 27])
    parts.push(place(new TorusGeometry(0.94, 0.09, 12, 48).rotateX(Math.PI / 2), x, y, z))
  return parts
}

function screwsOn({ deck, heightAt }: Relief, index: Floor) {
  const spots: Array<readonly [number, number, number]> = []
  const drive = (x: number, z: number) => {
    const y = heightAt(x, z)
    const level = Array.from({ length: 8 }, (_, i) => (i / 4) * Math.PI).every(
      (a) => Math.abs(heightAt(x + Math.cos(a) * 0.42, z + Math.sin(a) * 0.42) - y) < 1e-3,
    )
    const post =
      index > 0 &&
      [
        [-13.6, 13.6],
        [13.6, -13.6],
        [-13.9, -13.9],
      ].some(([px, pz]) => Math.hypot(x - px!, z - pz!) < 1.4)
    if (level && !post) spots.push([x, y, z])
  }
  for (const tile of deck.tiles)
    for (const x of [tile.x + 0.85, tile.x + tile.w - 0.85])
      for (const z of [tile.z + 0.85, tile.z + tile.d - 0.85]) drive(x, z)
  const { plate } = deck
  if (plate)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) drive(plate.x + sx * (plate.hx - 0.48), plate.z + sz * (plate.hz - 0.48))
  return spots
}

/** Each part is a yield, so a scroll never waits for a whole deck of them. */
type Builder = (kit: Kit, relief: Relief) => Generator<void, Follow>
const builders: Readonly<Record<Floor, Builder>> = {
  *0({ add, many, materials: m }, { heightAt }) {
    const fixed = Array.from({ length: lift.slots }, (_, i) => 2 * i + 1)
    // The bake already holds the shadow of everything here that never moves.
    add(spanMesh(), m.body)
    yield
    add(
      merge(fixed.map((j) => treadMesh(lift.floor + (lift.rise * (j + 1)) / 2, 0.36, treadZ(j)))),
      m.riser,
    )
    yield
    const treads = add(
      merge(fixed.map((j) => treadMesh(lift.floor + (lift.rise * (j - 1)) / 2, -0.9, treadZ(j - 1)))),
      m.tread,
      true,
    )
    yield

    const pier = (x: number, z: number) => {
      const p = along(overpass, nearest(overpass, x, z))
      const foot = heightAt(p.x, p.z)
      return [
        place(cylinder(0.17, foot, p.y - 0.24, 0.02), p.x, 0, p.z),
        place(cylinder(0.42, foot, foot + 0.12, 0.04), p.x, 0, p.z),
        place(cylinder(0.3, p.y - 0.42, p.y - 0.26, 0.04), p.x, 0, p.z),
      ]
    }
    const hoops = inlets.flatMap(({ track, s, post }) => {
      const p = along(track, s)
      const x = p.x + post * 1.42
      const foot = heightAt(x, p.z)
      const y = p.y + 2.2
      return [
        place(new TorusGeometry(0.98, 0.085, 20, 72).rotateX(Math.PI / 2), p.x, y, p.z),
        place(cylinder(0.1, foot, y + 0.14, 0.04), x, 0, p.z),
        place(cylinder(0.24, foot, foot + 0.1, 0.03), x, 0, p.z),
        place(cylinder(0.06, -0.24, 0.24, 0.01).rotateZ(Math.PI / 2), p.x + post * 1.2, y, p.z),
      ]
    })
    add(
      merge([
        ...pier(-3, -2.9),
        ...pier(-3, -8),
        ...pier(-4.05, -12.1),
        ...[-0.34, 0.34].map((dx) =>
          place(block(0.07, 0.3, 0.06, 1.9, 3.72, 0.03), beam.x + dx, 0, beam.z),
        ),
      ]),
      m.plain,
      true,
    )
    yield

    add(merge(hoops), m.plain)
    yield

    const taper = (() => {
      const points: Array<readonly [number, number]> = []
      const [big, small] = [0.46, 0.13]
      const lean = Math.asin((big - small) / vane.reach)
      for (let i = 0; i <= 14; i++) {
        const a = -Math.PI / 2 - lean + (i / 14) * (Math.PI + 2 * lean)
        points.push([big * Math.cos(a), big * Math.sin(a)])
      }
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI / 2 + lean + (i / 8) * (Math.PI - 2 * lean)
        points.push([-vane.reach + small * Math.cos(a), small * Math.sin(a)])
      }
      return points
    })()
    const arm = add(
      merge([
        loft(taper, bevelled(0, 0.46, 0.06)),
        cylinder(0.32, 0.4, 0.62, 0.05),
        cylinder(0.12, 0.6, 0.7, 0.03, 6),
      ]),
      m.satin,
      true,
    )
    yield
    arm.position.set(vane.x, vane.y, vane.z)
    const back = new Color("#5d646e")
    const dots = many(
      tint(cylinder(dotRadius, -0.05, 0.05, 0.022, 48), (y) => (y > -0.01 ? flat(cobalt)() : flat(back)())),
      m.paint,
      2,
    )
    yield
    const tabs = many(block(0.42, 0.085, 0.08, -0.3, 0.02, 0.02), m.paint, 2)
    const rocker = add(
      loft(roundRect(beam.width / 2, beam.height / 2, 0.07), bevelled(-beam.half, beam.half, 0.05)).rotateX(
        Math.PI / 2,
      ),
      m.satin,
      true,
    )
    yield
    add(
      place(
        lathe(
          [
            [0.17, -0.02],
            [0.17, 0.05],
            [0.14, 0.08],
            [0, 0.085],
          ],
          32,
        ),
        0,
        beam.height / 2,
        0,
      ),
      m.brassy,
      false,
      rocker,
    )
    yield
    return ({ pose }) => {
      treads.position.y = pose.treads * lift.rise
      arm.rotation.y = pose.vane
      dotSpots.forEach((spot, i) => {
        at.position.set(spot.x, decks[0].tiles[0]!.top + 0.02, spot.z)
        at.rotation.set(pose.dots[i]!, 0, 0)
        at.updateMatrix()
        dots.setMatrixAt(i, at.matrix)
      })
      dots.instanceMatrix.needsUpdate = true
      gateBlocks.forEach((spot, i) => {
        at.position.set(
          spot.x + 0.35,
          4.55 + Math.max(0, pose.tabs[i]!) * 0.85,
          spot.z + (i ? 1.58 : -1.58),
        )
        at.rotation.set(0, 0, 0)
        at.updateMatrix()
        tabs.setMatrixAt(i, at.matrix)
        tabs.setColorAt(i, color.copy(steelTab).lerp(vermilion, Math.min(1, pose.flash[i]! * 1.3)))
      })
      tabs.instanceMatrix.needsUpdate = true
      tabs.instanceColor!.needsUpdate = true
      rocker.position.set(beam.x, beam.y - pose.drop, beam.z)
      rocker.rotation.x = pose.dip
    }
  },

  *1({ add, uniforms, materials: m, scene }, { heightAt }) {
    const foot = heightAt(guide.x, guide.z)
    const rods = socketBalls.flatMap((ball) => {
      const dx = ball.x - bay.x
      const dz = ball.z - bay.z
      const out = Math.hypot(dx, dz)
      const turn = Math.atan2(-dz, dx)
      return [-1, 1].map((side) =>
        place(
          cylinder(0.2, -0.72, 0.72, 0.05).rotateZ(Math.PI / 2),
          ball.x - (dz / out) * 0.62 * side,
          bay.floor + 0.02,
          ball.z + (dx / out) * 0.62 * side,
          turn,
        ),
      )
    })
    add(
      merge([
        ...(yield* structure(1)),
        ...rods,
        place(cylinder(0.24, foot, guide.height, 0.06, 40), guide.x, 0, guide.z),
        place(cylinder(0.56, foot, foot + 0.22, 0.05, 40), guide.x, 0, guide.z),
        place(cylinder(0.32, guide.height - 0.3, guide.height, 0.08, 40), guide.x, 0, guide.z),
      ]),
      m.plain,
    )
    yield
    const pin = add(
      lathe(
        [
          [0, -1.9],
          [0.2, -1.9],
          [0.2, -0.14],
          [0.18, -0.06],
          [0.12, -0.014],
          [0, 0],
        ],
        28,
      ),
      m.brassy,
      true,
    )
    yield

    const loose = new Group()
    scene.add(loose)
    const corner = [guide.x - bay.x, guide.z - bay.z] as const
    add(moduleMesh(), m.body, true, loose)
    yield
    add(block(module.half - 0.02, module.half - 0.02, 0.06, 0, 0.13, 0.012), m.band, false, loose)
    // The tile hangs from a collar on the post at the corner its channel never crosses.
    add(
      merge([
        place(
          lathe([
            [0.26, 1.86],
            [0.26, 2.56],
            [0.3, 2.6],
            [0.5, 2.6],
            [0.54, 2.56],
            [0.54, 1.86],
            [0.5, 1.82],
            [0.3, 1.82],
            [0.26, 1.86],
          ]),
          corner[0],
          0,
          corner[1],
        ),
        place(
          loft(roundRect(1.02, 0.24, 0.1), bevelled(1.9, 2.2, 0.05)),
          corner[0] - 1.06,
          0,
          corner[1] + 1.06,
          Math.PI / 4,
        ),
        // A stud ties the bracket to the tile below it.
        place(cylinder(0.2, 1.4, 2.34, 0.05, 28), corner[0] - 1.52, 0, corner[1] + 1.52),
      ]),
      m.satin,
      true,
      loose,
    )
    yield
    const axis = new Vector3(0.74, 0, -0.67)

    const thick = 2.05
    const [wide, middle, narrow, last] = chamberSizes.map((size) => size / 2 - 0.035) as [
      number,
      number,
      number,
      number,
    ]
    yield
    const chambers = [
      add(chamberMesh(wide, middle + 0.07, thick), m.body, true),
      add(chamberMesh(middle, narrow + 0.07, thick), m.body, true),
      add(chamberMesh(narrow, last + 0.035, thick, nestPocket), m.body, true),
    ]
    yield
    const [out, reach] = [last + 0.12, last + 0.17]
    const frame = add(
      merge(
        [-1, 1].flatMap((side) => [
          place(block(reach, 0.05, 0.03, 0, 0.022, 0.008), 0, 0, side * out),
          place(block(0.05, reach, 0.03, 0, 0.022, 0.008), side * out, 0, 0),
        ]),
      ),
      m.alarm,
    )
    yield
    return ({ pose }) => {
      const { y, tilt, band } = pose.module
      loose.position.set(bay.x, moduleSeat + y, bay.z)
      loose.quaternion.setFromAxisAngle(axis, tilt)
      ;(uniforms.uLoose!.value as Vector3).copy(loose.position)
      m.band.color.copy(uniforms.uBody!.value as Color).lerp(vermilion, band)
      pin.position.set(stopPin.x, 2.35 + 1.35 * pose.pin, stopPin.z)
      const floors = chamberFloors(pose)
      chambers.forEach((part, i) => part.position.set(nest.x, floors[i + 1]! - 0.03, nest.z))
      frame.position.set(nest.x, floors[3] - 0.034, nest.z)
      m.alarm.color.copy(uniforms.uEdge!.value as Color).lerp(vermilion, Math.min(1, pose.nest.flash * 1.4))
      ;(uniforms.uNestRim!.value as Vector4).set(...floors)
    }
  },

  *2({ add, many, materials: m, scene }) {
    add(
      merge([
        ...(yield* structure(2)),
        place(
          lathe([
            [1.2, brass.top - 0.02],
            ...bevelled(brass.top - 0.02, brass.top + 0.07, 0.03).map(([y, i]) => [1.26 - i, y] as const),
            [0.6, brass.top + 0.07],
          ]),
          dial.x,
          0,
          dial.z,
        ),
      ]),
      m.plain,
    )
    yield
    const pins = many(
      lathe(
        [
          [0, -1.7],
          [0.165, -1.7],
          [0.165, -0.12],
          [0.15, -0.05],
          [0.105, -0.012],
          [0.05, 0],
          [0, 0],
        ],
        28,
      ),
      m.brassy,
      8,
      true,
    )
    yield
    const knob = new Group()
    knob.position.set(dial.x, brass.top + 0.07, dial.z)
    scene.add(knob)
    add(
      merge([
        knurled(1.06, 64, 0, 0.62),
        lathe(
          [
            [0.98, 0.6],
            [0.94, 0.66],
            [0.86, 0.68],
            [0.4, 0.66],
            [0, 0.655],
          ],
          64,
        ),
      ]),
      m.brassy,
      true,
      knob,
    )
    yield
    add(
      place(tint(block(0.07, 0.36, 0.06, 0.65, 0.71, 0.015), flat(cobalt)), 0, 0, -0.5),
      m.paint,
      false,
      knob,
    )
    yield
    // One mechanical flip-dot beside each lane's exit turns cobalt when that lane holds the permit.
    const dotX = 0.55
    const dotY = decks[2].tiles[2]!.top
    add(
      merge(
        laneZ.map((z) =>
          place(
            lathe([
              [0.39, dotY - 0.02],
              [0.39, dotY + 0.04],
              [0.34, dotY + 0.06],
              [0.32, dotY + 0.04],
              [0.32, dotY - 0.02],
            ]),
            dotX,
            0,
            z,
          ),
        ),
      ),
      m.brassy,
    )
    yield
    const dotBack = new Color("#5d646e")
    const laneDots = many(
      tint(cylinder(0.31, -0.045, 0.045, 0.018, 40), (y) => (y > -0.01 ? flat(cobalt)() : flat(dotBack)())),
      m.paint,
      4,
    )
    yield
    return ({ pose }) => {
      knob.rotation.y = -pose.dial
      laneZ.forEach((z, i) => {
        for (const [k, x, up] of [
          [0, pocketX - 0.79, pose.front[i]!],
          [4, pocketX + 0.79, pose.rear[i]!],
        ] as const)
          pins.setMatrixAt(i + k, matrix.makeTranslation(x, 3.36 - 1.5 * (1 - up), z))
        at.position.set(dotX, dotY + 0.055, z)
        at.rotation.set(pose.laneDots[i]!, 0, 0)
        at.updateMatrix()
        laneDots.setMatrixAt(i, at.matrix)
      })
      pins.instanceMatrix.needsUpdate = true
      laneDots.instanceMatrix.needsUpdate = true
    }
  },

  *3({ add, uniforms, materials: m, scene }) {
    const { base } = knife
    const hingeY = knife.pivot
    const axle = tape.y + 0.012 + capstan.radius
    const bearing = tape.z - tape.half - 0.55
    /** A bent copper clip that grips a blade. */
    const clip = (x: number, z: number, height: number) => [
      place(block(0.52, 0.5, 0.06, base.top, base.top + 0.14, 0.03), x, 0, z),
      ...[-0.2, 0.2].map((dx) => place(block(0.055, 0.38, 0.04, base.top, height, 0.025), x + dx, 0, z)),
    ]
    yield
    const sides = [-knife.gauge / 2, knife.gauge / 2]
    add(merge(yield* structure(3)), m.plain)
    yield
    add(
      merge([
        // The clevis that carries the arm, the head's guide, and two bars that hold the paper flat.
        place(block(0.82, 0.62, 0.12, 2.8, 3.0, 0.04), stamp.x, 0, stamp.clevis),
        ...[-0.42, 0.42].map((dx) =>
          place(block(0.12, 0.42, 0.1, 2.9, stamp.pivot + 0.42, 0.05), stamp.x + dx, 0, stamp.clevis),
        ),
        place(
          cylinder(0.15, -0.72, 0.72, 0.04, 24).rotateZ(Math.PI / 2),
          stamp.x,
          stamp.pivot,
          stamp.clevis,
        ),
        ...[-3.6, 11.3].flatMap((x) => [
          place(
            cylinder(0.1, -tape.half - 0.5, tape.half + 0.5, 0.03, 20).rotateX(Math.PI / 2),
            x,
            tape.y + 0.16,
            tape.z,
          ),
          ...[-1, 1].map((side) =>
            place(cylinder(0.19, 2.78, 3.12, 0.04, 24), x, 0, tape.z + side * (tape.half + 0.5)),
          ),
        ]),
        // One stout bearing carries the capstan from behind, so nothing stands before its wheels.
        place(block(0.56, 0.33, 0.12, 2.78, 2.96, 0.04), capstan.x, 0, bearing),
        place(
          loft(
            [
              [-0.42, -0.9],
              [0.42, -0.9],
              [0.3, 0.12],
              [0.16, 0.3],
              [-0.16, 0.3],
              [-0.3, 0.12],
            ],
            bevelled(-0.24, 0.24, 0.05),
          ).rotateX(Math.PI / 2),
          capstan.x,
          axle,
          bearing,
        ),
      ]),
      m.plain,
      true,
    )
    yield
    add(block(base.hx, base.hz, 0.5, 2.5, base.top, 0.12).translate(base.x, 0, base.z), m.bakelite, true)
    add(
      merge([
        ...sides.flatMap((dx) => [
          ...clip(knife.x + dx, knife.hinge, hingeY + 0.3),
          ...clip(knife.x + dx, knife.hinge - knife.jaw, hingeY + 0.36),
        ]),
        ...sides.map((dx) =>
          place(
            cylinder(0.12, -0.36, 0.36, 0.03, 20).rotateZ(Math.PI / 2),
            knife.x + dx,
            hingeY,
            knife.hinge,
          ),
        ),
        // Terminal studs at both ends of the base.
        ...sides.flatMap((dx) =>
          [base.z - base.hz + 0.62, base.z + base.hz - 0.55].flatMap((z) => [
            place(cylinder(0.3, base.top, base.top + 0.2, 0.05, 6), knife.x + dx * 1.9, 0, z),
            place(cylinder(0.15, base.top, base.top + 0.52, 0.04, 20), knife.x + dx * 1.9, 0, z),
          ]),
        ),
      ]),
      m.brassy,
      true,
    )
    yield
    const blades = new Group()
    blades.position.set(knife.x, hingeY, knife.hinge)
    scene.add(blades)
    add(
      merge(
        sides.map((dx) =>
          place(
            loft(roundRect(0.38, knife.blade / 2, 0.12), bevelled(-0.075, 0.075, 0.03)).rotateZ(
              Math.PI / 2,
            ),
            dx,
            0,
            -knife.blade / 2 + 0.3,
          ),
        ),
      ),
      m.copper,
      true,
      blades,
    )
    yield
    add(
      merge([
        place(block(knife.gauge / 2 + 0.42, 0.36, 0.14, -0.36, 0.36, 0.1), 0, 0, -knife.bar),
        place(
          lathe(
            [
              [0, 0.2],
              [0.3, 0.2],
              [0.28, 0.5],
              [0.34, 0.9],
              [0.47, 1.6],
              [0.5, 2.1],
              [0.42, 2.5],
              [0.24, 2.7],
              [0, 2.74],
            ],
            40,
          ).rotateX(-Math.PI / 2),
          0,
          0,
          -knife.bar,
        ),
      ]),
      m.bakelite,
      true,
      blades,
    )
    yield

    const arm = new Group()
    arm.position.set(stamp.x, stamp.pivot, stamp.clevis)
    scene.add(arm)
    const nose = stamp.pivot - tape.y - 0.012
    const beamProfile = [
      [-0.26, 0.9],
      [-0.2, -stamp.reach + 0.3],
      [0.2, -stamp.reach + 0.3],
      [0.26, 0.9],
    ] as const
    add(
      merge([
        loft(beamProfile, bevelled(-0.2, 0.2, 0.07)),
        cylinder(0.36, -0.28, 0.28, 0.05).rotateZ(Math.PI / 2),
        // The head: a turned stem that ends in a flat ring.
        place(
          lathe(
            [
              [0, -nose],
              [0.68, -nose],
              [0.71, -nose + 0.03],
              [0.71, -nose + 0.34],
              [0.67, -nose + 0.4],
              [0.42, -nose + 0.5],
              [0.3, -nose + 0.66],
              [0.3, 0.3],
              [0.27, 0.35],
              [0, 0.36],
            ],
            56,
          ),
          0,
          0,
          stamp.reach,
        ),
      ]),
      m.satin,
      true,
      arm,
    )
    yield
    add(
      merge([
        place(cylinder(0.46, -0.46, 0.46, 0.08, 40).rotateZ(Math.PI / 2), 0, 0, -1.05),
        place(cylinder(0.2, 0.34, 0.5, 0.05, 32), 0, 0, stamp.reach),
      ]),
      m.brassy,
      true,
      arm,
    )
    yield
    add(tapeMesh(), m.paper, true)
    yield

    // Two toothed wheels on one shaft. They run in the feed holes, so the marks pass between them.
    const roller = new Group()
    roller.position.set(capstan.x, axle, tape.z)
    scene.add(roller)
    const face = 0.13
    const shaft = (r: number, from: number, to: number, bevel: number, sides?: number) =>
      cylinder(r, from, to, bevel, sides).rotateX(Math.PI / 2)
    add(
      merge([
        ...[-1, 1].map((side) =>
          sprocket(capstan.radius - 0.012, capstan.teeth, -face, face)
            .rotateX(Math.PI / 2)
            .translate(0, 0, side * tape.half * 0.85),
        ),
        shaft(0.15, bearing - tape.z - 0.42, 1.2, 0.03),
        shaft(0.27, bearing - tape.z - 0.5, bearing - tape.z - 0.26, 0.05, 6),
        knurled(0.3, 24, 1.1, 1.62).rotateX(Math.PI / 2),
        // The wheel looks the same after a third of a turn, as it has after every frame.
        ...[0, 1, 2].map((i) => {
          const z = tape.half * 0.85 + face
          return tint(shaft(0.13, z - 0.02, z + 0.004, 0.002, 28), pit)
            .translate(0, 0.45, 0)
            .rotateZ((i * 2 * Math.PI) / 3)
        }),
      ]),
      m.brassy,
      true,
      roller,
    )
    yield
    // The plunger carries on the curve of the cup, so a ball rolls onto it without a step.
    const plunger = add(
      lathe(
        [
          [0, -0.9],
          [0.2, -0.9],
          [0.2, -0.3],
          [trip.radius - 0.08, -0.26],
          [trip.radius, -0.18],
          [trip.radius, 0.05],
          [trip.radius - 0.05, 0.075],
          [0.45, 0.04],
          [0.2, 0.008],
          [0, 0],
        ],
        56,
      ),
      m.brassy,
    )
    yield
    return ({ pose }) => {
      const { blade, arm: raised, feed, power, stamped, trip: dip } = pose.press
      const frame = Math.round(feed)
      // Both turn about x. The blades point away from the viewer, and the arm toward them.
      blades.rotation.x = blade
      arm.rotation.x = -raised
      roller.rotation.z = (feed - frame) * capstan.turn
      plunger.position.set(trip.x, trip.y + dip, trip.z)
      uniforms.uFrame!.value = frame
      uniforms.uFeed!.value = feed - frame
      uniforms.uStamped!.value = stamped
      uniforms.uPower!.value = power
    }
  },
}

const nestPocket = 0.62
/** Heights of the well's rim and its three moving floors. */
function chamberFloors({ nest: { down } }: Pose): [number, number, number, number] {
  const a = nest.rim - down[0] * nest.step
  const b = a - down[1] * nest.step
  return [nest.rim, a, b, b - down[2] * nest.step]
}
/** Balls that belong to a deck and never join the traffic. */
function fixtures(floor: Floor, pose: Pose): ReadonlyArray<readonly [number, number, number]> {
  if (floor !== 1) return []
  const seat = chamberFloors(pose)[3] - 0.03 - nestPocket + ballRadius
  return [...socketBalls.map(({ x, y, z }) => [x, y, z] as const), [nest.x, seat + pose.nest.hop, nest.z]]
}

export interface DeckInput {
  readonly index: Floor
  readonly relief: Relief
  readonly uniforms: Uniforms
  readonly handheld: boolean
  readonly coarse: boolean
  readonly soft: Softness
  readonly breathe: () => Promise<void>
}
export async function buildDeck({
  index,
  relief,
  uniforms,
  handheld,
  coarse,
  soft,
  breathe,
}: DeckInput): Promise<DeckScene> {
  const scene = new Scene()
  const materials = makeMaterials(uniforms, soft)
  const geometries: BufferGeometry[] = []
  const swarm: InstancedMesh[] = []
  function own(geometry: BufferGeometry) {
    if (!geometry.hasAttribute("color")) tint(geometry, () => [1, 1, 1])
    geometries.push(geometry)
  }
  function add(geometry: BufferGeometry, material: Material, cast = false, parent: Object3D = scene): Part {
    own(geometry)
    const mesh = new Mesh(geometry, material)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  function many(geometry: BufferGeometry, material: Material, count: number, cast = false) {
    own(geometry)
    const mesh = new InstancedMesh(geometry, material, count)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    swarm.push(mesh)
    scene.add(mesh)
    return mesh
  }

  const key = new DirectionalLight(0xffffff, 1)
  const spread = index === 3 ? 27 : 23
  key.target.position.set(0, 2, 0)
  key.position.copy(keyDirection).multiplyScalar(60).add(key.target.position)
  key.castShadow = true
  key.shadow.mapSize.setScalar(soft.map)
  Object.assign(key.shadow.camera, {
    left: -spread,
    right: spread,
    top: spread,
    bottom: -spread,
    near: 30,
    far: 95,
  })
  key.shadow.bias = -0.0012
  key.shadow.normalBias = 0.04
  key.shadow.radius = soft.radius
  key.shadow.autoUpdate = false
  scene.add(key, key.target)

  // Three keys the shader on the presence of both attributes. Declare them before
  // compilation so filling the buffers later won't recompile on the first draw.
  const bed = new BufferGeometry()
  reliefMesh(bed, { position: new Float32Array(0), normal: new Float32Array(0), index: new Uint32Array(0) })
  geometries.push(bed)
  const slab = new Mesh(bed, materials.relief)
  slab.receiveShadow = true
  scene.add(slab)
  const carrier = block(14.92, 14.92, 0.5, -1.3, -0.05, 0.12)
  add(carrier, materials.body)
  await breathe()
  const work = builders[index]({ scene, uniforms, materials, add, many }, relief)
  let part = work.next()
  while (!part.done) {
    await breathe()
    part = work.next()
  }
  const pose = part.value
  await breathe()

  if (keys[index]!.length)
    add(
      merge(
        keys[index]!.map(([x, z, across]) => {
          const top = Math.min(relief.heightAt(x + 0.2, z + 0.2), relief.heightAt(x - 0.2, z - 0.2))
          return place(loft(bow, bevelled(top - 0.5, top + 0.014, 0.03)), x, 0, z, across ? Math.PI / 2 : 0)
        }),
      ),
      materials.brassy,
    )
  await breathe()
  const spots = screwsOn(relief, index)
  const screws = many(screwMesh(), materials.brassy, spots.length)
  for (const [i, [x, y, z]] of spots.entries())
    screws.setMatrixAt(i, matrix.makeRotationY(i * 1.9 + 0.4).setPosition(x, y, z))
  await breathe()
  const balls = many(
    new IcosahedronGeometry(ballRadius, handheld ? 6 : coarse ? 9 : 14),
    materials.ball,
    maxBalls,
    true,
  )
  const seen = uniforms.uBalls!.value as Vector4[]

  return {
    index,
    scene,
    key,
    uniforms,
    materials,
    swarm,
    setSurface: (surface) => reliefMesh(bed, surface),
    follow(plant) {
      pose(plant)
      let count = 0
      const put = (x: number, y: number, z: number) => {
        balls.setMatrixAt(count, at.matrix)
        seen[count++]!.set(x, y, z, ballRadius)
      }
      for (const [x, y, z] of fixtures(index, plant.pose)) {
        at.matrix.makeTranslation(x, y, z)
        put(x, y, z)
      }
      for (const ball of plant.balls) {
        if (ball.floor !== index || count === maxBalls) continue
        at.position.set(ball.x, ball.y, ball.z)
        at.quaternion.set(...ball.spin)
        at.updateMatrix()
        put(ball.x, ball.y, ball.z)
      }
      balls.count = count
      uniforms.uBallCount!.value = count
      balls.instanceMatrix.needsUpdate = true
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose()
      for (const material of Object.values(materials)) material.dispose()
      for (const mesh of swarm) mesh.dispose()
      key.shadow.dispose()
    },
  }
}
