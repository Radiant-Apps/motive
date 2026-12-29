import { Simulator, type Frame } from "@radiantops/motive"
import { DateTime, Effect, Exit, Layer, Result, Scope } from "effect"
import * as flat from "./examples/flat.js"
import * as simple from "./examples/flatChart.js"
import * as review from "./examples/review.js"
import * as tree from "./examples/reviewChart.js"
import * as ticket from "./examples/ticket.js"
import { manualClock } from "./examples/timer.js"
import { clock, generation } from "./examples/checkpoint.js"
import { sources } from "./sources.js"

export const startTicket = (): Simulator.Simulator<typeof ticket.TicketChart> =>
  Effect.runSync(
    Simulator.make(ticket.TicketChart, {
      input: { ticketId: "42" },
      name: "42",
      timers: { SlaReminder: 300_000 },
    }),
  )

export function active(frame: Frame) {
  return frame.configuration.map((path) => path.split(".").at(-1) || frame.chartName)
}

// The ticket has just one timer. History preserves Assigned in both cases,
// so distinguish a completed advance from a reminder cancelled on exit.
export function reminder(run: ReturnType<typeof startTicket>) {
  if (run.snapshot.timers.length) return "Armed"
  const last = run.trace.findLast(
    (row) =>
      (row.op === "advance" && row.outcome === "Step") ||
      row.step?.plan.some((intent) => intent._tag === "Start"),
  )
  return last === undefined ? "Not armed" : last.op === "advance" ? "Fired" : "Cancelled"
}

function basic() {
  let left: Parameters<typeof flat.step>[0] = { _tag: "Unassigned" }
  let right = Effect.runSync(Simulator.make(simple.TicketChart))
  return {
    read: () => ({
      rung: 1 as const,
      left,
      frame: right.snapshot as Frame,
      plain: { "flat.ts": sources.flat },
      chart: { "flatChart.ts": sources.flatChart },
    }),
    send() {
      const command = simple.Assign.make({ assignee: "Ada" })
      left = flat.step(left, command)
      right = Result.getOrThrow(right.send(command))
      return Effect.void
    },
    close() {},
  }
}
function parallel() {
  let left: ReturnType<typeof review.step> = { _tag: "PendingPending" }
  let right = Effect.runSync(Simulator.make(tree.ReviewChart))
  return {
    read: () => ({
      rung: 3 as const,
      left,
      frame: right.snapshot as Frame,
      plain: { "review.ts": sources.review },
      chart: { "reviewChart.ts": sources.reviewChart },
      variants: Object.keys(review.Review.cases).length,
    }),
    send(event: string) {
      const command =
        event === "ApproveLegal"
          ? tree.ApproveLegal.make({})
          : event === "RejectEditorial"
            ? tree.RejectEditorial.make({})
            : event === "Pause"
              ? tree.Pause.make({})
              : tree.Resume.make({})
      left = review.step(left, command)
      right = Result.getOrThrow(right.send(command))
      return Effect.void
    },
    close() {},
  }
}
function timed() {
  const left = manualClock()
  let right = startTicket()
  return {
    read: () => ({
      rung: 2 as const,
      left: left.read().ticket,
      manual: left.read(),
      frame: right.snapshot as Frame,
      reminder: reminder(right),
      now: DateTime.toEpochMillis(right.now),
      restarted: false,
      plain: { "reducer.ts": sources.reducer, "timer.ts": sources.timer },
      chart: { "ticket.ts": sources.ticket },
    }),
    send(event: string) {
      if (event === "Advance5") {
        right = Result.getOrThrow(right.advance(300_000))
        return left.advance(300_000)
      }
      const command =
        event === "Assign"
          ? ticket.Assign.make({ assignee: "Ada" })
          : event === "Pause"
            ? ticket.Pause.make({ reason: "waiting" })
            : ticket.Resume.make({})
      left.send(command)
      right = Result.getOrThrow(right.send(command))
      return Effect.void
    },
    close: () => left.cancel(),
  }
}

function durable(indexedDB: IDBFactory) {
  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    const database = "motive-comparison-" + crypto.randomUUID()
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        indexedDB.deleteDatabase(database)
      }),
    )
    const time = yield* Layer.build(clock)
    let lifetime = yield* Scope.fork(scope)
    const boot = (first: boolean) =>
      generation(database, indexedDB, first).pipe(Scope.provide(lifetime), Effect.provide(time))
    let right = yield* boot(true)
    let current = yield* right.read.pipe(Effect.provide(time))
    let left = manualClock()
    let restarted = false
    return {
      read: () => ({
        rung: 4 as const,
        left: left.read().ticket,
        manual: left.read(),
        frame: current.frame,
        reminder: current.frame.timers.length
          ? "Armed"
          : active(current.frame).includes("Assigned")
            ? "Fired"
            : "Not armed",
        head: current.head,
        now: current.now,
        restarted,
        plain: { "reducer.ts": sources.reducer, "timer.ts": sources.timer },
        chart: { "ticket.ts": sources.ticket, "checkpoint.ts": sources.checkpoint },
      }),
      send: (event: string) =>
        Effect.gen(function* () {
          if (event === "Crash") {
            yield* Scope.close(lifetime, Exit.void)
            left.cancel()
            left = manualClock()
            lifetime = yield* Scope.fork(scope)
            right = yield* boot(false)
            current = yield* right.read
            restarted = true
          } else if (event === "Assign") {
            current = yield* right.assign
            left.send(ticket.Assign.make({ assignee: "Ada" }))
          } else {
            const ms = event === "Advance2" ? 120_000 : 180_000
            current = yield* right.advance(ms)
            yield* left.advance(ms)
          }
        }).pipe(Effect.provide(time)),
      close: () => left.cancel(),
    }
  })
}

export function growthBench(indexedDB?: IDBFactory) {
  type Pair =
    | ReturnType<typeof basic | typeof timed | typeof parallel>
    | Effect.Success<ReturnType<typeof durable>>
  let current: Pair = basic()
  let scope = Scope.makeUnsafe()
  const dispose = () =>
    Effect.sync(() => current.close()).pipe(Effect.andThen(Scope.close(scope, Exit.void)))
  return {
    read: () => current.read(),
    step: (event: string) =>
      Effect.gen(function* () {
        if (event === "Reset" || event.startsWith("Rung")) {
          const rung = event === "Reset" ? current.read().rung : Number(event.slice(4))
          yield* dispose()
          scope = Scope.makeUnsafe()
          current =
            rung === 4
              ? yield* Scope.provide(durable(indexedDB ?? globalThis.indexedDB), scope)
              : rung === 3
                ? parallel()
                : rung === 2
                  ? timed()
                  : basic()
        } else yield* current.send(event)
      }).pipe(Effect.timeout("8 seconds")),
    dispose,
  }
}
