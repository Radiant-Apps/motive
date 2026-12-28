import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import {
  compile,
  Kernel,
  ResourceProtocol as Protocol,
  ResourceScheduling as Queue,
  type Snapshot,
} from "@radiantops/motive/driver"

// A few jobs share one pool. From every state that they can reach, each test
// tries each next step: a job asks, finishes, is cancelled or hears that it was
// granted or refused, or the pool is resized, closed or opened again. The real
// Transaction makes every decision. The model then checks it against the rules
// in ARCHITECTURE.md, which it states in its own way. The search is breadth
// first, so a failure prints a shortest path to it.
//
// Histories that lead to the same state are continued only once. They can still
// differ in how far the numbers of requests and settlements have come. Every step
// checks that a new number is higher than all earlier ones, but the steps are not
// tried from every number.

const { Discipline } = Resource
const Rank = Resource.ServiceClass.make(["high", "low"])
type Rank = typeof Rank.schema.Type
const text = { key: Schema.String, resource: Schema.String }
const Slots = Resource.make("Slots", text).classify(Rank).pipe(Resource.consumeOnSuccess)
const Tool = Resource.make("Tool", text)
const slot = Slots.Input.pipe(Resource.wait)
const success = Schema.Never
const Wait = Activity.make("Wait", { input: Schema.Struct({ slot }), success })
const FailFast = Activity.make("FailFast", { input: Schema.Struct({ slot: Slots.Input }), success })
const WithTool = Activity.make("WithTool", { input: Schema.Struct({ slot, tool: Tool.Input }), success })
const work = { Wait, FailFast, WithTool }

interface Setup {
  readonly discipline?: Resource.Discipline<Rank>
  readonly exclusive?: boolean
  /** The pool opens with the first. */
  readonly capacities: readonly [number, ...number[]]
  /** Also follow the handlers. They can start late, and clean up after their job has ended. */
  readonly handlers?: boolean
  /** How often each job may ask. */
  readonly asks?: number
  readonly jobs: Readonly<Record<string, Spec>>
}
interface Spec {
  readonly key?: string
  readonly permits?: number
  readonly rank?: Rank
  readonly work?: keyof typeof work
}
interface Job {
  readonly member: Snapshot.Member
  readonly state: "Away" | "Waiting" | "Running"
  /** On its way to a waiting job. Any number of other steps can come first. */
  readonly news: "Granted" | "Closed" | "ExceedsCapacity" | undefined
  /** How many later requests were granted while this one waited. */
  readonly passed: number
  /** Whether its handler has started. */
  readonly started: boolean
}
const away = { state: "Away", news: undefined, passed: 0, started: false } as const
interface World {
  book: Protocol.LedgerTable
  open: boolean
  capacity: number
  jobs: Record<string, Job>
  /** Who waits, in the order they asked. */
  line: string[]
  /** Who holds permits, in the order they were granted. */
  held: string[]
  /** Per-job finish in integer units of 1 / (high * low). */
  finishes: Record<string, number>
  /** Who still owes a releaseGrant, and whether its handler had started. */
  cleaning: { readonly job: string; readonly started: boolean }[]
  /** What this decision has to record. */
  duties: string[]
}
const copy = (w: World): World => ({
  ...w,
  jobs: { ...w.jobs },
  line: [...w.line],
  held: [...w.held],
  cleaning: [...w.cleaning],
  duties: [],
})
function promise(kept: boolean, broken: string) {
  if (!kept) throw new Error(broken)
}
function equal(what: string, actual: readonly string[], expected: readonly string[]) {
  const [a, b] = [actual, expected].map((names) => names.join(", ") || "none")
  promise(a === b, `${what}: ${a}. Expected: ${b}`)
}

function model({ discipline = Discipline.fifo, exclusive = false, asks = 1, ...setup }: Setup) {
  const claim = Slots.acquire("any", { serviceClass: "low" })
  class Pool extends State.Atomic<Pool>()("Pool") {
    static rules = Rules.of<typeof Pool>()(this, ({ provide, invoke, on }) => [
      provide(Slots, { capacity: setup.capacities[0], discipline, exclusive }),
      provide(Tool, { capacity: 1 }),
      invoke(Wait, () => ({ slot: claim })),
      invoke(FailFast, () => ({ slot: claim })),
      invoke(WithTool, () => ({ slot: claim, tool: Tool.acquire("tool") })),
      on(Wait.Error),
      on(FailFast.Error),
      on(WithTool.Error),
    ])
  }
  const program = compile(Statechart.make(Pool))
  const owner = { chartName: "Pool", instanceId: "one" }
  const [pool, tool] = program.providers.map((i) => program.mounts[i]!)
  const poolId = Protocol.providerId(owner, pool!)
  const toolId = Protocol.providerId(owner, tool!)
  const names = Object.keys(setup.jobs)
  const spec = (job: string) =>
    ({ key: job, permits: 1, rank: "low", work: "Wait", ...setup.jobs[job] }) as const
  const mount = (job: string) => program.mounts[program.locate(work[spec(job).work])]!
  const named = (w: World, job: string) => `${job}/${w.jobs[job]!.member.attempt}`
  const claimOf = (w: World, job: string) => w.jobs[job]!.member.claims!.find((c) => c.provider === poolId)!

  // The rules.
  function next({ line, jobs, finishes }: World) {
    if (discipline._tag === "fifo") return line[0]
    let choice = line
    if (discipline._tag === "boundedPriority") {
      const due = line.findIndex((job) => jobs[job]!.passed >= discipline.maximumOvertakes)
      if (due >= 0) choice = line.slice(0, due + 1)
    }
    const place = (job: string) =>
      discipline._tag === "weightedFair" ? finishes[job]! : Rank.rank(spec(job).rank)
    return choice.toSorted((a, b) => place(a) - place(b))[0]
  }
  const fits = (job: string, held: readonly string[], capacity: number) =>
    held.reduce((n, x) => n + spec(x).permits, spec(job).permits) <= capacity &&
    !(exclusive && held.some((x) => spec(x).key === spec(job).key))
  const usesTool = (w: World) =>
    names.filter((job) => w.jobs[job]!.state === "Running" && spec(job).work === "WithTool")
  function grant(w: World, job: string) {
    for (const x of w.line.slice(0, w.line.indexOf(job)))
      w.jobs[x] = { ...w.jobs[x]!, passed: w.jobs[x]!.passed + 1 }
    w.line = w.line.filter((x) => x !== job)
    w.held.push(job)
    if (w.jobs[job]!.state === "Waiting") tell(w, job, "Granted")
  }
  /** A job that held permits owes a releaseGrant. One that only waited does not. */
  function leave(w: World, job: string, why: Resource.Disposition) {
    if (w.held.includes(job)) {
      const { key, permits } = spec(job)
      w.duties.push(`${named(w, job)} gives back ${permits} Slots ${key}: ${why}`)
      if (setup.handlers) w.cleaning.push({ job, started: w.jobs[job]!.started })
    }
    w.line = w.line.filter((x) => x !== job)
    w.held = w.held.filter((x) => x !== job)
  }
  function tell(w: World, job: string, news: NonNullable<Job["news"]>) {
    w.jobs[job] = { ...w.jobs[job]!, news }
    w.duties.push(`${named(w, job)} hears ${news}`)
  }
  /** While a releaseGrant is owed, a handler has to fit beside it and every earlier
   * grant. Otherwise it starts, because a holder keeps its permits when the pool shrinks. */
  function mayStart({ held, cleaning, capacity }: World, job: string) {
    const beside = [...held.slice(0, held.indexOf(job)), ...cleaning.map((x) => x.job)]
    return !cleaning.length || fits(job, beside, capacity)
  }

  /** Says what the model says about the same duty, and more if something in it is wrong. */
  function describe(w: World, duty: Protocol.Duty) {
    if (duty._tag === "Expiry") return "an expiry"
    if (duty._tag === "Wake") {
      const { target, refusal } = duty
      const { ref, attempt } = target
      const right = isDeepStrictEqual(target, { ...owner, ref, attempt, mount: mount(ref).index })
      return `${ref}/${attempt} hears ${refusal ?? "Granted"}${right ? "" : ` at ${JSON.stringify(target)}`}`
    }
    const operation = duty._tag === "Release" ? duty.acquisition : duty.operation
    const { owner: job, grant, key } = operation
    const what =
      duty._tag === "Release"
        ? `gives back ${duty.acquisition.permits} ${duty.provider.resource.tag} ${String(key)}: ${duty.disposition}`
        : `settles ${duty.operation._tag} ${String(key)}`
    const own =
      operation.provider === duty.provider.id &&
      grant.arming === job &&
      w.jobs[job]!.member.claims!.some((c) => c.id === grant.id && c.provider === duty.provider.id)
    return `${job}/${grant.attempt} ${what}${own ? "" : " under another grant"}`
  }

  /** `w` already has what the step itself changes. Make the decision, check each
   * of its grants in turn, and check that nobody else could have been granted. */
  function decide<A>(w: World, body: (tx: Protocol.Transaction) => A): A {
    const duties: Protocol.Duty[] = []
    const before = w.book
    let number = before[poolId]?.ledger.next ?? 1
    const tx = new Protocol.Transaction(program, owner, 0, { book: w.book }, (duty) => duties.push(duty))
    const result = body(tx)
    tx.flush()
    w.book = tx.finish()
    const entries = (provider: string, status: string) =>
      w.book[provider]!.ledger.entries.filter((e) => e.status === status).map(
        (e) => e.owner + (w.jobs[e.owner]!.member.claims!.some((c) => c.id === e.id) ? "" : " (ended)"),
      )

    const holders = entries(poolId, "Granted")
    equal("Still held by", holders.slice(0, w.held.length), w.held)
    for (const job of holders.slice(w.held.length)) {
      equal("Granted", [job], [next(w) ?? "none"])
      promise(fits(job, w.held, w.capacity), `${job} was granted without room`)
      grant(w, job)
    }
    const first = next(w)
    promise(!first || !fits(first, w.held, w.capacity), `${first} is next and fits, but was not granted`)
    equal("Waiting", entries(poolId, "Waiting"), w.line)
    equal("Tool held by", entries(toolId, "Granted"), usesTool(w))

    equal("Recorded", duties.map((duty) => describe(w, duty)).sort(), w.duties.sort())
    for (const duty of duties)
      if (duty._tag === "Settle") {
        const { order } = duty.operation
        promise(order >= number, `A settlement got number ${order}, but the next one is ${number}`)
        number = order + 1
      }
    const { ledger, open } = w.book[poolId]!
    promise(ledger.next >= number, `The next number is ${ledger.next}, but it was already ${number}`)
    promise(open === w.open && ledger.capacity === w.capacity, "The pool did not change as it was told to")
    if (discipline._tag === "weightedFair")
      for (const e of ledger.entries) {
        const [p, q] = e.finish!
        const ticks = (Number(p) * discipline.weights.high * discipline.weights.low) / Number(q)
        promise(ticks === w.finishes[e.owner], "Wrong finish for " + e.owner)
      }
    for (const { id, ledger, owners } of Object.values(w.book)) {
      Queue.validate(ledger)
      const old = before[id]?.ledger
      if (old) {
        promise(ledger.next >= old.next, "The request counter went backwards")
        for (const e of ledger.entries)
          if (e.order < old.next)
            promise(
              old.entries.some((p) => p.id === e.id && p.order === e.order),
              `${e.owner} reused request number ${e.order}`,
            )
      }
      for (const e of ledger.entries) {
        const target = owners[e.id]
        promise(
          target?.ref === e.owner && target.attempt === w.jobs[e.owner]!.member.attempt,
          `Wrong owner for ${named(w, e.owner)}`,
        )
      }
      const ids = ledger.entries.map((e) => e.id).sort()
      promise(isDeepStrictEqual(Object.keys(owners).sort(), ids), "The owners do not match the requests")
    }
    return result
  }

  // The steps.
  function admit(w: World, job: string, reply: string, refusal?: "Closed" | "ExceedsCapacity") {
    const state = reply === "Running" || reply === "Waiting" ? reply : "Away"
    const { member } = w.jobs[job]!
    w.jobs[job] = { ...away, member, state }
    if (state === "Away") leave(w, job, "Failed")
    const got = decide(w, (tx) => tx.admit(mount(job), member, refusal))
    // A refused job runs its error path. As a waiter it would never hear anything again.
    const why = (field: string) => String(Reflect.get(Object(got.refusal), field))
    const refused = `${got.status} with ${why("reason")} from ${why("resource")}`
    const answer = got.refusal === undefined ? got.status : refused
    const resource = reply === "Busy" && spec(job).work === "WithTool" ? "Tool" : "Slots"
    equal(
      `${job} was answered`,
      [answer],
      [state === "Away" ? `Running with ${reply} from ${resource}` : reply],
    )
  }
  /** What a job hears once its permits are free. */
  const reply = (w: World, job: string) =>
    spec(job).work === "WithTool" && usesTool(w).length ? "Busy" : "Running"
  function ask(w: World, job: string) {
    const { member: last } = w.jobs[job]!
    const member = Protocol.reissue(last)
    const fresh = member.claims!.every((c) => last.claims!.every((old) => old.id !== c.id))
    promise(fresh && member.attempt === last.attempt + 1, `${job} asks again under an old grant`)
    w.jobs[job] = { ...away, member }
    if (!w.open) return admit(w, job, "Closed")
    if (w.capacity > 0 && spec(job).permits > w.capacity) return admit(w, job, "ExceedsCapacity")
    if (discipline._tag === "weightedFair") {
      const { permits, rank } = spec(job)
      const { high, low } = discipline.weights
      const live = [...w.line, ...w.held]
      const same = live.filter((x) => spec(x).rank === rank)
      const at = (x: string) => w.finishes[x]!
      const start = same.length ? Math.max(...same.map(at)) : live.length ? Math.min(...live.map(at)) : 0
      w.finishes = { ...w.finishes, [job]: start + (permits * high * low) / discipline.weights[rank] }
    }
    w.line.push(job)
    if (next(w) === job && fits(job, w.held, w.capacity)) admit(w, job, reply(w, job))
    else admit(w, job, spec(job).work === "FailFast" ? "Busy" : "Waiting")
  }
  function hear(w: World, job: string) {
    const { news } = w.jobs[job]!
    if (news === "Granted") admit(w, job, w.open ? reply(w, job) : "Closed")
    else if (news) admit(w, job, news, news)
  }
  function end(w: World, jobs: readonly string[], why: "Succeeded" | "Cancelled") {
    const members = jobs.map((job) => w.jobs[job]!.member)
    for (const job of jobs) {
      if (why === "Succeeded") w.duties.push(`${named(w, job)} settles Consume ${spec(job).key}`)
      if (usesTool(w).includes(job)) w.duties.push(`${named(w, job)} gives back 1 Tool tool: ${why}`)
      leave(w, job, why)
      w.jobs[job] = { ...away, member: w.jobs[job]!.member }
    }
    decide(w, (tx) => members.forEach((member) => tx.release(member, why)))
  }
  function resize(w: World, capacity: number) {
    w.capacity = capacity
    for (const job of w.line)
      if (capacity > 0 && spec(job).permits > capacity) {
        w.line = w.line.filter((x) => x !== job)
        tell(w, job, "ExceedsCapacity")
      }
    decide(w, (tx) => tx.resize(pool!, capacity))
  }
  function close(w: World) {
    w.open = false
    for (const job of w.line.splice(0)) tell(w, job, "Closed")
    decide(w, (tx) => tx.close(pool!))
  }
  function open(w: World) {
    w.open = true
    decide(w, (tx) => tx.open(pool!, w.capacity, undefined))
  }
  function start(w: World, job: string) {
    const running = names.filter((x) => w.jobs[x]!.started)
    const using = [...running, ...w.cleaning.filter((x) => x.started).map((x) => x.job)]
    // Holders keep their permits when the pool shrinks, so compare with its largest size.
    const room = fits(job, using, Math.max(...setup.capacities))
    promise(room, `${job} started while ${using.join(" and ")} still used the room`)
    w.jobs[job] = { ...w.jobs[job]!, started: true }
  }
  function steps(w: World) {
    const all: [name: string, run: (w: World) => void][] = []
    const busy = names.filter((job) => w.jobs[job]!.state !== "Away")
    for (const job of names) {
      const { state, news, started, member } = w.jobs[job]!
      if (state === "Away" && member.attempt < asks) all.push([`${job} asks`, (w) => ask(w, job)])
      if (news) all.push([`${job} hears ${news}`, (w) => hear(w, job)])
      if (state !== "Away") all.push([`${job} is cancelled`, (w) => end(w, [job], "Cancelled")])
      if (state !== "Running") continue
      if (started || !setup.handlers) all.push([`${job} finishes`, (w) => end(w, [job], "Succeeded")])
      else {
        const owed = w.cleaning.map((x) => claimOf(w, x.job))
        const may = Queue.vacant(w.book[poolId]!.ledger, claimOf(w, job).id, owed)
        promise(
          may === mayStart(w, job),
          `${job} ${may ? "may start too early" : "is held up, but could start"}`,
        )
        if (may) all.push([`${job} starts`, (w) => start(w, job)])
      }
    }
    if (busy.length > 1) all.push(["all are cancelled at once", (w) => end(w, busy, "Cancelled")])
    for (const [i, { job }] of w.cleaning.entries())
      all.push([`${job} has cleaned up`, (w) => w.cleaning.splice(i, 1)])
    for (const capacity of w.open ? setup.capacities : [])
      if (capacity !== w.capacity)
        all.push([`the capacity becomes ${capacity}`, (w) => resize(w, capacity)])
    all.push(w.open ? ["the pool closes", close] : ["the pool opens again", open])
    return all
  }

  /** What the next steps depend on. `decide` has compared everything else with the
   * model, except how far the numbers of requests and settlements have come. */
  function key({ book, open, capacity, jobs, cleaning }: World) {
    const { entries } = book[poolId]!.ledger
    return JSON.stringify([
      [open, capacity],
      entries.map((e) => [e.owner, e.status, e.overtakes, e.finish?.join("/")]),
      Object.values(jobs).map(({ state, member, news, passed, started }) => [
        [state, member.attempt, news, started],
        discipline._tag === "boundedPriority" && passed,
      ]),
      cleaning.map((x) => x.job + x.started).sort(),
    ])
  }
  function show({ open, capacity, held, line, cleaning }: World) {
    const list = (what: string, jobs: readonly string[]) =>
      jobs.length ? `, ${what} ${jobs.join(" ")}` : ""
    const owing = cleaning.map((x) => x.job)
    const names = list("held by", held) + list("waiting", line) + list("cleaning up", owing)
    return `${open ? "open" : "closed"}, capacity ${capacity}${names}`
  }

  const first: World = {
    book: {},
    open: true,
    capacity: setup.capacities[0],
    jobs: {},
    line: [],
    held: [],
    finishes: {},
    cleaning: [],
    duties: [],
  }
  for (const [ordinal, job] of names.entries()) {
    const { key, permits, rank, work } = spec(job)
    const slot = Slots.acquire(key, { permits, serviceClass: rank })
    const input = work === "WithTool" ? { slot, tool: Tool.acquire("tool") } : { slot }
    const row = { revision: 1, microstep: 0, ordinal, mount: mount(job).index, ref: job, attempt: 0, input }
    const member = Protocol.durable(program, owner, mount(job), { ...row, status: "Running" }, {})
    first.jobs[job] = { ...away, member }
  }
  decide(first, (tx) => {
    tx.open(pool!, first.capacity, undefined)
    tx.open(tool!, 1, undefined)
  })
  return { first, steps, key, show }
}

/** Visit every state that some order of steps leads to, nearest first. */
function search(setup: Setup) {
  const { first, steps, key, show } = model(setup)
  interface Place {
    readonly world: World
    readonly step: string
    readonly from?: Place
  }
  const places: Place[] = [{ world: first, step: "the pool opens" }]
  const seen = new Set([key(first)])
  for (const from of places) {
    let step: string | undefined
    try {
      for (const [name, run] of steps(from.world)) {
        step = name
        const world = copy(from.world)
        run(world)
        const id = key(world)
        if (seen.has(id)) continue
        seen.add(id)
        places.push({ world, step, from })
      }
    } catch (cause) {
      const path = step ? [step] : []
      for (let at: Place | undefined = from; at; at = at.from)
        path.unshift(`${at.step} (${show(at.world)})`)
      const why = cause instanceof Error ? cause.message : String(cause)
      const order = path.map((line, i) => `  ${i}. ${line}`).join("\n")
      throw new Error(`${why}\n${order}\nThe setup is ${JSON.stringify(setup)}`, { cause })
    }
  }
  return places.length
}

const setups: Record<string, Setup> = {
  fifo: { capacities: [2, 1, 0], asks: 2, jobs: { a: {}, b: { permits: 2 }, c: {} } },
  "exclusive keys": {
    exclusive: true,
    capacities: [2, 1, 0],
    asks: 2,
    jobs: { a: { key: "x" }, b: { key: "x" }, c: { key: "y", work: "FailFast" } },
  },
  "a second resource that has to be free at once": {
    capacities: [1, 2],
    asks: 2,
    jobs: { a: { work: "WithTool" }, b: { work: "WithTool" }, c: {} },
  },
  strictPriority: {
    discipline: Discipline.strictPriority,
    capacities: [1, 0],
    asks: 2,
    jobs: { a: {}, b: { rank: "high" }, c: {} },
  },
  boundedPriority: {
    discipline: Discipline.boundedPriority({ maximumOvertakes: 1 }),
    capacities: [1, 2],
    jobs: { a: {}, b: { rank: "high" }, c: { rank: "high" }, d: {} },
  },
  weightedFair: {
    discipline: Discipline.weightedFair({ weights: { high: 2, low: 1 } }),
    capacities: [1, 2],
    asks: 2,
    jobs: { a: {}, b: { rank: "high", permits: 2 }, c: { rank: "high" } },
  },
  "handlers that start late and clean up late": {
    exclusive: true,
    capacities: [3, 1],
    handlers: true,
    jobs: { a: { key: "x" }, b: { key: "x", permits: 2 }, c: {}, d: {} },
  },
}
for (const [name, setup] of Object.entries(setups))
  it(`the ledger keeps its rules in every state that it reaches: ${name}`, () => {
    // With far fewer states, the model would no longer try what it says.
    expect(search(setup)).toBeGreaterThan(500)
  })

// The model delivers a wake at most once, because the kernel ignores a second one.
const Grow = Schema.TaggedStruct("Grow", {})
class Desk extends State.Atomic<Desk>()("Desk", {
  size: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Desk>()(this, ({ provide, invoke, on }) => [
    provide(Slots, { capacity: ({ state }) => state.size, discipline: Discipline.fifo }),
    invoke(Wait, () => ({ slot: Slots.acquire("any", { serviceClass: "low" }) })),
    on(Wait.Error),
    on(Grow).update(Desk, () => ({ size: 1 })),
  ])
}
it("a wake that comes twice changes nothing", () => {
  const program = compile(Statechart.make(Desk, { accepts: [Grow] }))
  const { snapshot } = Kernel.boot(program)
  const grown = Kernel.step(program, snapshot, { _tag: "Event", event: Grow.make({}) })
  const [target] = grown.plan.flatMap((duty) => (duty._tag === "Wake" ? [duty.target] : []))
  const wake = { ...target!, _tag: "Ready" } as const
  const first = Kernel.step(program, grown.snapshot, wake)
  expect(first.outcome).toBe("Handled")
  expect(first.snapshot.activities[0]!.status).toBe("Running")
  const second = Kernel.step(program, first.snapshot, wake)
  expect(second.outcome).toBe("Stale")
  expect(second.snapshot).toBe(first.snapshot)
})
