import {
  Box3,
  Color,
  Frustum,
  MathUtils,
  Matrix4,
  Mesh,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Timer,
  Vector3,
  WebGLRenderer,
  type Vector4,
  type WebGLCubeRenderTarget,
} from "three"
import { bay, brass, decks, knife, module, moduleSeat, nest, span, overpass, storey } from "../layout.js"
import { startMill } from "../millWorker.js"
import type { Floor, Plant } from "../plant.js"
import { createRelief } from "../relief.js"
import { bake, groundHalf, groundY, type Bake } from "./bake.js"
import { inkTexture, printTexture } from "./ink.js"
import {
  deckUniforms,
  groundMaterial,
  looks,
  stairUniforms,
  studioMaterial,
  themeUniforms,
  type ThemeName,
} from "./materials.js"
import { buildDeck, type DeckScene, type Softness } from "./parts.js"
import { createGovernor, ladder } from "./quality.js"

export type Part = "diverter" | "gateA" | "gateB" | "dial" | "socket" | "nest" | "switch" | "inlet"
export type Focus = "socket" | "nest"
export interface Frame {
  readonly calls: number
  readonly triangles: number
  readonly cpuMs: number
}
/** Where the page leaves room for one floor, in CSS pixels from the canvas corner. */
export interface Window {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}
export interface Stage {
  readonly setTheme: (theme: ThemeName) => void
  /** Glide to a place between floors. 0 is the top deck and 3 is the last. */
  readonly descend: (to: number, immediate?: boolean) => void
  /** On a narrow page, floor 2 shows one of its two mechanisms at a time. */
  readonly focus: (part: Focus) => void
  readonly resize: (windows: readonly Window[]) => void
  readonly pick: (x: number, y: number) => Part | undefined
  /** Where a point on one deck shows, in CSS pixels from the canvas corner. */
  readonly project: (floor: Floor, point: readonly [number, number, number]) => readonly [number, number]
  /** Ask for frames until everything is still. */
  readonly wake: (immediate?: boolean) => void
  /** Ask for one frame that reports where the camera is, though it has not moved. */
  /** Stop the clock while the page has scrolled past. */
  readonly pause: (paused: boolean) => void
  /** Resolves once every deck has been milled and lit. */
  readonly ready: Promise<void>
  readonly frame: () => Frame
  readonly frames: () => number
  readonly running: () => boolean
  /** Step and draw `count` frames back to back, waiting for the GPU each time. */
  readonly measure: (count: number) => { readonly mean: number; readonly worst: number }
  readonly dispose: () => void
}

interface View {
  readonly target: readonly [number, number, number]
  readonly azimuth: number
  readonly elevation: number
  /** Centimetres across, and down, that must fit the floor's window. */
  readonly width: number
  readonly height: number
}
const wide: readonly View[] = [
  { target: [-6, 1.2, -6], azimuth: 45, elevation: 31, width: 41.5, height: 17.5 },
  { target: [-1.5, 3.0, 2.3], azimuth: 45, elevation: 42, width: 24, height: 20 },
  { target: [5.9, 2.4, 7.0], azimuth: 40, elevation: 43, width: 18, height: 15.5 },
  { target: [1.9, 3.4, -0.4], azimuth: 42, elevation: 33, width: 22.5, height: 17 },
]
const narrow: readonly View[] = [
  { target: [0.3, 1.4, 0.4], azimuth: 26, elevation: 55, width: 32, height: 37 },
  { target: [-2.6, 3.4, 6.6], azimuth: 38, elevation: 45, width: 14, height: 13 },
  { target: [7.3, 2.6, 9.9], azimuth: 34, elevation: 48, width: 11.8, height: 13.6 },
  { target: [2.8, 3.6, 0.9], azimuth: 34, elevation: 40, width: 16.5, height: 16 },
]
const nestView: View = { target: [2.2, 4.2, -4.2], azimuth: 40, elevation: 46, width: 13, height: 12 }
const wideNestView: View = {
  target: [1.1, 3.6, -2.0],
  azimuth: 42,
  elevation: 44,
  width: 19.5,
  height: 16.5,
}
const rooms = { obsidian: "night", ceramic: "day" } as const
type Room = (typeof rooms)[ThemeName] | "dark"
const pages = { obsidian: 0x07090d, ceramic: 0xfaf9f5 }
const radians = Math.PI / 180
const fov = 19
const floors = [0, 1, 2, 3] as const

export const contextOptions = {
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
} as const

export async function createStage(
  canvas: HTMLCanvasElement,
  plant: Plant,
  first: ThemeName,
  /** Runs once for each frame in which the camera moved, and never while it is still. */
  moved: (depth: number) => void = () => undefined,
  firstFrame?: () => void,
  { mill, coarse, handheld } = startMill(),
  signal?: AbortSignal,
): Promise<Stage> {
  const renderer = new WebGLRenderer({ canvas, ...contextOptions })
  const soft: Softness = handheld
    ? { map: 768, radius: 2.25, taps: 5 }
    : { map: coarse ? 1024 : 2048, radius: coarse ? 3 : 4.6, taps: 14 }
  renderer.toneMapping = NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.setClearColor(0, 0)
  renderer.autoClear = false
  renderer.info.autoReset = false
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  let disposed = false
  for (const floor of floors) mill.order(floor)

  let scrolledAt = -Infinity
  const scrolled = () => {
    scrolledAt = performance.now()
  }
  // Compositor scrolling is only smooth while nothing else wants the GPU or the thread.
  if (handheld) addEventListener("scroll", scrolled, { passive: true })
  /** Whether to hold back for a scroll. Nobody waits to see the floor they have already reached. */
  const scrolling = () =>
    !disposed && performance.now() - scrolledAt < 150 && built[Math.round(goal)] !== undefined
  async function still() {
    while (scrolling()) await new Promise<void>((resolve) => setTimeout(resolve, 50))
  }
  /** A frame that shares its time with the mill says nothing about how fast this device draws. */
  let milled = true
  let breath = performance.now()
  const slice = handheld ? 4 : 8
  /** Hand the thread back once a slice of work has run for long enough, and wait out a scroll. */
  async function breathe(budget = slice) {
    milled = true
    if (performance.now() - breath < budget && !scrolling()) return
    await new Promise<void>((resolve) => setTimeout(resolve))
    await still()
    breath = performance.now()
  }
  /** The next frame that a scroll does not need. */
  async function turn() {
    milled = true
    await still()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }

  // Each room is prefiltered the first time it lights something. Most visits never see all three.
  const prefilter = new PMREMGenerator(renderer)
  const sky = new SphereGeometry(20, 32, 16)
  const lit = new Map<Room, WebGLCubeRenderTarget>()
  function environment(room: Room) {
    const known = lit.get(room)
    if (known) return known.texture
    const material = studioMaterial(room)
    const inside = new Scene()
    inside.add(new Mesh(sky, material))
    const result = prefilter.fromScene(inside, 0, 0.1, 100, { size: 256 })
    material.dispose()
    renderer.setRenderTarget(null)
    lit.set(room, result)
    if (lit.size === 3) {
      prefilter.dispose()
      sky.dispose()
    }
    return result.texture
  }
  environment(rooms[first])

  const shared = themeUniforms()
  const print = printTexture(anisotropy)
  const built: Array<DeckScene | undefined> = [undefined, undefined, undefined, undefined]
  const owned: Array<{ readonly dispose: () => void }> = [print]
  const camera = new PerspectiveCamera(fov, 1, 20, 400)

  async function make(index: Floor) {
    const relief = createRelief(decks[index])
    if (index) await breathe()
    if (disposed) return
    const maps: Bake = bake(renderer, relief, {
      size: coarse ? 1536 : 2560,
      scale: coarse ? 1 : 0.8,
      ground: index === 3,
      bridge: index === 0 ? { track: overpass, ...span } : undefined,
      turn,
      stopped: () => disposed,
      passesPerTurn: index ? 1 : 2,
      ...stairUniforms(index),
    })
    owned.push(maps)
    // While the loader is up we can build parts in longer slices alongside the bake.
    // Keep the short slices for scrolling and animating the running machine.
    if (index) await maps.ready
    const pause = index ? breathe : () => breathe(32)
    await pause()
    if (disposed) return
    const ink = inkTexture(relief, index, coarse ? 1536 : 3072, anisotropy)
    owned.push(ink)
    renderer.initTexture(ink)
    await pause()
    if (disposed) return
    const uniforms = deckUniforms(shared, { ...maps, ink }, decks[index], index)
    uniforms.uPrint!.value = print
    const deck = await buildDeck({
      index,
      relief,
      uniforms,
      handheld,
      coarse,
      soft,
      breathe: pause,
    })
    if (disposed) return deck.dispose()
    owned.push(deck)
    if (index === 3) {
      const table = new Mesh(
        new PlaneGeometry(groundHalf * 2, groundHalf * 2).rotateX(-Math.PI / 2),
        groundMaterial(uniforms, soft.taps),
      )
      table.position.y = groundY
      table.receiveShadow = true
      table.renderOrder = -1
      deck.scene.add(table)
      owned.push(table.geometry, table.material)
    }
    // Only the last deck goes dark.
    if (index === 3) environment("dark")
    if (index) await breathe()
    if (disposed) return
    deck.follow(plant)
    light(deck)
    aimAt(deck)
    // Linking needs the materials and lights, but neither the mesh nor the finished bake.
    const [surface] = await Promise.all([
      mill.take(index, relief, breathe),
      renderer.compileAsync(deck.scene, camera),
      maps.ready,
    ])
    if (!surface || disposed) return
    deck.setSurface(surface)
    await still()
    if (disposed) return
    deck.follow(plant)
    light(deck)
    built[index] = deck
    deck.key.shadow.needsUpdate = true
    dirty = true
    wake()
  }

  // A theme change moves every pigment together. The geometry and the bakes are shared.
  let theme = first
  let previous = first
  let blend = 1
  const scratch = new Color()
  const now = { key: 1, environment: 1, exposure: 1, room: environment(rooms[first]) }
  function repaint(t: number) {
    const a = looks[previous]
    const b = looks[theme]
    const mixColor = (uniform: string, pick: (look: typeof a) => string) => {
      const color = shared[uniform]!.value as Color
      color.set(pick(a)).lerp(scratch.set(pick(b)), t)
    }
    const mix = (pick: (look: typeof a) => number) => pick(a) + (pick(b) - pick(a)) * t
    mixColor("uBody", (look) => look.body)
    mixColor("uEdge", (look) => look.edge)
    mixColor("uBrass", (look) => look.brass)
    mixColor("uSteel", (look) => look.steel)
    mixColor("uEnamel", (look) => look.enamel)
    mixColor("uInkColor", (look) => look.ink)
    mixColor("uPool", (look) => look.pool)
    mixColor("uShade", (look) => look.shade)
    ;(shared.uBodySurface!.value as Vector4).set(
      mix((look) => look.surface[0]),
      mix((look) => look.surface[1]),
      mix((look) => look.surface[2]),
      mix((look) => look.surface[3]),
    )
    ;(shared.uGrain!.value as Vector3).set(
      mix((look) => look.grain[0]),
      mix((look) => look.grain[1]),
      0,
    )
    shared.uShadow!.value = mix((look) => look.shadow)
    shared.uToe!.value = mix((look) => look.toe)
    // The canvas already holds display values here, so these do too.
    const page = shared.uPage!.value as Color
    page.setHex(pages[previous], "").lerp(scratch.setHex(pages[theme], ""), t)
    shared.uDay!.value = (previous === "ceramic" ? 1 - t : 0) + (theme === "ceramic" ? t : 0)
    renderer.toneMappingExposure = mix((look) => look.exposure)
    now.key = mix((look) => look.key)
    now.environment = mix((look) => look.environment)
    now.room = environment(rooms[t < 0.5 ? previous : theme])
    for (const deck of built) if (deck) light(deck)
  }
  function light({ index, key, materials, scene, uniforms }: DeckScene) {
    const power = index === 3 ? plant.pose.press.power : 1
    const dark = power < 0.5
    key.intensity = now.key * power
    scene.environment = dark ? environment("dark") : now.room
    // The two rooms swap while both are dim, so the change reads as lamps going out.
    // White porcelain needs far less light than charcoal to look unlit.
    const gloom = 1.3 - 0.98 * (shared.uDay!.value as number)
    scene.environmentIntensity = dark ? (1 - power) * gloom : now.environment * (2 * power - 1)
    uniforms.uKeyPower!.value = key.intensity
    uniforms.uEnv!.value = scene.environment
    uniforms.uEnvPower!.value = scene.environmentIntensity
    for (const steel of [materials.satin, materials.plain, materials.tread])
      steel.color.copy(shared.uSteel!.value as Color)
    materials.brassy.color.copy(shared.uBrass!.value as Color)
  }

  let sized = { width: 1, height: 1 }
  let slots: readonly Window[] = []
  let shown: Focus = "socket"
  let goal = 0
  let depth = 0
  let lean = 0
  let dirty = true
  let framed = true
  const slim = () => sized.width < 760
  interface Shot {
    readonly target: readonly [number, number, number]
    readonly azimuth: number
    readonly elevation: number
    /** Centimetres to one CSS pixel, and where the target sits on the canvas. */
    readonly scale: number
    readonly x: number
    readonly y: number
  }
  const between = (a: number, b: number, t: number) => a + (b - a) * t
  function blendShot(a: Shot, b: Shot, t: number): Shot {
    return {
      target: [0, 1, 2].map((i) => between(a.target[i]!, b.target[i]!, t)) as [number, number, number],
      azimuth: between(a.azimuth, b.azimuth, t),
      elevation: between(a.elevation, b.elevation, t),
      scale: a.scale * (b.scale / a.scale) ** t,
      x: between(a.x, b.x, t),
      y: between(a.y, b.y, t),
    }
  }
  function frameView({ target, azimuth, elevation, width, height }: View, floor: number): Shot {
    const slot = slots[floor] ?? { left: 0, top: 0, ...sized }
    return {
      target: [target[0], target[1] - storey * floor, target[2]],
      azimuth,
      elevation,
      scale: Math.max(width / slot.width, height / slot.height),
      x: slot.left + slot.width / 2,
      y: slot.top + slot.height / 2,
    }
  }
  function shotOf(floor: number): Shot {
    const shot = frameView((slim() ? narrow : wide)[floor]!, floor)
    if (floor !== 1 || !lean) return shot
    return blendShot(shot, frameView(slim() ? nestView : wideNestView, 1), lean)
  }
  const eye = new Vector3()
  const look = new Vector3()
  function settleCamera(dt: number) {
    const before = depth
    const tilt = shown === "nest" ? 1 : 0
    // Follow the scroll closely, and only smooth the steps of a wheel.
    depth += (goal - depth) * (1 - Math.exp(-dt * 11))
    if (Math.abs(goal - depth) < 2e-4) depth = goal
    lean += (tilt - lean) * (1 - Math.exp(-dt * 7))
    if (Math.abs(tilt - lean) < 2e-3) lean = tilt
    const from = Math.min(2, Math.floor(depth))
    const shot = blendShot(shotOf(from), shotOf(from + 1), depth - from)
    const { width, height } = sized
    const distance = (shot.scale * height) / (2 * Math.tan((fov / 2) * radians))
    const elevation = shot.elevation * radians
    const azimuth = shot.azimuth * radians
    look.set(...shot.target)
    eye
      .set(
        Math.cos(elevation) * Math.sin(azimuth),
        Math.sin(elevation),
        Math.cos(elevation) * Math.cos(azimuth),
      )
      .multiplyScalar(distance)
      .add(look)
    camera.near = Math.max(1, distance - 62)
    camera.far = distance + 95
    camera.aspect = width / height
    camera.setViewOffset(width, height, width / 2 - shot.x, height / 2 - shot.y, width, height)
    return depth !== before || depth !== goal || lean !== tilt
  }
  function aimAt({ index }: { readonly index: number }) {
    camera.position.copy(eye)
    camera.position.y += storey * index
    camera.lookAt(look.x, look.y + storey * index, look.z)
    camera.updateMatrixWorld()
  }

  const core = new Box3(new Vector3(-15.2, -1.4, -15.2), new Vector3(15.2, 11.5, 15.2))
  const tower = new Box3(core.min, new Vector3(15.2, storey, 15.2))
  const frustum = new Frustum()
  const view = new Matrix4()
  let drawn = 0
  let last: Frame = { calls: 0, triangles: 0, cpuMs: 0 }
  /**
   * Draw every deck in view, nearest first. The camera keeps one place against the whole tower, so
   * the decks share a depth buffer, and nothing is shaded where a nearer deck already stands.
   */
  function render() {
    renderer.info.reset()
    if (built[3]) light(built[3])
    renderer.setRenderTarget(null)
    renderer.clear()
    for (const index of floors) {
      const deck = built[index]
      if (!deck) continue
      aimAt(deck)
      frustum.setFromProjectionMatrix(
        view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      )
      if (!frustum.intersectsBox(index ? tower : core)) continue
      const near = frustum.intersectsBox(core)
      for (const mesh of deck.swarm) mesh.visible = near
      deck.uniforms.uMist!.value = 0.92 * MathUtils.smoothstep(index - depth, 0.25, 1)
      renderer.render(deck.scene, camera)
    }
    drawn++
    if (drawn === 1) firstFrame?.()
  }

  let paused = false
  /** Floors whose traffic has moved on from the shadows they last drew. */
  const stale = [false, false, false, false]
  function draw(dt: number, force = false): boolean {
    const started = performance.now()
    const working = plant.active()
    if (working) plant.step(dt)
    moving = settleCamera(dt)
    if (moving || framed) {
      framed = false
      moved(depth)
    }
    if (blend < 1) {
      blend = Math.min(1, blend + dt / 0.55)
      repaint(blend * blend * (3 - 2 * blend))
      dirty = true
    }
    let changed = force || dirty || moving
    for (const floor of floors) {
      const deck = built[floor]
      if (!deck) continue
      const away = Math.abs(floor - depth)
      if (working && plant.stirring(floor)) {
        deck.follow(plant)
        stale[floor] = true
      }
      // A floor in the mist keeps its old shadows until the camera comes back to it. On a phone
      // they also trail a moving camera by one frame, which is a third of the work of drawing it.
      if (!stale[floor] || away >= 0.9 || (handheld && moving && drawn % 2)) continue
      stale[floor] = false
      deck.key.shadow.needsUpdate = true
      // Another floor's traffic is not worth a frame that would look the same.
      if (away < 0.75) changed = true
    }
    if (changed) {
      dirty = false
      render()
      const { calls, triangles } = renderer.info.render
      last = { calls, triangles, cpuMs: performance.now() - started }
    }
    return moving || blend < 1 || dirty || plant.active()
  }

  const timer = new Timer()
  timer.connect(document)
  let handle = 0
  const governor = createGovernor(ladder(devicePixelRatio, handheld, coarse ? 1 : 4), handheld)
  /** The camera moved in the last frame. */
  let moving = false
  /** Draw at the sharpness this device has earned. A change is cheap, but it clears the canvas. */
  function sharpen(always = false) {
    const { ratio, rays } = governor.quality()
    shared.uRays!.value = rays
    if (!always && renderer.getPixelRatio() === ratio) return
    renderer.setDrawingBufferSize(sized.width, sized.height, ratio)
    dirty = true
  }
  function loop(time: number) {
    handle = 0
    timer.update(time)
    const passed = timer.getDelta()
    const dt = Math.min(0.05, Math.max(0.001, passed))
    const travelling = handheld && (moving || performance.now() - scrolledAt < 300)
    governor.travel(travelling)
    // The first frame after a rest has nothing before it to be measured from.
    if (!milled && passed > 0.002) governor.frame(passed)
    milled = false
    sharpen()
    // Stay awake after a scroll until the picture is sharp again.
    if ((draw(dt) || travelling) && !paused) handle = requestAnimationFrame(loop)
  }
  function wake(immediate = false) {
    if (paused || disposed) return
    if (immediate && !drawn && slots.length) {
      // The mount has measured the windows and dropped the first marbles.
      cancelAnimationFrame(handle)
      timer.reset()
      loop(performance.now())
    } else if (!handle) {
      timer.reset()
      handle = requestAnimationFrame(loop)
    }
  }

  // Boxes are generous, because a finger is much larger than a 12 mm ball.
  const box = (x: number, z: number, hx: number, hz: number, low: number, high: number) =>
    [x - hx, low, z - hz, x + hx, high, z + hz] as const
  const targets: ReadonlyArray<
    ReadonlyArray<readonly [Part, readonly [number, number, number, number, number, number]]>
  > = [
    [
      ["diverter", box(-7.6, -8, 2.6, 2.6, 3.6, 5.6)],
      ["gateA", box(4.7, -9.9, 2.7, 1.8, 2.6, 5)],
      ["gateB", box(4.7, -6.1, 2.7, 1.8, 2.6, 5)],
      ["inlet", box(-12.5, -10.4, 2.1, 2.4, 3.4, 8)],
      ["inlet", box(-12.3, 6.6, 1.9, 1.7, 2, 5)],
    ],
    [
      ["socket", box(bay.x, bay.z, module.half + 0.4, module.half + 0.4, 1, moduleSeat + 5.4)],
      ["nest", box(nest.x, nest.z, 4.4, 4.4, 2, nest.rim)],
    ],
    [["dial", box(brass.x, brass.z, brass.hx, brass.hz, 2, 3.8)]],
    [["switch", box(knife.x, knife.base.z - 0.4, 3.1, 5.4, 2.4, 8)]],
  ]
  const a = new Vector3()
  const d = new Vector3()
  function pick(x: number, y: number): Part | undefined {
    const floor = Math.round(depth)
    const deck = built[floor]
    if (!deck || Math.abs(depth - floor) > 0.3) return undefined
    aimAt(deck)
    const [u, v] = [(x / sized.width) * 2 - 1, 1 - (y / sized.height) * 2]
    const o = a.set(u, v, -1).unproject(camera).toArray()
    const ray = d.set(u, v, 1).unproject(camera).sub(a).toArray()
    let best: Part | undefined
    let nearest = Infinity
    for (const [part, bounds] of targets[floor]!) {
      let near = 0
      let far = 1
      for (let i = 0; i < 3; i++) {
        const p = (bounds[i]! - o[i]!) / ray[i]!
        const q = (bounds[i + 3]! - o[i]!) / ray[i]!
        near = Math.max(near, Math.min(p, q))
        far = Math.min(far, Math.max(p, q))
      }
      if (near < far && near < nearest) {
        nearest = near
        best = part
      }
    }
    return best
  }

  function dispose() {
    if (disposed) return
    disposed = true
    removeEventListener("scroll", scrolled)
    mill.stop()
    cancelAnimationFrame(handle)
    timer.dispose()
    for (const item of owned) item.dispose()
    for (const room of lit.values()) room.dispose()
    prefilter.dispose()
    sky.dispose()
    renderer.dispose()
  }

  plant.step(0)
  repaint(1)
  settleCamera(0)
  // Until createStage returns, the mount cannot yet dispose the stage itself.
  signal?.addEventListener("abort", dispose, { once: true })
  try {
    await make(0)
  } catch (error) {
    dispose()
    throw error
  } finally {
    signal?.removeEventListener("abort", dispose)
  }
  /** Finish the others one at a time, so the top deck keeps its frames. The nearest comes first. */
  async function descendants() {
    const left = new Set<Floor>([1, 2, 3])
    while (left.size && !disposed) {
      const [next] = [...left].sort((p, q) => Math.abs(p - goal) - Math.abs(q - goal)) as [Floor]
      left.delete(next)
      await make(next)
    }
    mill.stop()
  }
  const ready = descendants()

  return {
    setTheme(name) {
      if (name === theme) return
      previous = theme
      theme = name
      blend = 1
      repaint(1)
      dirty = true
      wake(true)
    },
    descend(to, immediate) {
      goal = Math.min(3, Math.max(0, to))
      if (immediate) {
        depth = goal
        dirty = framed = true
      }
      if (depth !== goal || dirty) wake()
    },
    focus(part) {
      shown = part
      if (slim()) wake()
    },
    resize(windows) {
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height) return
      slots = windows
      if (width !== sized.width || height !== sized.height) {
        sized = { width, height }
        sharpen(true)
      }
      dirty = framed = true
      wake()
    },
    pick,
    project(floor, point) {
      aimAt({ index: floor })
      a.set(...point).project(camera)
      return [((a.x + 1) / 2) * sized.width, ((1 - a.y) / 2) * sized.height]
    },
    wake,
    pause(next) {
      if (paused === next) return
      paused = next
      if (!paused) return wake()
      cancelAnimationFrame(handle)
      handle = 0
    },
    ready,
    frame: () => last,
    frames: () => drawn,
    running: () => handle !== 0,
    measure(count) {
      const gl = renderer.getContext()
      const pixel = new Uint8Array(4)
      let total = 0
      let worst = 0
      for (let i = 0; i < count; i++) {
        const started = performance.now()
        draw(1 / 60, true)
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        const spent = performance.now() - started
        total += spent
        worst = Math.max(worst, spent)
      }
      return { mean: total / count, worst }
    },
    dispose,
  }
}
