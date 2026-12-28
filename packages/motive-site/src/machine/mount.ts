import { assetFile } from "../client/assetFile.js"
import { createCallouts, pulse, type Spot } from "./callouts.js"
import { createController, type PolicyName } from "./controller.js"
import { drip, dripEvery, headroom } from "./drip.js"
import { chamberSizes, laneZ, stamp } from "./layout.js"
import type { startMill } from "./millWorker.js"
import { createPlan, type Plan } from "./plan.js"
import { createPlant, dryPress, type Floor } from "./plant.js"
import { openPress, type PressSession } from "./pressSession.js"
import { createReadout, headline } from "./readout.js"
import type { Part, Stage, Window } from "./scene/stage.js"

type ThemeName = "obsidian" | "ceramic"
export interface MachineHandle {
  readonly controller: ReturnType<typeof createController>
  readonly plant: ReturnType<typeof createPlant>
  readonly press: PressSession | undefined
  readonly stage: () => Stage | undefined
  readonly depth: () => number
}
const floors = [0, 1, 2, 3] as const
/** The plan's view box is this many centimetres across. */
const planSide = 31.2
const laneRoles: Readonly<Record<PolicyName, readonly [string, string, string, string] | null>> = {
  Fifo: null,
  StrictPriority: ["P1", "P2", "P3", "P4"],
  Bounded: ["P1", "P2", "P3", "P4"],
  WeightedFair: ["1×", "2×", "3×", "4×"],
}
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const smooth = (t: number) => {
  const p = Math.min(1, Math.max(0, t))
  return p * p * (3 - 2 * p)
}

/** Bind the machine to its element. Scrolling moves the camera and never sends an event. */
export async function mountMachine(
  host: HTMLElement,
  signal: AbortSignal,
  scene: typeof import("./scene/stage.js") | undefined,
  cutting: ReturnType<typeof startMill> | undefined,
): Promise<MachineHandle | undefined> {
  const all = <E extends HTMLElement>(selector: string) => [...host.querySelectorAll<E>(selector)]
  const find = <E extends HTMLElement>(selector: string) => host.querySelector<E>(selector)!
  const read = (name: string) => find(`[data-read="${name}"]`)
  const button = (name: string) => find<HTMLButtonElement>(`[data-do="${name}"]`)
  const label = (name: string, value: string) => text(find(`[data-label="${name}"]`), value)
  const hand = matchMedia("(pointer: coarse)").matches ? "Tap" : "Click"
  if (hand === "Tap") {
    label("drop", "Tap to drop")
    label("recurse", "Tap well to recurse")
  }
  let narrow = innerWidth <= 760
  /** Characters the live line holds after its number, updated whenever the hero strip resizes. */
  let room = 34
  const root = document.documentElement
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  const theme = (): ThemeName => (root.dataset.motiveTheme === "dark" ? "obsidian" : "ceramic")

  const controller = createController()
  let press: PressSession | undefined
  // Keep the trip occupied until the journal arrives. A dry stroke here could spend a real ball.
  const dry = dryPress()
  const waiting = { ...dry.view(), phase: "wait" } as const
  let failed = false
  const link = {
    view: () => press?.view() ?? (failed ? dry.view() : waiting),
    trip: () => (press ?? dry).trip(),
    contact: () => (press ?? dry).contact(),
  }
  const plant = createPlant(controller, link)
  let stage: Stage | undefined
  let plans: readonly Plan[] | undefined

  function text(node: HTMLElement, value: string) {
    if (node.textContent === value) return
    // Editing the text in place spares the page a full restyle, which a new node would cause.
    const only = node.childNodes.length === 1 ? node.firstChild : null
    if (only instanceof Text) only.data = value
    else node.textContent = value
  }
  function lit(name: string, on: string | undefined) {
    let first: HTMLElement | undefined
    for (const passage of all(`[data-excerpt="${name}"] .ms-passage`)) {
      const active = on !== undefined && passage.dataset.on === on
      if (active && !passage.hasAttribute("data-lit")) first ??= passage
      if (passage.hasAttribute("data-lit") !== active) passage.toggleAttribute("data-lit", active)
    }
    // On a short pane, bring the active lines into its own view. The page never moves.
    const pane = first?.closest("pre")
    if (!first || !pane || pane.scrollHeight <= pane.clientHeight) return
    const { offsetHeight: height, offsetTop: top } = first
    // Start on a whole line.
    const line = Number.parseFloat(getComputedStyle(pane).lineHeight)
    if (name === "survive") {
      // The press lights these several times a stroke, so go no further than the lines need.
      const pad = (first.parentElement!.firstElementChild as HTMLElement).offsetTop
      const low = pad + Math.ceil((top + height - pane.clientHeight - pad) / line) * line
      const goal = pane.scrollTop < low ? low : Math.min(pane.scrollTop, top)
      if (goal !== pane.scrollTop)
        pane.scrollTo({ top: goal, behavior: reduced.matches ? "auto" : "smooth" })
    } else {
      const above = Math.max(0, (pane.clientHeight - height) / 2)
      pane.scrollTop = top - Math.floor(above / line) * line
    }
  }
  /** An attribute write restyles the page even when nothing changed, so skip those. */
  function choose(node: HTMLElement, on: boolean) {
    if (node.getAttribute("aria-pressed") !== String(on)) node.setAttribute("aria-pressed", String(on))
  }
  /** A button that waits keeps its focus, so it is never `disabled`. */
  function busy(name: string, on: boolean) {
    const node = button(name)
    if (node.getAttribute("aria-disabled") !== String(on)) node.setAttribute("aria-disabled", String(on))
  }
  const say = (message: string) => text(find('[data-part="announce"]'), message)

  // Text follows the committed snapshot, once for each commit.
  let told = -1
  let drawer: { readonly render: () => void } | undefined
  let drawerPaused = false
  let pausedAtSeq = 0
  const pauseBtn = find<HTMLButtonElement>('[data-drawer-action="pause"]')
  const drawerStatus = find('[data-part="status"]')
  function setDrawerPaused(paused: boolean) {
    drawerPaused = paused
    host.dataset.drawerPaused = paused ? "true" : "false"
    choose(pauseBtn, paused)
    text(pauseBtn, paused ? "Resume" : "Pause")
    if (paused) {
      pausedAtSeq = controller.state().seq
      text(drawerStatus, "Paused")
    } else {
      text(drawerStatus, "Live")
      readAlong()
    }
  }
  /**
   * Whether the drawer has begun to open on the screen. Filling it takes a layout of the whole chart,
   * and until then that would hold up the answer to the tap.
   */
  let reading = false
  function readAlong() {
    if (reading && !drawerPaused) drawer?.render()
  }
  const beacon = find(".ms-live .ms-beacon")
  function show() {
    const state = controller.state()
    const latest = controller.commits().at(-1)
    if (latest) {
      text(read("latest"), `#${latest.seq} ${headline(latest, room)}`)
      if (!reduced.matches && near(0)) pulse(beacon)
    }
    const { socket } = state
    text(read("socket"), socket.state === "Open" ? "Open" : `${socket.state} · ${socket.tag}`)
    label("snap", socket.state === "Seated" ? hand + " to eject" : hand + " socket to snap")
    lit("compose", socket.state)
    for (const node of all<HTMLButtonElement>("[data-policy]"))
      choose(node, node.dataset.policy === state.policy)
    label("turn", "Turn dial · " + find(`[data-policy="${state.policy}"]`).textContent)
    lit("schedule", state.policy)
    const holderLane = state.queue.find((item) => item.ball === state.holder)?.lane
    const heads = [1, 2, 3, 4].map((n) => {
      const name = `L${n}`
      const count = state.queue.filter((item) => item.lane === name).length
      const firstIndex = state.queue.findIndex((item) => item.lane === name)
      return { n, name, count, firstOrder: firstIndex < 0 ? Infinity : firstIndex }
    })
    const fifoOrder = [...heads]
      .filter((item) => item.count > 0)
      .sort((a, b) => a.firstOrder - b.firstOrder)
      .map((item) => item.n)
    const roles = laneRoles[state.policy]
    for (const { n, name } of heads) {
      const granted = holderLane === name
      const rank = fifoOrder.indexOf(n)
      const role = roles ? roles[n - 1]! : rank >= 0 ? `#${rank + 1}` : "–"
      const tag = find(`[data-lane-tag="${n}"]`)
      if (tag.hasAttribute("data-grant") !== granted) tag.toggleAttribute("data-grant", granted)
      text(find(`[data-lane-tag-role="${n}"]`), role)
    }
    if (reading && drawerPaused) {
      const missed = Math.max(0, state.seq - pausedAtSeq)
      text(drawerStatus, missed > 0 ? `Paused · +${missed}` : "Paused")
    } else readAlong()
  }
  let nested = ""
  function showNest() {
    const { descent } = controller
    const refused = descent.refusal()
    const state = descent.state()
    const next = `${descent.depth()} ${state} ${refused !== undefined} ${descent.running()}`
    if (next === nested) return
    nested = next
    const depth = descent.depth()
    text(read("depth"), `${depth} of 3`)
    const size = `${chamberSizes[depth]! * 10} mm`
    text(
      read("chamber"),
      refused && state === "Rising" ? `${size} · ${refused._tag}` : `${size} · ${state}`,
    )
    busy("recurse", descent.running())
    lit("nest", refused && state === "Rising" ? "Refused" : state === "Level" ? undefined : state)
    if (refused && state === "Rising") say(refused._tag)
  }
  /** The head has struck and not yet cleared the paper. */
  const settling = () => {
    const { frame, stamped } = link.view()
    return stamped > 0 && frame === stamped && plant.pose.press.arm < stamp.parked * 0.9
  }
  let settled = false
  let lamps = link.view().power
  /** The impression a cut left in flight, until its successor has finished it. */
  let rescued: number | undefined
  function showPress() {
    const status = press?.status() ?? (failed ? "failed" : "starting")
    const report = press?.report()
    const { power } = link.view()
    settled = settling()
    for (const [name, value] of [
      ["press", status],
      ["power", power ? "on" : "off"],
    ] as const)
      if (host.dataset[name] !== value) host.dataset[name] = value
    darken()
    label("power", power ? "Pull switch to cut power" : "Close switch to restore")
    busy("power", !press || status === "failed")
    text(
      read("worker"),
      status === "cut" ? "terminated" : status === "running" ? `gen ${press!.generation()}` : status,
    )
    label("stamp", report?.impression ? `Stamp #${report.impression}` : "Stamp")
    text(read("delivery"), report?.delivery ? `delivery ${report.delivery}` : "–")
    text(read("effects"), report ? String(report.effects) : "–")
    text(
      read("journal"),
      report
        ? `seq ${report.seq} · ${report.state}${report.state === "Stamping" ? ` #${report.impression}` : ""}`
        : "–",
    )
    lit("survive", report && (report.state === "Ready" && settled ? "Settled" : report.state))
    if (status === "cut") rescued = report?.impression
    if (lamps !== power) {
      lamps = power
      say(power ? "Power on." : `Power off. The worker has stopped with Stamp #${rescued} in flight.`)
    } else if (power && rescued !== undefined && link.view().stamped >= rescued) {
      say(`Stamp #${rescued} finished once, on delivery ${report?.delivery}.`)
      rescued = undefined
    }
  }
  function tell() {
    const latest = controller.commits().at(-1)
    if (latest && latest.id !== told) {
      told = latest.id
      show()
    }
    showNest()
    if (settled !== settling()) showPress()
  }

  // Every renderer steps the plant through here, so the text follows each commit.
  const driven: typeof plant = {
    ...plant,
    step(seconds) {
      plant.step(seconds)
      tell()
    },
  }
  let fallback = 0
  /** Ask whichever renderer is live for frames until the machine rests. */
  function wake() {
    if (stage) return stage.wake()
    if (!plans || fallback || signal.aborted) return
    if (reduced.matches) {
      // No travel is shown. Run to rest, then draw the result.
      for (let i = 0; i < 2400 && (i === 0 || plant.active()); i++) driven.step(1 / 30)
      for (const plan of plans) plan.render()
      return
    }
    if (!visible) return
    let before = performance.now()
    const frame = (now: number) => {
      driven.step(Math.min(0.05, (now - before) / 1000))
      before = now
      for (const plan of plans ?? []) plan.render()
      fallback = plant.active() && visible && !signal.aborted ? requestAnimationFrame(frame) : 0
    }
    fallback = requestAnimationFrame(frame)
  }

  function reveal(name: "compose" | "nest", cue = false) {
    host.dataset.shown = name
    for (const tab of all<HTMLButtonElement>("[data-show]")) choose(tab, tab.dataset.show === name)
    for (const node of all('[data-floor="1"] [data-excerpt]')) node.hidden = node.dataset.excerpt !== name
    stage?.focus(name === "nest" ? "nest" : "socket")
    if (cue && !reduced.matches)
      pulse(find(`[data-cue="${name === "nest" ? "well" : "socket"}"] .ms-beacon`))
  }
  const actions: Readonly<Record<string, () => void>> = {
    drop: () => plant.drop(1),
    drop5: () => plant.drop(5),
    flip() {
      plant.send({ _tag: "Flip" })
      say("Route " + controller.state().route)
    },
    snap() {
      reveal("compose")
      if (controller.state().socket.state === "Seated") plant.send({ _tag: "Eject" })
      else {
        plant.send({ _tag: "Snap", tag: "Relay" })
        const waiting = plant.balls.filter((ball) => ball.floor === 1 && ball.mode === "roll").length
        if (waiting < 2) plant.supply(1, 3)
      }
      say("Socket " + controller.state().socket.state)
    },
    recurse() {
      reveal("nest")
      plant.recurse()
    },
    supply: () => plant.supply(2, 5),
    turn() {
      plant.send({ _tag: "Turn" })
      if (plant.balls.filter((ball) => ball.floor === 2).length < 14) plant.supply(2, 4)
      say(controller.state().policy)
    },
    power() {
      if (link.view().power) press?.kill()
      else press?.restore()
    },
    source() {
      const open = host.dataset.drawer !== "open"
      reading = false
      if (open) setDrawerPaused(false)
      host.dataset.drawer = open ? "open" : "closed"
      showCallouts()
      button("source").setAttribute("aria-expanded", String(open))
      label("source", open ? "Hide live code" : "Watch live TypeScript")
      if (!open) return
      requestAnimationFrame(() =>
        setTimeout(() => {
          reading = host.dataset.drawer === "open"
          readAlong()
        }),
      )
    },
  }
  function turn(policy: PolicyName) {
    for (let i = 0; i < 4 && controller.state().policy !== policy; i++) plant.send({ _tag: "Turn" })
    if (plant.balls.filter((ball) => ball.floor === 2).length < 14) plant.supply(2, 4)
    say(controller.state().policy)
  }
  const policies: Readonly<Record<string, PolicyName>> = {
    Fifo: "Fifo",
    StrictPriority: "StrictPriority",
    Bounded: "Bounded",
    WeightedFair: "WeightedFair",
  }
  function perform(work: () => void, node: Element | null = null) {
    callouts.calm(node)
    work()
    tell()
    showPress()
    wake()
  }
  host.addEventListener(
    "click",
    (event) => {
      const node = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null
      const { do: name, policy, show: source, drawerAction } = node?.dataset ?? {}
      const chosen = policy && policies[policy]
      if (drawerAction === "pause") setDrawerPaused(!drawerPaused)
      else if (drawerAction === "close") actions.source!()
      else if (name && actions[name]) perform(actions[name], node)
      else if (chosen) perform(() => turn(chosen), node)
      else if (source === "compose" || source === "nest") reveal(source, true)
    },
    { signal },
  )
  for (const tab of all<HTMLButtonElement>("[data-show]")) {
    const target = tab.dataset.show === "nest" ? "recurse" : "snap"
    tab.addEventListener("pointerenter", () => callouts.hover(target), { signal })
    tab.addEventListener("pointerleave", () => callouts.hover(undefined), { signal })
  }
  /** A part of the machine and the instruction beside it do one and the same thing. */
  const touch: Readonly<Partial<Record<Part, string>>> = {
    inlet: "drop",
    diverter: "flip",
    dial: "turn",
    socket: "snap",
    nest: "recurse",
    switch: "power",
  }
  function strike(part: Part) {
    const name = touch[part]
    if (name) perform(actions[name]!, button(name))
    else perform(() => void plant.load(part === "gateA" ? "A" : "B"))
  }

  // Scroll position becomes a camera position. Nothing here listens to the wheel.
  const pinned = find(".ms-stage")
  const sections = all(".ms-floor")
  const pins = all(".ms-pin")
  const rooms = all("[data-window]")
  /**
   * Where everything stands on the page, in CSS pixels. Reading it can force a layout, so that
   * happens once for each change of size, and a scroll only does sums.
   */
  let page = { top: 0, height: 0, stick: 0, stage: 0 }
  let spans: ReadonlyArray<{
    readonly top: number
    readonly hold: number
  }> = []
  let windows: readonly Window[] = []
  let depth = 0
  /** Where the camera is. It trails the page by a few frames. */
  let seen = 0
  function measure() {
    const latestWidth = read("latest").clientWidth
    if (latestWidth > 0) {
      const nextRoom = Math.max(18, Math.floor((latestWidth - 26) / 6.9) - 6)
      if (nextRoom !== room) {
        room = nextRoom
        const latest = controller.commits().at(-1)
        if (latest) text(read("latest"), `#${latest.seq} ${headline(latest, room)}`)
      }
    }
    narrow = innerWidth <= 760
    const height = pinned.offsetHeight
    const frame = host.getBoundingClientRect()
    page = {
      top: frame.top + scrollY,
      height: frame.height,
      stick: Number.parseFloat(getComputedStyle(pinned).top) || 0,
      stage: height,
    }
    measureLaneTags()
    spans = sections.map((floor) => ({
      top: floor.offsetTop,
      hold: Math.max(0, floor.offsetHeight - height),
    }))
    windows = rooms.map((node): Window => {
      const frame = node.closest(".ms-pin")!.getBoundingClientRect()
      const { left, top, width, height } = node.getBoundingClientRect()
      return { left: left - frame.left, top: top - frame.top, width, height }
    })
    // Without the canvas, the layers start with the first floor and scroll with the page.
    callouts.resize(
      plans ? windows.map((room, i) => ({ ...room, top: room.top + spans[i]!.top })) : windows,
    )
    showCallouts()
    stage?.resize(windows)
    scrolled(true)
  }
  const laneTags = [1, 2, 3, 4].map((n) => find(`[data-lane-tag="${n}"]`))
  /** Nothing, while the page is too narrow to show them. */
  let laneTagSizes: ReadonlyArray<readonly [number, number]> = []
  function measureLaneTags() {
    laneTagSizes = laneTags[0]!.offsetWidth
      ? laneTags.map((tag) => [tag.offsetWidth, tag.offsetHeight])
      : []
  }
  function showCallouts() {
    callouts.show(plans ? () => true : near, narrow && host.dataset.drawer === "open")
  }
  /** Set the instructions beside their parts. The stage asks for this only when its camera moves. */
  function point() {
    showCallouts()
    const placeLanes = (project: (point: readonly [number, number, number]) => Spot) => {
      const room2 = windows[2]
      if (!room2 || !laneTagSizes.length) return
      for (const [i, z] of laneZ.entries()) {
        const [x, y] = project([0.55, 2.75, z])
        const tag = laneTags[i]!
        const [w, h] = laneTagSizes[i]!
        const left = Math.max(8, Math.min(room2.width - w - 8, x - 14 - w))
        const top = Math.max(8, Math.min(room2.height - h - 8, y - h / 2))
        const transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
        if (tag.style.transform !== transform) tag.style.transform = transform
      }
    }
    if (plans) {
      // Each plan is a square centred in its window, so a part keeps its percentage of the side.
      const mapPlan = (floor: number, [x, , z]: readonly [number, number, number]): Spot => {
        const { width, height } = windows[floor]!
        const side = Math.min(width, height, 744) - 24
        return [width / 2 + (x / planSide) * side, height / 2 + (z / planSide) * side]
      }
      callouts.place(mapPlan, "plan")
      placeLanes((part) => mapPlan(2, part))
    } else if (stage) {
      const { project } = stage
      const mapStage = (floor: Floor, part: readonly [number, number, number]): Spot => {
        const [x, y] = project(floor, part)
        return [x - windows[floor]!.left, y - windows[floor]!.top]
      }
      callouts.place(mapStage, narrow ? "narrow" : "wide")
      if (near(2)) placeLanes((part) => mapStage(2, part))
    }
  }
  const near = (floor: number) => Math.abs(seen - floor) < 0.16
  const callouts = createCallouts(host, point, signal)
  let scrim = ""
  function scrolled(immediate = false) {
    // Read this before anything is written. It is the only thing here the browser may lay out for.
    const past = scrollY + page.stick - page.top
    // Without the sticky camera, the page stays at the first floor.
    const y = plans ? 0 : clamp(past, 0, page.height - page.stage)
    let next = 0
    for (const [i, { top, hold }] of spans.entries()) {
      const until = spans[i + 1]?.top
      if (y < top) break
      next = until === undefined ? i : i + smooth((y - top - hold) / Math.max(1, until - top - hold))
    }
    depth = next
    if (depth > 2) startPress()
    // Only the stage reads this, on a wide page. Any higher, it would restyle every line of code.
    const shade = Math.min(1, depth * 1.6).toFixed(3)
    if (!narrow && shade !== scrim) pinned.style.setProperty("--scrim", (scrim = shade))
    stage?.descend(depth, immediate)
    // The stage sets the instructions in place as it draws, once for each frame.
    if (plans && immediate) point()
    darken()
  }
  let dark = false
  /** The page goes dark with the last floor, and only while that floor is in view. */
  function darken() {
    const next = host.dataset.power === "off" && !signal.aborted && lampsShow()
    if (next === dark) return
    dark = next
    // The header stands outside the machine, but its lamps go out too.
    for (const node of [host, document.querySelector(".ms-header")])
      node?.toggleAttribute("data-dark", dark)
  }
  function lampsShow() {
    if (plans) {
      const { bottom, top } = find('[data-floor="3"]').getBoundingClientRect()
      return top < innerHeight / 2 && bottom >= innerHeight / 3
    }
    return depth > 2.55 && page.top + page.height - scrollY >= innerHeight / 3
  }
  addEventListener("scroll", () => scrolled(), { passive: true, signal })
  // Tabbing to an instruction on another floor brings that floor to the camera.
  host.addEventListener(
    "focusin",
    ({ target }) => {
      if (plans || !(target instanceof Element) || !target.matches(".ms-cue :focus-visible")) return
      const index = Number(target.closest<HTMLElement>("[data-cues]")!.dataset.cues)
      if (Math.abs(index - depth) < 0.16) return
      scrollBy({
        top: sections[index]!.getBoundingClientRect().top - pinned.getBoundingClientRect().top + 1,
      })
    },
    { signal },
  )

  addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || host.dataset.drawer !== "open") return
      const inside = find(".ms-drawer").contains(document.activeElement)
      actions.source!()
      if (inside) button("source").focus()
    },
    { signal },
  )
  const themes = new MutationObserver(() => {
    stage?.setTheme(theme())
    for (const plan of plans ?? []) plan.paint(theme())
  })
  themes.observe(root, { attributes: true, attributeFilter: ["data-motive-theme"] })
  const sizes = new ResizeObserver(() => measure())
  // The hero strip and window slide aside for the drawer, and the camera follows. The floors can
  // also change height without a scroll, as they do when a visitor turns reduced motion on.
  for (const node of [host, pinned, find(".ms-strip"), ...pins, ...rooms]) sizes.observe(node)
  let visible = false
  const sight = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting === true
    stage?.pause(!visible)
    if (visible) wake()
  })
  sight.observe(host)
  // A marble every few seconds, by the clock alone, while somebody can see it fall.
  const clock = setInterval(() => {
    if (!visible || document.hidden || reduced.matches || !(stage ?? plans)) return
    drip(plant, depth > 2.6 && link.view().power, near(2))
    wake()
  }, dripEvery)
  // While watching Floor 2, keep all 4 lanes gently cycling so the active discipline stays visible.
  const scheduleClock = setInterval(() => {
    if (!visible || document.hidden || reduced.matches || !(stage ?? plans) || !near(2)) return
    if (plant.balls.length >= headroom.all) return
    const on2 = plant.balls.filter((ball) => ball.floor === 2)
    if (on2.length < headroom.lanes && on2.filter((ball) => ball.mark === "free").length < 2) {
      plant.supply(2, 1)
      wake()
    }
  }, 2000)
  signal.addEventListener(
    "abort",
    () => {
      for (const observer of [themes, sizes, sight]) observer.disconnect()
      clearInterval(clock)
      clearInterval(scheduleClock)
      cancelAnimationFrame(fallback)
      darken()
      void press?.dispose()
      stage?.dispose()
      for (const plan of plans ?? []) plan.remove()
      // A later session draws on this same element.
      pinned.querySelector("canvas")?.remove()
      delete host.dataset.renderer
      delete host.dataset.decks
    },
    { once: true },
  )

  function drawn(renderer: "svg" | "webgl") {
    host.dataset.renderer = renderer
    startPress()
    if (!controller.commits().length) text(read("latest"), "Machine ready")
  }
  function flat() {
    cutting?.mill.stop()
    drawn("svg")
    pinned.querySelector("canvas")?.remove()
    plans = floors.map((floor: Floor) =>
      createPlan(find(`[data-window="${floor}"]`), plant, floor, theme()),
    )
    darken()
  }
  show()
  showNest()
  function refreshPress() {
    if (signal.aborted) return
    showPress()
    wake()
  }
  showPress()
  // A restored scroll position may need the press before the first deck is drawn.
  let opening = false
  function startPress() {
    if (opening || signal.aborted) return
    opening = true
    void openPress(refreshPress, signal).then(
      (session) => {
        if (signal.aborted) return void session.dispose()
        press = session
        refreshPress()
      },
      (error: unknown) => {
        if (signal.aborted) return
        console.error(error)
        failed = true
        refreshPress()
      },
    )
  }
  void fetch(assetFile("machine/marble-machine.ts.txt"), { signal })
    .then((response) => {
      if (!response.ok) throw new Error("Missing machine/marble-machine.ts.txt")
      return response.text()
    })
    .then(
      (source) => {
        drawer = createReadout(find(".ms-drawer"), controller, source)
        if (reading) drawer.render()
      },
      (error: unknown) => {
        if (!signal.aborted) console.error(error)
      },
    )

  const canvas = document.createElement("canvas")
  if (!scene || reduced.matches || !canvas.getContext("webgl2", scene.contextOptions)) flat()
  else {
    pinned.append(canvas)
    try {
      const made = await scene.createStage(
        canvas,
        driven,
        theme(),
        (at) => {
          seen = at
          point()
        },
        () => {
          if (!signal.aborted) drawn("webgl")
        },
        cutting,
        signal,
      )
      if (signal.aborted) made.dispose()
      else {
        stage = made
        stage.setTheme(theme())
        stage.pause(!visible)
        canvas.addEventListener(
          "webglcontextlost",
          () => {
            stage?.dispose()
            stage = undefined
            flat()
            wake()
          },
          { signal },
        )
        const at = (event: PointerEvent) => {
          const frame = canvas.getBoundingClientRect()
          return stage?.pick(event.clientX - frame.left, event.clientY - frame.top)
        }
        canvas.addEventListener(
          "pointermove",
          (event) => {
            // A finger on its way through the page points at nothing.
            if (event.pointerType === "touch") return
            const part = at(event)
            canvas.classList.toggle("over", part !== undefined)
            callouts.hover(part && touch[part])
          },
          { signal },
        )
        canvas.addEventListener("pointerleave", () => callouts.hover(undefined), { signal })
        canvas.addEventListener(
          "click",
          (event) => {
            const part = at(event as PointerEvent)
            if (part) strike(part)
          },
          { signal },
        )
        void stage.ready.then(() => {
          if (!signal.aborted && stage === made) host.dataset.decks = "4"
        })
      }
    } catch (error) {
      if (signal.aborted) return
      console.error(error)
      stage = undefined
      flat()
    }
  }
  if (signal.aborted) return
  measure()
  plant.drop(3)
  if (stage) stage.wake(true)
  else wake()
  return {
    controller,
    plant,
    get press() {
      return press
    },
    stage: () => stage,
    depth: () => depth,
  }
}
