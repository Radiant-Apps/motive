import { tokenizeTypeScript } from "../components/CodeFrame.js"
import type { Commit, Controller, MachineState } from "./controller.js"

const short = (path: string) => path.split(".").slice(-2).join(".")

function line(text: string, name = "l") {
  const node = document.createElement("span")
  node.className = name
  for (const token of tokenizeTypeScript(text)[0] ?? []) {
    if (token.kind === "plain") node.append(token.text)
    else {
      const span = document.createElement("span")
      span.dataset.token = token.kind
      span.textContent = token.text
      node.append(span)
    }
  }
  return node
}

/** Colour a passage of any length, keeping its line breaks. */
function passage(text: string) {
  return text
    .split("\n")
    .flatMap((row, i): Array<string | Node> => [i ? "\n" : "", ...line(row).childNodes])
}

/** Where each state's class sits in the chart source, keyed by its configuration path. */
function indexSource(lines: readonly string[]) {
  const ranges = new Map<string, readonly [number, number]>()
  let component = ""
  for (const [i, text] of lines.entries()) {
    const made = /^(?:export )?const (\w+) = Component\.make/u.exec(text)
    if (made) component = made[1]!
    if (text.startsWith("})")) component = ""
    const declared = /^(\s*)(?:export )?class (\w+) extends (State|(\w+)\.as)/u.exec(text)
    if (!declared) continue
    let end = i
    if (!/\{\}\s*$/u.test(text)) while (lines[end] !== declared[1] + "}" && end < lines.length - 1) end++
    ranges.set((component ? component + "." : "") + declared[2]!, [i, end])
  }
  return ranges
}
function locate(ranges: ReturnType<typeof indexSource>, path: string) {
  const parts = path.split(".")
  const name = parts.at(-1)!
  const owner = parts.find((part) => /^Gate[AB]$|^Lift$/u.test(part))
  if (!owner || owner === name) return ranges.get(name)
  return ranges.get((owner === "Lift" ? "StepLift." : "Gate.") + name)
}

/** What `tsc` said about a second tile tagged GateA when this page was built. */
export interface Diagnostic {
  readonly source: string
  readonly code: string
  readonly start: number
  readonly length: number
  readonly message: string
}
export function showDiagnostic(
  box: Element,
  { code, length, message, source, start }: Diagnostic,
  law: string,
) {
  const underline = document.createElement("u")
  underline.append(...passage(source.slice(start, start + length)))
  box.querySelector("strong")!.textContent = `${code} · ${law}`
  box
    .querySelector("pre")!
    .replaceChildren(
      ...passage(source.slice(0, start)),
      underline,
      ...passage(source.slice(start + length)),
    )
  box.querySelector("p")!.textContent = message
}

/** The whole chart beside the machine, with every active state lit. */
export function createReadout(root: Element, controller: Controller, source: string) {
  const find = (name: string) => root.querySelector<HTMLElement>(`[data-part="${name}"]`)!
  const raw = source.trimEnd().split("\n")
  const ranges = indexSource(raw)
  const rows = raw.map((text) => line(text))
  const region = find("source")
  region.querySelector("code")!.replaceChildren(...rows)

  let handsOff = 0
  for (const name of ["wheel", "pointerdown", "touchstart", "keydown"])
    region.addEventListener(name, () => (handsOff = performance.now() + 6000), { passive: true })
  let followed = 0

  function follow(commit: Commit) {
    const fresh = new Set<number>()
    let goal: number | undefined
    for (const path of commit.entered) {
      const range = locate(ranges, path)
      if (!range) continue
      goal = range[0]
      for (let i = range[0]; i <= range[1]; i++) fresh.add(i)
    }
    rows.forEach((row, i) => row.classList.toggle("new", fresh.has(i)))
    const now = performance.now()
    if (goal === undefined || now < handsOff || now - followed < 1100) return
    const height = region.clientHeight
    if (!height) return
    const top = rows[goal]!.offsetTop
    const offset = top - region.scrollTop
    if (offset >= Math.min(24, height * 0.1) && offset <= height - Math.min(150, height * 0.3)) return
    followed = now
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    region.scrollTo({
      top: Math.max(0, top - height * 0.3),
      behavior: still ? "auto" : "smooth",
    })
  }

  function describe(
    state: MachineState,
  ): ReadonlyArray<readonly [name: string, value: string, note?: string | undefined, fault?: boolean]> {
    const gate = (ball: number | null) =>
      ball === null ? (["Empty"] as const) : (["Loaded", "ball " + ball] as const)
    const queue = ["L1", "L2", "L3", "L4"].map(
      (lane) => lane + " " + state.queue.filter((item) => item.lane === lane).length,
    )
    const { socket, lift } = state
    const riding = lift.treads.filter((ball) => ball !== null).length
    return [
      ["Diverter", "Route" + state.route],
      ["GateA", ...gate(state.gates.A)],
      ["GateB", ...gate(state.gates.B)],
      ["Rocker", state.rocker],
      ["Escapement", state.policy, queue.join("  ")],
      [
        "Permit",
        state.holder === null ? "free" : "ball " + state.holder,
        "next " + controller.forecast().slice(1, 6).join(" "),
      ],
      ["Lift", lift.phase, riding ? riding + (riding > 1 ? " balls" : " ball") : undefined],
      [
        "Socket",
        socket.state,
        socket.state === "Open" ? undefined : socket.tag,
        socket.state === "Rejected",
      ],
    ]
  }

  function render() {
    const state = controller.state()
    const list: Node[] = []
    for (const [name, value, note, fault] of describe(state)) {
      const dt = document.createElement("dt")
      dt.textContent = name
      const dd = document.createElement("dd")
      dd.textContent = value
      if (fault) dd.className = "fault"
      if (note) {
        const small = document.createElement("small")
        small.textContent = note
        dd.append(small)
      }
      list.push(dt, dd)
    }
    find("state").replaceChildren(...list)

    const active = new Set<number>()
    for (const path of state.configuration) {
      const range = locate(ranges, path)
      if (range) for (let i = range[0]; i <= range[1]; i++) active.add(i)
    }
    // An outer state's braces surround its children, so mark the innermost only.
    rows.forEach((row, i) => row.classList.toggle("on", active.has(i)))

    const commits = controller.commits().slice(-6).reverse()
    find("trace").replaceChildren(
      ...commits.map((commit) => {
        const li = document.createElement("li")
        const { trigger, result, fault } = summary(commit)
        for (const text of [String(commit.seq), trigger, result]) {
          const span = document.createElement("span")
          span.textContent = text
          li.append(span)
        }
        if (fault) li.lastElementChild!.className = "fault"
        return li
      }),
    )
    const latest = commits[0]
    if (latest) follow(latest)
  }
  return { render }
}

// A parent's path is a prefix of its child's. Only the leaves are worth reading.
const leavesOf = ({ entered }: Commit) =>
  entered.filter((path) => !entered.some((other) => other.startsWith(path + "."))).map(short)

export function summary(commit: Commit) {
  const fault = commit.outcome === "Unhandled"
  const result = fault ? "Unhandled" : leavesOf(commit).join("  ") || "updated"
  return { trigger: commit.trigger, result, fault }
}

/** One commit in `room` characters. States that do not fit are counted, never cut short. */
export function headline(commit: Commit, room: number) {
  const { trigger, result, fault } = summary(commit)
  const leaves = fault ? [] : leavesOf(commit)
  const shorter = leaves.map((_, i) => `${leaves.slice(0, -i).join("  ")}  +${i}`).slice(1)
  const least = leaves.length > 1 ? "+" + leaves.length : result.split(".").at(-1)!
  const lines = [result, ...shorter, least].map((text) => `${trigger} → ${text}`)
  return lines.find((line) => line.length <= room) ?? lines.at(-1)!
}
