import type { PlaygroundExample } from "../../contracts.js"
import { DynamicWatchersExplorable } from "../../demos/RecipesExplorables.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { InboxChart } from "./charts/cohort.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "recipes/overview",
  title: "Recipes",
  pageLayout: "hub",
  examplePrefix: "recipes",
  deck: "Working Motive patterns you can run or copy today: live dynamic watchers, exhaustive virtual-timer checks, cross-root Resource pools, browser-to-server RPC pages, and standalone starters.",
  summary:
    "Job-oriented index of Motive recipes, starters, and copyable 0.1.3 modules for Watch.each reconciliation, ModelCheck with input and timers, cross-root Resource contention, and browser clients behind a session gateway.",
  keywords: ["cohort", "watchers", "recipe", "job", "starters"],
  symbols: ["Watch.each", "ModelCheck.verify", "Resource.wait", "Node.serveGateway"],
  diagnostics: ["Stale"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "jobs",
      heading: "Pick the recipe for your job",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with the job in front of you. The first four recipes below run right in the browser or clone as standalone apps; the last three are self-contained `0.1.3` TypeScript modules you can copy directly into a project and run with Node 24.12+.",
        },
        {
          _tag: "Table",
          headers: ["Job", "What it proves", "Open or run"],
          rows: [
            [
              "[Watch a changing key set without restarting unchanged work](/docs/recipes/overview#dynamic-watchers)",
              "`Watch.each` cancels removed `a`, keeps `b` running under its original ref, starts `c`, and rejects a late `a` reply as `Stale`.",
              "[Try live below](/docs/recipes/overview#dynamic-watchers), [Playground](/playground?example=recipes-01), [Dynamic Families](/docs/multiplicity/dynamic-families)",
            ],
            [
              "[Share a durable ticket across browser tabs](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench)",
              "`SharedWorker` and IndexedDB keep one ticket and its 15-minute timer alive across tabs and reloads while simulation forks leave the live head untouched.",
              "[Live Workbench](/workbench?scenario=ticket), [Starter setup](/docs/recipes/build-a-machine#starters), [Browser Engine Host](/playground?example=engines-03)",
            ],
            [
              "[Serve an authenticated ticket over WebSocket RPC](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy)",
              "Node with SQLite or PostgreSQL serves `banner` and `status` Views, rejects missing or bad bearer tokens with `AccessDenied`, and isolates member and inspector secrets.",
              "[Starter setup](/docs/recipes/build-a-machine#starters), [Alchemy Host](/playground?example=alchemy-host), [Deployment](/docs/deployment/overview#standalone-starters)",
            ],
            [
              "[Keep drafts and server state alive across Back navigation](/docs/recipes/nested-routing#three-lifetimes)",
              "Pressing `Back` keeps a `ChartUI.view` draft alive, interrupts a route-scoped `ChartUI.mounted` draft, and leaves the server `TicketChart` in `Assigned`.",
              "[Nested Routing](/docs/recipes/nested-routing#three-lifetimes), [Effect UI & ChartUI](/docs/effect-ui/overview#lifetime)",
            ],
            [
              "[Verify required input and virtual retry timers](/docs/recipes/overview#modelcheck-input-and-timers)",
              '`ModelCheck.verify` with `simulator.input`, `simulator.timers`, and `timers: "advance"` proves bounded retries settle without deadlocks or infinite loops.',
              "[Copy module below](/docs/recipes/overview#modelcheck-input-and-timers), [Model Checking](/docs/run-and-observe/model-checking), [Virtual Time](/docs/run-and-observe/virtual-time)",
            ],
            [
              "[Throttle independent root state machines behind one pool](/docs/recipes/overview#cross-root-shared-pool)",
              "Two separate `Job` roots compete for a `capacity: 1` `PoolChart` via `Pools.authorize`, `Pools.instance`, and `Resource.wait` without sharing a parent.",
              "[Copy module below](/docs/recipes/overview#cross-root-shared-pool), [Providers & Closure](/docs/resource-boundaries/providers-and-requirement-closure), [Contention & Capacity](/docs/capacity-and-settlement/contention-and-weighted-capacity)",
            ],
            [
              "[Pair a browser page with a Motive server](/docs/recipes/overview#browser-page-with-server)",
              "Browser code imports only `@radiantops/motive-alchemy/client`, connects through same-origin `/rpc` via `Node.serveGateway`, reconciles `banner` and `status` by sequence, and cleans up on unmount.",
              "[Copy module below](/docs/recipes/overview#browser-page-with-server), [Browser Sessions](/docs/deployment/overview#browser-sessions), [Views & RPC](/docs/views-and-rpc/overview#receipt-floor)",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Looking for a wider tour before copying code? Open the [Example Gallery](/docs/recipes/build-a-machine) for nine interactive previews and fifteen curated examples across Playground and Workbench, or jump straight to [Operations](/docs/operations/overview) and [Migrations](/docs/versioning-and-migrations/migrations) when you are triaging or upgrading live instances. To run either standalone starter locally, copy its directory (including `.gitignore`) out of the repository and follow [Clone and run the two standalone starters](/docs/recipes/build-a-machine#starters).",
        },
      ],
    },
    {
      id: "dynamic-watchers",
      heading: "Reconcile a dynamic watcher set with Watch.each",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose an inbox lets the user change which threads they are watching (`["a", "b"]` to `["b", "c"]`). Tearing down the whole state to remount watchers would cancel `b` and drop its live stream even though `b` never left the selection. Mount a dynamic family with `Watch.each("Watches")` and project `state.keys` into a `Map`: on each `Select`, Motive diffs by key, cancels `a`, keeps `b` running under its original incarnation ref, and starts `c`.',
        },
        {
          _tag: "Paragraph",
          text: "Try it directly below. Click **Select b and c** to watch `Original b` stay `retained` while `a` disappears and `c` starts. Then click **Deliver old a** to simulate an in-flight completion arriving late from the cancelled watcher; its ref no longer matches any mounted occurrence, so the simulator rejects it as `Stale` without changing state.",
        },
        DynamicWatchersExplorable,
        {
          _tag: "Code",
          filename: "recipe-dynamic-watchers.ts",
          language: "ts",
          expand: true,
          code: sources.cohort,
        },
        {
          _tag: "Paragraph",
          text: "Open the full interactive program in the [Playground](/playground?example=recipes-01), or read [Dynamic Families with .each](/docs/multiplicity/dynamic-families#how-reconciliation-runs) and [Keys and Incarnation Identity](/docs/multiplicity/keys-and-incarnation-identity) for member lifecycle channels (`MemberAdded`, `MemberRemoved`, `Settled`, `Empty`), `.restart()`, and `.cancel()`.",
        },
      ],
    },
    {
      id: "modelcheck-input-and-timers",
      heading: "Check required input and virtual timers with ModelCheck.verify",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Unit tests check the paths you remember to script. When a state machine declares required `input` and retries through a `Timer`, pass `simulator: { input, timers }` and `timers: "advance"` to `ModelCheck.verify`. Motive explores every branch of `Push` (both `Exit.void` and `Exit.fail("Transient")`), advances the virtual clock to each due `RetryDelay` deadline, and proves two properties across the entire reachable graph: zero deadlocks, and every path eventually reaches `Done` or `Error`.',
        },
        {
          _tag: "Code",
          filename: "recipe-modelcheck-timers.ts",
          language: "ts",
          caption:
            "Proves a deployment with at most two retries either reaches Deployed or Exhausted with zero deadlocks.",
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
        {
          _tag: "Paragraph",
          text: "Save the module as `recipe-modelcheck-timers.ts` in a project with `@radiantops/motive@0.1.3` and `effect@4.2.1`, then execute `verifyDeploy` synchronously in Node or inside a Vitest test:",
        },
        {
          _tag: "Code",
          language: "bash",
          expand: true,
          code: `node --experimental-strip-types -e '
import { Effect } from "effect"
import { verifyDeploy } from "./recipe-modelcheck-timers.ts"
const report = Effect.runSync(verifyDeploy)
console.log({ status: report.status, reached: report.reachability.reached })
'`,
        },
        {
          _tag: "Paragraph",
          text: 'The run prints `status: "Passed"` with `Waiting`, `Deployed`, and `Exhausted` in `reached`. If you forget to increment `attempts` (for example, changing `target.attempts + 1` to `target.attempts + 0`), `verifyDeploy` fails with `ModelCheckFailure` containing the shortest repeat-forever counterexample trace. See [Model Checking](/docs/run-and-observe/model-checking) and [Virtual Time](/docs/run-and-observe/virtual-time) for bounds, tie-breaking, and open Resource slots.',
        },
      ],
    },
    {
      id: "cross-root-shared-pool",
      heading: "Share one finite Resource pool across independent roots",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'You do not need a single parent state machine just to enforce a shared concurrency limit. Here `PoolChart` owns a `capacity: 1` `SharedPool` provider and authorizes callers from `Job` roots through `Pools.authorize`. Each independent `JobChart` root binds its `WorkerPool` slot to `Pools.instance(Statechart.id("pool-1"))` and marks its claim with `Permit.Input.pipe(Resource.wait)`, so `job-2` queues on the pool ledger until `job-1` releases its grant instead of failing immediately with `Busy`.',
        },
        {
          _tag: "Code",
          filename: "recipe-cross-root-pool.ts",
          language: "ts",
          caption:
            "Two independent Job roots contend for one permit on PoolChart. job-2 waits on Pools.ledger until job-1 finishes and releases its grant.",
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
        {
          _tag: "Paragraph",
          text: "Run `runContention` inside an Effect scope so `StatechartEngine.layerMemory` shuts down cleanly when both roots finish:",
        },
        {
          _tag: "Code",
          language: "bash",
          expand: true,
          code: `node --experimental-strip-types -e '
import { Effect } from "effect"
import { runContention } from "./recipe-cross-root-pool.ts"
console.log(await Effect.runPromise(runContention.pipe(Effect.scoped)))
'`,
        },
        {
          _tag: "Paragraph",
          text: 'The output is `{ events: ["acquire:job-1", "release:job-1", "acquire:job-2", "release:job-2"], outcomes: ["Done", "Done"] }`. This snippet uses `StatechartEngine.layerMemory` for local execution; swap in SQL Cluster or Browser storage and the waiting queue persists across restarts. See [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) for slot binding and authorization rules, and [Contention and Weighted Capacity](/docs/capacity-and-settlement/contention-and-weighted-capacity) for priority and weighted fair scheduling.',
        },
      ],
    },
    {
      id: "browser-page-with-server",
      heading: "Connect a browser page to a Motive server behind a session gateway",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep browser bundles free of `node:*` imports and upstream bearer tokens. In a real app, share `TicketSurface` and `ticketId` from one neutral module (matching `starters/ticket-alchemy/src/ticket.ts`) and import only `@radiantops/motive-alchemy/client` on the page. Because `starters/ticket-alchemy/src/server.ts` requires a server-side `TICKET_TOKEN` bearer credential (`policy.ts`), put a same-origin session gateway (`Node.serveGateway` from `@radiantops/motive-alchemy/node`, or a Cloudflare gateway) in front of the server: the browser sends only its session cookie, and the gateway attaches `Authorization: Bearer <token>` upstream.",
        },
        {
          _tag: "Paragraph",
          text: "The module below is self-contained so you can copy and bundle it directly. It opens one scoped `/rpc` WebSocket connection per page, tracks positioned `banner` and `status` frames by sequence so a delayed frame from one view cannot overwrite newer state from the other, reads `banner` at `{ after: ack.position, positioned: true }` after every `Assign` send, surfaces stream or send errors in the UI, and returns an unmount function that interrupts the root fiber and removes the DOM listener.",
        },
        {
          _tag: "Code",
          filename: "recipe-browser-server-page.ts",
          language: "ts",
          caption:
            "Browser-safe page client matching starters/ticket-alchemy. Connects to same-origin /rpc, reconciles positioned views by sequence, and interrupts cleanly on unmount.",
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
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Start the server:",
              detail:
                "Run `starters/ticket-alchemy` locally (`pnpm start` on `127.0.0.1:3000` with `TICKET_TOKEN` and `INSPECT_TOKEN` set; see [Starter setup](/docs/recipes/build-a-machine#starters)).",
            },
            {
              lead: "Put a session gateway in front:",
              detail:
                'Serve `/rpc` on your browser origin with `Node.serveGateway` from `@radiantops/motive-alchemy/node`, validating the session cookie in `authenticateSession` and returning `{ headers: { authorization: "Bearer " + token } }` (see [Authenticate browser sessions](/docs/deployment/overview#browser-sessions) for the full gateway listing).',
            },
            {
              lead: "Mount and tear down on the page:",
              detail:
                "Call `const unmount = mountTicketPage({ status, error, form, input })` with your DOM elements, and call `await unmount()` when leaving the view. If you are building components with `@radiantops/motive-ui-effect`, wrap the remote handle with `fromView` and render it with `ChartUI.view` instead of wiring DOM listeners manually (see [Effect UI & ChartUI](/docs/effect-ui/overview#lifetime) and [Nested Routing](/docs/recipes/nested-routing#wiring-the-routes)).",
            },
          ],
        },
      ],
    },
  ],
})

const example: PlaygroundExample = {
  id: "recipes-01",
  lessonId: lesson.id,
  title: "Recipes · Reconcile a dynamic watcher set without restarting unchanged keys",
  summary: lesson.summary,
  filename: "recipes.ts",
  mode: "browser",
  chart: InboxChart,
  sourceCode: sources.cohort,
}

export const recipes: PublishedLesson = {
  lesson,
  examples: [{ ...example, summary: playgroundSummary(example) }],
}
