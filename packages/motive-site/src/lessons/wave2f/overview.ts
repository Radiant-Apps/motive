import { readout, valueOf } from "../runtime.js"
import { lab, control } from "../wave2c/lab.js"
import { InboxChart, Select, Watches } from "./charts/cohort.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

const createRuntime = lab(InboxChart, (run) => {
  const original = run.frame.activities
  const a = original.find((member) => member.key === "a")!
  const b = original.find((member) => member.key === "b")!
  const select = (keys: string[]) => run.accept(run.sim.send(Select.make({ keys })))
  return () => ({
    controls: [
      control("change", "Select b and c", true, () => select(["b", "c"])),
      control(
        "late",
        "Deliver old a",
        true,
        () => run.accept(run.sim.resolve(Watches, undefined, { key: "a", ref: a.ref }), "old a"),
        "resolve",
      ),
      control("clear", "Clear selection", true, () => select([])),
    ],
    rows: [
      readout(
        "Mounted",
        run.frame.activities
          .map((member) => member.key ?? "")
          .sort()
          .join(", ") || "empty",
      ),
      readout(
        "Original b",
        run.frame.activities.some((member) => member.ref === b.ref) ? "retained" : "retired",
      ),
      readout("Last attempt", run.trace.at(-1)!.outcome),
    ],
  })
})

export const recipes = defineLesson({
  id: "recipes/overview",
  title: "Recipes",
  examplePrefix: "recipes",
  deck: "Practical patterns for dynamic watchers, multi-tab browser storage, authorized server tickets, and nested UI routing.",
  summary:
    "Reconcile a changing inbox selection with Watch.each while keeping existing watchers running, then explore the starter recipes.",
  keywords: ["cohort", "watchers", "recipe", "job"],
  symbols: ["Watch.each", "run.resolve"],
  diagnostics: ["Stale"],
  beats: [
    {
      source: sources.cohort,
      focus: ["Watch.each"],
      title: "Reconcile a dynamic watcher set without restarting unchanged keys",
      body: "Click `Select b and c`: `Watch.each` cancels `a`, keeps `b` running under its original ref, and starts `c`. Click `Deliver old a` to confirm late results from the removed watcher return `Stale`.",
      chart: InboxChart,
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "jobs",
      heading: "Recipe index and verification commands",
      blocks: [
        {
          _tag: "Table",
          headers: ["Recipe", "Runtime & expected behavior", "Failure check", "Where to run"],
          rows: [
            [
              "Dynamic selection watchers",
              "`Simulator` keeps `b` mounted when switching `a, b` → `b, c`",
              "Deliver late result for removed `a` → `Stale`",
              "Interactive step above or Playground",
            ],
            [
              "Multi-tab ticket (`Example Gallery`)",
              "`starters/browser-workbench` runs a SharedWorker + IndexedDB",
              "Send `Assign` in a simulation fork; live head stays unchanged",
              "`pnpm run build` inside `starters/browser-workbench`",
            ],
            [
              "Authorized server ticket (`Example Gallery`)",
              "`starters/ticket-alchemy` serves a Ticket View from Node + SQLite",
              "Send without a valid token → access denied",
              "`pnpm run typecheck`, then `pnpm start` and `pnpm run client Sam` in `starters/ticket-alchemy`",
            ],
            [
              "Nested route drafts",
              "Route scope owns local notes while server owns `Ticket`",
              "Click `Type note`, `Assign ticket`, then `Back`. `Ticket` stays `Assigned`.",
              "[Nested Routing](/docs/recipes/nested-routing#beat-1)",
            ],
            [
              "`ModelCheck` with input and timers (`#modelcheck-input-and-timers`)",
              '`ModelCheck.verify` with `simulator.input`, `simulator.timers`, and `timers: "advance"`',
              "Check bounded retries always settle without deadlocks or infinite loops",
              "Copy `recipe-modelcheck-timers.ts` below",
            ],
            [
              "Cross-root shared pool contention (`#cross-root-shared-pool`)",
              "Two independent `Job` roots compete for one `capacity: 1` `PoolChart`",
              "Second root queues until the first releases its permit (durably on SQL/Browser engines)",
              "Copy `recipe-cross-root-pool.ts` below",
            ],
            [
              "Browser page paired with a server (`#browser-page-with-server`)",
              "Browser client connects through a same-origin session gateway (`Node.serveGateway`) over `/rpc` WebSocket, observes `banner` and `status`, and sends `Assign`",
              "Direct unauthenticated connections are rejected (`AccessDenied`); interrupting the root fiber closes the socket and detaches listeners; cross-view position reconciliation prevents stale overwrites",
              "Copy `recipe-browser-server-page.ts` behind a session gateway in front of `starters/ticket-alchemy`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "To run either standalone starter locally, copy its directory out of the repository, install its pinned dependencies, and follow its README.",
        },
      ],
    },
    {
      id: "modelcheck-input-and-timers",
      heading: "ModelCheck with required input and virtual timers",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When a chart declares `input` or arms a `Timer`, pass `simulator: { input, timers }` to `ModelCheck.verify`. Setting `timers: "advance"` steps the virtual clock to the next due deadline so bounded retry schedules can be checked for both deadlocks and termination.',
        },
        {
          _tag: "Code",
          filename: "recipe-modelcheck-timers.ts",
          language: "ts",
          caption:
            "Checks that a deployment with at most two retries either succeeds or fails cleanly without stranding or looping forever.",
          code: `import { Activity, ModelCheck, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Exit, Schema } from "effect"

const Push = Activity.make("Push", {
  success: Schema.Void,
  error: Schema.Literal("Transient"),
})
const RetryDelay = Timer.relative("RetryDelay")
const rules = Rules.of<typeof Deploy>()

class Deploy extends State.Compound<Deploy>()("Deploy", {
  maxRetries: Schema.Int,
  attempts: Schema.Int,
}) {
  static states = States.make(() => [Pushing, Waiting, Deployed, Exhausted])
}
class Pushing extends State.Atomic<Pushing>()("Pushing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Push),
    on(Push.Done, Deployed),
    on(Push.Error, ({ match }) =>
      match
        .when(
          Query.gen(function* () {
            const deploy = yield* Deploy
            return deploy.attempts < deploy.maxRetries
          }),
          (then) => then(Waiting).update(Deploy, ({ target }) => ({ attempts: target.attempts + 1 })),
        )
        .orElse((then) => then(Exhausted, () => "RetriesExhausted" as const)),
    ),
  ])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(RetryDelay), on(RetryDelay.Done, Pushing)])
}
class Deployed extends State.Done<Deployed>()("Deployed") {}
class Exhausted extends State.Error<Exhausted>()("Exhausted", Schema.Literal("RetriesExhausted")) {}

export const DeployChart = Statechart.make(Deploy, {
  input: Schema.Struct({ maxRetries: Schema.Int }),
  init: ({ input }) => [new Deploy({ maxRetries: input.maxRetries, attempts: 0 })],
})

export const verifyDeploy = ModelCheck.verify(DeployChart, {
  simulator: {
    input: { maxRetries: 2 },
    timers: { RetryDelay: "5 seconds" },
  },
  timers: "advance",
  activities: {
    Push: [Exit.void, Exit.fail("Transient" as const)],
  },
  deadlocks: true,
  eventually: {
    settled: (snapshot) => snapshot._tag === "Done" || snapshot._tag === "Error",
  },
})`,
        },
      ],
    },
    {
      id: "cross-root-shared-pool",
      heading: "Cross-root shared pool contention",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Independent root machines can share one finite Resource pool without nesting under a single parent. Register the provider chart with an explicit `access` policy, bind each consumer chart's slot to the provider root via `Pools.instance(...)`, and mark the claim with `Resource.wait` so a second consumer queues until a permit is free instead of failing with `Busy` (this example runs on the in-memory engine; on Cluster or Browser storage the queue is persisted across restarts).",
        },
        {
          _tag: "Code",
          filename: "recipe-cross-root-pool.ts",
          language: "ts",
          caption:
            "Two independent `Job` roots compete for a single permit owned by `PoolChart`. `job-2` waits until `job-1` releases its grant.",
          code: `import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"

const Permit = Resource.make("Permit", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
})
const WorkerPool = Permit.slot("WorkerPool")
const RunTask = Activity.make("RunTask", {
  input: Schema.Struct({
    lease: Permit.Input.pipe(Resource.wait),
  }),
  success: Schema.NonEmptyString,
})
const jobRules = Rules.of<typeof Job>()

class Job extends State.Compound<Job>()("Job", { name: Schema.NonEmptyString }) {
  static states = States.make(() => [Running, Finished, Denied])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = jobRules(this, ({ invoke, on }) => [
    invoke(
      RunTask,
      Query.gen(function* () {
        return { lease: Permit.acquire((yield* Job).name) }
      }),
    ).using(WorkerPool),
    on(RunTask.Done, Finished, ({ event }) => event.value),
    on(RunTask.Error, Denied, ({ event }) => event.error.reason),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.NonEmptyString) {}
class Denied extends State.Error<Denied>()("Denied", Schema.String) {}
export const JobChart = Statechart.make(Job, {
  input: Schema.Struct({ name: Schema.NonEmptyString }),
  init: ({ input }) => [new Job(input)],
})

const SharedPool = Permit.as("SharedPool")
const poolRules = Rules.of<typeof Pool>()

class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = poolRules(this, ({ provide }) => [provide(SharedPool, { capacity: 1 })])
}
export const PoolChart = Statechart.make(Pool)

const Pools = PoolChart.resource(SharedPool)

export const runContention = Effect.gen(function* () {
  const events: string[] = []
  const firstAcquired = yield* Deferred.make<void>()
  const releaseFirst = yield* Deferred.make<void>()

  const permitLayer = Permit.toLayer(
    Permit.of({
      acquire: ({ key }) =>
        Effect.sync(() => {
          events.push("acquire:" + key)
          return "grant:" + key
        }),
      release: ({ key }) =>
        Effect.sync(() => {
          events.push("release:" + key)
        }),
      releaseGrant: () => Effect.void,
    }),
  )

  const live = Layer.mergeAll(
    PoolChart.toLayer(undefined, {
      access: [
        Pools.authorize({
          input: ({ consumerRoot }) => consumerRoot.chartName === "Job",
        }),
      ],
    }).pipe(Layer.provide(permitLayer)),
    JobChart.toLayer(
      {
        activities: {
          RunTask: ({ input }) =>
            Effect.gen(function* () {
              if (input.lease === "grant:job-1") {
                yield* Deferred.succeed(firstAcquired, undefined)
                yield* Deferred.await(releaseFirst)
              }
              return input.lease
            }),
        },
      },
      {
        slots: { WorkerPool: Pools.instance(Statechart.id("pool-1")) },
      },
    ),
  ).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

  return yield* Effect.gen(function* () {
    const pool = (yield* PoolChart.client)(Statechart.id("pool-1"))
    yield* pool.start()
    const jobs = yield* JobChart.client
    const first = jobs(Statechart.id("job-1"))
    const second = jobs(Statechart.id("job-2"))
    yield* first.start({ name: "job-1" })
    yield* Deferred.await(firstAcquired)
    yield* second.start({ name: "job-2" })
    yield* pool.observe(Pools.ledger).pipe(
      Stream.filter((ledger) =>
        Option.exists(ledger, (l) => l.requests.some((r) => r.key === "job-2" && r.status === "Waiting")),
      ),
      Stream.runHead,
    )
    yield* Deferred.succeed(releaseFirst, undefined)
    const [a, b] = yield* Effect.all([first.awaitTerminal, second.awaitTerminal])
    return { events, outcomes: [a._tag, b._tag] }
  }).pipe(Effect.provide(live))
})`,
        },
      ],
    },
    {
      id: "browser-page-with-server",
      heading: "Browser page paired with a Motive server",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Share the `View` surface module between your Node server and browser bundle (matching `starters/ticket-alchemy/src/ticket.ts`), and import only `@radiantops/motive-alchemy/client` in browser code. Because `starters/ticket-alchemy/src/server.ts` requires a server-side `TICKET_TOKEN` bearer credential (`policy.ts`), never embed that token in browser JavaScript: place a same-origin session gateway (`Node.serveGateway` from `@radiantops/motive-alchemy/node` or a Cloudflare gateway) in front of the starter server to verify the browser's session cookie and origin and attach `Authorization: Bearer <token>` upstream. Open one scoped WebSocket connection per page, reconcile positioned `banner` and `status` updates by sequence so delayed cross-view frames never overwrite newer state, surface send or stream errors in the UI, and interrupt the root fiber on unmount. For reactive Effect UI components, wrap the remote handle with `ChartUI.fromView` and render it with `ChartUI.view` (see the Effect UI & ChartUI guide).",
        },
        {
          _tag: "Code",
          filename: "recipe-browser-server-page.ts",
          language: "ts",
          caption:
            'Browser-safe page module matching `starters/ticket-alchemy` (`banner`, `status`, and `Assign` on ticket `"42"`), connecting through a same-origin authenticated session gateway (`/rpc`) that supplies the starter bearer token server-side. In your app, import `TicketSurface` and `ticketId` from your shared `ticket.ts` module.',
          code: `import { HistoryDefault, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { connect } from "@radiantops/motive-alchemy/client"
import { Effect, Fiber, Option, Queue, Schema, Stream } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
const Resume = Schema.TaggedStruct("Resume", {})
const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", { ticketId: Schema.NonEmptyString }) {
  static states = States.make(() => [Working, Paused, Resolved])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [on(Pause, Paused, ({ event }) => ({ reason: event.reason }))])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({ assignee: Schema.NonEmptyString, summary: Schema.NonEmptyString }),
) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket(input)],
  accepts: [Assign, Pause, Resume, Resolve],
})

const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)
const status = TicketChart.select(Query.map(Query.substate(Ticket), (phase) => phase._tag))

export const TicketSurface = View.make(TicketChart)
  .withView("banner", banner, {
    schema: Schema.Struct({ id: Schema.NonEmptyString, who: Schema.NonEmptyString }),
    error: Schema.Never,
  })
  .withView("status", status, {
    schema: Schema.Literals(["Working", "Paused", "Resolved"]),
    error: Schema.Never,
  })
  .withSend([Assign, Pause, Resume, Resolve])

export const ticketId = "42"

export interface TicketElements {
  readonly status: HTMLElement
  readonly error: HTMLElement
  readonly form: HTMLFormElement
  readonly input: HTMLInputElement
}

export interface PositionedValue<A> {
  readonly seq: number
  readonly value: Option.Option<A>
}

export function formatTicketStatus(
  banner: PositionedValue<{ readonly id: string; readonly who: string }>,
  status: PositionedValue<"Working" | "Paused" | "Resolved">,
): string {
  if (Option.isSome(status.value) && status.value.value !== "Working" && status.seq >= banner.seq) {
    return status.value.value
  }
  if (Option.isSome(banner.value)) {
    return "Assigned to " + banner.value.value.who
  }
  if (Option.isSome(status.value) && status.value.value === "Working" && banner.seq === status.seq) {
    return "Unassigned"
  }
  return "Loading"
}

export function mountTicketPage(
  elements: TicketElements,
  options?: { readonly target?: Parameters<typeof connect>[1]; readonly id?: string },
) {
  const target =
    options?.target ??
    (() => {
      const url = new URL("/rpc", location.origin)
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
      return url
    })()

  let bannerState: PositionedValue<{ readonly id: string; readonly who: string }> = {
    seq: -1,
    value: Option.none(),
  }
  let statusState: PositionedValue<"Working" | "Paused" | "Resolved"> = {
    seq: -1,
    value: Option.none(),
  }

  const paint = () => {
    elements.status.textContent = formatTicketStatus(bannerState, statusState)
  }

  const reportError = (error: unknown) =>
    Effect.sync(() => {
      elements.error.textContent =
        error instanceof Error && error.message ? error.message : String(error)
    })

  const program = Effect.gen(function* () {
    const clients = yield* connect([TicketSurface], target)
    const ticket = clients.Ticket(options?.id ?? ticketId)
    const submissions = yield* Queue.bounded<string>(16)

    yield* ticket.observe("banner", { positioned: true }).pipe(
      Stream.runForEach((frame) =>
        Effect.sync(() => {
          if (frame.position.seq < bannerState.seq) return
          bannerState = { seq: frame.position.seq, value: frame.value }
          paint()
        }),
      ),
      Effect.catch((error) => reportError(error)),
      Effect.forkScoped,
    )

    yield* ticket.observe("status", { positioned: true }).pipe(
      Stream.runForEach((frame) =>
        Effect.gen(function* () {
          if (frame.position.seq < statusState.seq) return
          statusState = { seq: frame.position.seq, value: frame.value }
          paint()
          if (
            Option.isSome(frame.value) &&
            frame.value.value === "Working" &&
            frame.position.seq > bannerState.seq
          ) {
            const latest = yield* ticket.read("banner", { after: frame.position, positioned: true })
            if (latest.position.seq >= bannerState.seq) {
              bannerState = { seq: latest.position.seq, value: latest.value }
              paint()
            }
          }
        }),
      ),
      Effect.catch((error) => reportError(error)),
      Effect.forkScoped,
    )

    yield* Effect.forever(
      Effect.gen(function* () {
        const assignee = yield* Queue.take(submissions)
        const ack = yield* ticket.send.Assign({ assignee })
        const latest = yield* ticket.read("banner", { after: ack.position, positioned: true })
        yield* Effect.sync(() => {
          elements.error.textContent = ""
          if (latest.position.seq >= bannerState.seq) {
            bannerState = { seq: latest.position.seq, value: latest.value }
            paint()
          }
        })
      }).pipe(Effect.catch((error) => reportError(error))),
    ).pipe(Effect.forkScoped)

    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault()
      const assignee = elements.input.value.trim()
      if (assignee) Queue.offerUnsafe(submissions, assignee)
    }

    elements.form.addEventListener("submit", onSubmit)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        elements.form.removeEventListener("submit", onSubmit)
      }),
    )
    return yield* Effect.never
  })

  const fiber = Effect.runFork(Effect.scoped(program))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}`,
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Select b and c`, then `Deliver old a`.",
      expected: "`Mounted` is `b, c`, `Original b` is `retained`, and `Last attempt` is `Stale`.",
      check: (s) =>
        valueOf(s, "Mounted") === "b, c" &&
        valueOf(s, "Original b") === "retained" &&
        valueOf(s, "Last attempt") === "Stale",
    },
  ],
})
