// A small, mutable reference machine. It deliberately knows no Motive types,
// paths to constructors, kernel tables, scheduler or delivery implementation.
export interface Command {
  readonly op:
    | "Toggle"
    | "Flip"
    | "Hide"
    | "Deep"
    | "Shallow"
    | "Reset"
    | "Change"
    | "Cancel"
    | "Restart"
    | "Complete"
    | "Check"
    | "Arm"
    | "Stop"
    | "Advance"
    | "Late"
  readonly cap: number
  readonly stamp: number
  readonly roster: readonly string[]
  readonly elapsed: number
  readonly nth: number
  readonly value: number
  readonly failed: boolean
}
const ops: Command["op"][] = [
  "Toggle",
  "Flip",
  "Hide",
  "Deep",
  "Shallow",
  "Reset",
  "Change",
  "Change",
  "Change",
  "Cancel",
  "Restart",
  "Complete",
  "Complete",
  "Check",
  "Check",
  "Arm",
  "Stop",
  "Advance",
  "Advance",
  "Late",
]
// Mulberry32 with one stream for each independent source of variation. A
// change in payload generation cannot change membership, delivery or clocks.
function stream(seed: number, salt: number) {
  let state = (seed ^ salt) >>> 0
  return (limit: number) => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) % limit
  }
}
export function workload(seed: number, length: number): Command[] {
  const next = stream(seed, 0x61c88647),
    members = stream(seed, 0xd1b54a32),
    clock = stream(seed, 0x94d049bb)
  const delivery = stream(seed, 0x307ef9a9),
    fail = stream(seed, 0x091737bb),
    cap = stream(seed, 0xd98a620a)
  const keys = ["q", "a", "__proto__", "", "x", "5"]
  return Array.from({ length }, (_, index) => {
    const roster = keys.filter(() => members(2) > 0)
    if (members(2)) roster.reverse()
    return {
      op: ops[next(ops.length)]!,
      cap: cap(4),
      stamp: index + 1,
      roster,
      elapsed: clock(22),
      nth: delivery(60),
      value: delivery(7) + 1,
      failed: fail(4) === 0,
    }
  })
}
export function ddmin<A>(input: readonly A[], fails: (steps: readonly A[]) => boolean) {
  let steps = input
  let granularity = 2
  while (steps.length) {
    const chunk = Math.ceil(steps.length / granularity)
    let shorter = false
    for (let from = 0; from < steps.length; from += chunk) {
      const candidate = [...steps.slice(0, from), ...steps.slice(from + chunk)]
      if (fails(candidate)) {
        steps = candidate
        shorter = true
        break
      }
    }
    if (shorter) granularity = Math.max(granularity - 1, 2)
    else if (granularity >= steps.length) break
    else granularity = Math.min(steps.length, granularity * 2)
  }
  return steps
}
export function coverage() {
  return {
    parallel: 0,
    hidden: 0,
    deepRecall: 0,
    shallowReset: 0,
    reentry: 0,
    cancelHeld: 0,
    cancelWaiting: 0,
    resizePaused: 0,
    handoff: 0,
    stale: 0,
    revived: 0,
    batch: 0,
    emptyBatch: 0,
    memberFailure: 0,
    timerCascade: 0,
    retained: 0,
    shrink: 0,
    refused: 0,
  }
}
type Coverage = ReturnType<typeof coverage>
type Outcome = "Running" | "Waiting" | "Success" | "Failure" | "Cancelled"
interface Task {
  readonly stamp: number
  readonly token: number
  status: Outcome
}
export class Model {
  now = 0
  deadline: number | undefined = 7
  cap = 1
  roster: readonly string[] = ["a", "b"]
  stamp = 0
  left = false
  right = false
  visible = true
  beats = 0
  batches = 0
  successes = 0
  failures = 0
  current = 0
  generation = 0
  readonly work = new Map<string, Task>()
  readonly fixed = new Map<string, Outcome>()
  constructor(readonly sometimes: Coverage) {
    this.enter()
  }
  private enter() {
    this.current++
    this.visible = true
    this.deadline = this.now + 7
    for (const key of this.roster) this.fixed.set(key, "Running")
    if (!this.fixed.size) {
      this.sometimes.emptyBatch++
      this.batches++
    }
    this.reconcile()
  }
  private exit() {
    this.work.clear()
    this.fixed.clear()
    this.deadline = undefined
    this.visible = false
  }
  private schedule() {
    let left = this.cap
    for (const t of this.work.values()) if (t.status === "Running") left--
    if (left < 0) this.sometimes.shrink++
    for (const t of this.work.values())
      if (t.status === "Waiting" && left > 0) {
        t.status = "Running"
        left--
      }
  }
  private reconcile() {
    if (!this.visible) return
    for (const key of this.work.keys()) if (!this.roster.includes(key)) this.work.delete(key)
    for (const key of [...this.roster].sort())
      if (!this.work.has(key)) {
        this.work.set(key, { status: "Waiting", stamp: this.stamp, token: ++this.generation })
      } else if (this.work.get(key)!.stamp !== this.stamp) this.sometimes.retained++
    this.schedule()
  }
  private matching(cmd: Command) {
    if (!this.visible) return []
    if (cmd.op === "Check") return [...this.fixed.keys()].filter((key) => this.fixed.get(key) === "Running")
    return [...this.work.keys()].filter(
      (k) =>
        cmd.op === "Restart" ||
        this.work.get(k)!.status === "Running" ||
        (cmd.op === "Cancel" && this.work.get(k)!.status === "Waiting"),
    )
  }
  key(cmd: Command) {
    const eligible = this.matching(cmd).sort()
    return eligible[cmd.nth % eligible.length]
  }
  apply(cmd: Command, key: string | undefined) {
    const { op } = cmd
    const hits = this.sometimes
    if (op === "Change") {
      if (this.cap === 0 && cmd.cap && [...this.work.values()].some((t) => t.status === "Waiting"))
        hits.resizePaused++
      this.roster = cmd.roster
      this.cap = cmd.cap
      this.stamp = cmd.stamp
      this.reconcile()
    } else if (op === "Advance") {
      const before = this.beats
      this.now += cmd.elapsed
      while (this.deadline !== undefined && this.deadline <= this.now) {
        this.beats++
        this.deadline += 7
      }
      if (this.beats - before > 1) hits.timerCascade++
    } else if (op === "Late") return
    else if (!this.visible) {
      if (op === "Deep" || op === "Shallow") {
        if (this.left || this.right) hits[op === "Deep" ? "deepRecall" : "shallowReset"]++
        if (op === "Shallow") this.left = this.right = false
        this.enter()
      } else if (!["Cancel", "Restart", "Check", "Complete"].includes(op)) hits.refused++
    } else if (op === "Deep" || op === "Shallow") hits.refused++
    else if (op === "Toggle") {
      hits.parallel++
      this.left = !this.left
      this.right = !this.right
    } else if (op === "Flip") this.right = !this.right
    else if (op === "Hide") {
      hits.hidden++
      this.exit()
    } else if (op === "Reset") {
      hits.reentry++
      this.left = this.right = false
      this.exit()
      this.enter()
    } else if (op === "Arm") this.deadline = this.now + 7
    else if (op === "Stop") this.deadline = undefined
    else if (key !== undefined) {
      if (op === "Check") {
        this.fixed.set(key, cmd.failed ? "Failure" : "Success")
        if (![...this.fixed.values()].includes("Running")) {
          hits.batch++
          this.batches++
        }
      } else {
        const t = this.work.get(key)!
        const waiting = [...this.work.values()].filter((x) => x.status === "Waiting")
        if (op === "Cancel") {
          hits[t.status === "Running" ? "cancelHeld" : "cancelWaiting"]++
          t.status = "Cancelled"
        } else if (op === "Restart") {
          if (t.status !== "Running" && t.status !== "Waiting") hits.revived++
          this.work.delete(key)
          this.work.set(key, { status: "Waiting", stamp: t.stamp, token: ++this.generation })
        } else if (cmd.failed) {
          hits.memberFailure++
          t.status = "Failure"
          this.failures++
        } else {
          t.status = "Success"
          this.successes += cmd.value
        }
        this.schedule()
        if (waiting.some((w) => w.status === "Running")) hits.handoff++
      }
    }
  }
}
