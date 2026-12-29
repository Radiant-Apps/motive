import { Activity, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

export const Recheck = Schema.TaggedStruct("Recheck", {})
const entries = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const orderId = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42")))

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})

function checkingChart(reenter: boolean) {
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review", {
    entries,
    lastCode: Schema.Option(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
  }) {
    static states = States.make(() => [Checking])
  }
  class Checking extends State.Atomic<Checking>()("Checking", { orderId }) {
    static rules = rules(this, ({ entry, invoke, on }) => [
      entry().update(Review, ({ target }) => ({ entries: target.entries + 1 })),
      invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
      reenter
        ? on(ReviewOrder.Done, Checking)
            .reenter()
            .update(Review, ({ event }) => ({
              lastCode: Option.some(event.value.approvalCode),
            }))
        : on(ReviewOrder.Done).update(Review, ({ event }) => ({
            lastCode: Option.some(event.value.approvalCode),
          })),
      on(Recheck, Checking).reenter(),
    ])
  }
  return { chart: Statechart.make(Review, { accepts: [Recheck] }), Review, Checking }
}

const rules = Rules.of<typeof Review>()
class Review extends State.Compound<Review>()("Review", { entries }) {
  static states = States.make(() => [Checking, Accepted])
}
class Checking extends State.Atomic<Checking>()("Checking", { orderId }) {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().update(Review, ({ target }) => ({ entries: target.entries + 1 })),
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted, ({ event }) => ({
      approvalCode: event.value.approvalCode,
    })),
    on(Recheck, Checking).reenter(),
  ])
}
class Accepted extends State.Atomic<Accepted>()("Accepted", { approvalCode: Schema.String }) {}
const transition = { chart: Statechart.make(Review, { accepts: [Recheck] }), Review, Checking }

const definitions = {
  targetless: checkingChart(false),
  transition,
  reenter: checkingChart(true),
}
export type DoneMode = (typeof modes)[number]
export const modes = ["targetless", "transition", "reenter"] as const
export function chartFor(mode: DoneMode): Statechart.AnyStatechart {
  return definitions[mode].chart
}

function start(mode: DoneMode) {
  return Effect.runSync(Simulator.make(chartFor(mode), { name: mode }))
}
interface Cursor {
  readonly run: ReturnType<typeof start>
  readonly lastAction: "boot" | "resolve" | "recheck" | "replay"
  readonly resolveCount: number
  readonly retiredRef?: string
  readonly previousSeq?: number
}
export interface ActivityDone {
  readonly mode: DoneMode
  readonly cursors: Readonly<Record<DoneMode, Cursor>>
}
function fresh(mode: DoneMode): Cursor {
  return { run: start(mode), lastAction: "boot", resolveCount: 0 }
}
export function startActivityDone(): ActivityDone {
  return {
    mode: "targetless",
    cursors: {
      targetless: fresh("targetless"),
      transition: fresh("transition"),
      reenter: fresh("reenter"),
    },
  }
}

export function stepActivityDone(state: ActivityDone, command: string): ActivityDone {
  const { mode, cursors } = state
  if (command === "targetless" || command === "transition" || command === "reenter")
    return { mode: command, cursors }
  const cursor = cursors[mode]
  const { run, resolveCount, retiredRef } = cursor
  const { snapshot } = run
  const live = snapshot.activities[0]
  const replace = (next: Cursor) => ({ mode, cursors: { ...cursors, [mode]: next } })
  const previousSeq = snapshot.seq
  switch (command) {
    case "reset":
      return replace(fresh(mode))
    case "resolve":
      if (!live) return state
      return replace({
        lastAction: command,
        previousSeq,
        resolveCount: resolveCount + 1,
        retiredRef: live.ref,
        run: Result.getOrThrow(run.resolve(ReviewOrder, { approvalCode: "ok-" + (resolveCount + 1) })),
      })
    case "recheck":
      if (Option.isNone(snapshot.at(definitions[mode].Checking))) return state
      return replace({
        ...cursor,
        lastAction: command,
        previousSeq,
        ...(live && { retiredRef: live.ref }),
        run: Result.getOrThrow(run.send(Recheck.make({}))),
      })
    case "replay":
      if (!retiredRef) return state
      return replace({
        ...cursor,
        lastAction: command,
        previousSeq,
        run: Result.getOrThrow(run.resolve(ReviewOrder, { approvalCode: "stale" }, { ref: retiredRef })),
      })
    default:
      return state
  }
}

export function coordinates(ref: string) {
  const parts: unknown = JSON.parse(ref)
  return Array.isArray(parts) && parts[0] === "Ref/v1" ? "seq " + parts[5] + " · ord " + parts[7] : ref
}

export function viewActivityDone({ mode, cursors }: ActivityDone) {
  const {
    run: { snapshot, trace },
    lastAction,
    retiredRef,
    previousSeq,
    resolveCount,
  } = cursors[mode]
  const review = Option.getOrThrow(snapshot.at(definitions[mode].Review))
  const checking = Option.isSome(snapshot.at(definitions[mode].Checking))
  const approvalCode =
    mode === "transition"
      ? Option.getOrUndefined(snapshot.at(Accepted))?.approvalCode
      : Option.getOrUndefined(Option.getOrThrow(snapshot.at(definitions[mode].Review)).lastCode)
  return {
    lastAction,
    seq: snapshot.seq,
    previousSeq,
    checking,
    entries: review.entries,
    approvalCode,
    path: [review._tag, ...snapshot.configuration.slice(1)].join(" → "),
    live: snapshot.activities[0],
    retiredRef,
    last: trace.at(-1)!,
    nextCode: "ok-" + (resolveCount + 1),
  }
}
