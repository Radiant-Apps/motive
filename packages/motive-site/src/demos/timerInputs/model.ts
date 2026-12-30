import { Rules, Simulator, State, Statechart, States, Timer, Violation } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema, SchemaIssue } from "effect"
import { start, type Run } from "../../lessons/wave2b/trials.js"

const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})
const ChangeDelay = Schema.TaggedStruct("ChangeDelay", { milliseconds: Schema.Int })
const ChangeCutoff = Schema.TaggedStruct("ChangeCutoff", { cutoffAt: Schema.DateTimeUtc })
const ChangeAndRestart = Schema.TaggedStruct("ChangeAndRestart", { milliseconds: Schema.Int })

// Only the timer requires a positive delay. The rollback probe can therefore
// patch the state successfully before the timer constructor rejects zero.
const IdleDeadline = Timer.relative("IdleDeadline", {
  input: Schema.Struct({ milliseconds: Schema.Int.check(Schema.isGreaterThan(0)) }),
})
const Cutoff = Timer.absolute("Cutoff", { input: Schema.Struct({ cutoffAt: Schema.DateTimeUtc }) })

function cutoff(input: unknown) {
  if (!Schema.is(Cutoff.spec.input)(input)) throw new Error("Missing UTC cutoff")
  return input.cutoffAt
}

function relativeSession() {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session") {
    static states = States.make(() => [Waiting, Expired])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting", {
    milliseconds: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1200))),
  }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(IdleDeadline, ({ state }) => ({ milliseconds: state.milliseconds })),
      on(IdleDeadline.Done, Expired),
      on(ChangeDelay).update(Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
      on(RestartDeadline).restart(IdleDeadline),
      on(ChangeAndRestart)
        .update(Waiting, ({ event }) => ({ milliseconds: event.milliseconds }))
        .restart(IdleDeadline),
    ])
  }
  class Expired extends State.Atomic<Expired>()("Expired") {}
  const chart = Statechart.make(Session, { accepts: [ChangeDelay, RestartDeadline, ChangeAndRestart] })
  return { chart, Waiting }
}

function absoluteSession() {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session") {
    static states = States.make(() => [Waiting, Expired])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting", {
    cutoffAt: Schema.DateTimeUtc.pipe(
      Schema.withConstructorDefault(Effect.succeed(DateTime.makeUnsafe(1200))),
    ),
  }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(Cutoff, ({ state }) => ({ cutoffAt: state.cutoffAt })),
      on(Cutoff.Done, Expired),
      on(ChangeCutoff).update(Waiting, ({ event }) => ({ cutoffAt: event.cutoffAt })),
      on(RestartDeadline).restart(Cutoff),
      on(ChangeAndRestart)
        .update(Waiting, ({ event }) => ({ cutoffAt: DateTime.makeUnsafe(event.milliseconds) }))
        .restart(Cutoff),
    ])
  }
  class Expired extends State.Atomic<Expired>()("Expired") {}
  const chart = Statechart.make(Session, { accepts: [ChangeCutoff, RestartDeadline, ChangeAndRestart] })
  return { chart, Waiting }
}

const relative = relativeSession()
const absolute = absoluteSession()
export type Mode = "relative" | "absolute"

interface Call {
  readonly output: number | DateTime.Utc
  readonly receivedAt: number
  readonly seq: number
}

export class Bench {
  readonly mode: Mode
  readonly site: typeof IdleDeadline | typeof Cutoff
  readonly calls = new Map<string, Call>()
  run: Run
  draft = "1200"
  comparison?: { before: Reading; after: Reading }
  spent?: Reading

  constructor(mode: Mode = "relative") {
    this.mode = mode
    this.site = mode === "relative" ? IdleDeadline : Cutoff
    this.run = start(mode === "relative" ? relative.chart : absolute.chart, {
      [this.site.tag]: ({ input, meta, subject }) => {
        const output = Schema.is(IdleDeadline.spec.input)(input) ? input.milliseconds : cutoff(input)
        this.calls.set(subject.ref, { output, receivedAt: meta.receivedAt, seq: meta.seq })
        return output
      },
    })
  }

  get now() {
    return DateTime.toEpochMillis(this.run.now)
  }

  get valid() {
    const n = Number(this.draft)
    return Number.isInteger(n) && n > 0 && n <= 86400000
  }

  read() {
    const snapshot = this.run.snapshot
    const timer = snapshot.timers[0]
    if (!timer) return
    const call = this.calls.get(timer.ref)!
    const current =
      this.mode === "relative"
        ? Option.getOrThrow(snapshot.at(relative.Waiting)).milliseconds
        : DateTime.toEpochMillis(Option.getOrThrow(snapshot.at(absolute.Waiting)).cutoffAt)
    const captured = Schema.is(IdleDeadline.spec.input)(timer.input)
      ? timer.input.milliseconds
      : DateTime.toEpochMillis(cutoff(timer.input))
    return {
      current,
      captured,
      call,
      calls: this.calls.size,
      deadline: timer.deadline!,
      seq: snapshot.seq,
      ref: timer.ref,
      generation: timer.revision,
    }
  }

  dispatch(command: string) {
    const before = this.read()
    if (!before) return
    if (command.startsWith("draft:")) {
      this.draft = command.slice(6)
      return
    }
    if (command.startsWith("preset:")) {
      this.draft = command.slice(7)
      command = "change"
    }
    const milliseconds = Number(this.draft)
    switch (command) {
      case "change":
        if (!this.valid) return
        this.run = Result.getOrThrow(
          this.run.send(
            this.mode === "relative"
              ? ChangeDelay.make({ milliseconds })
              : ChangeCutoff.make({ cutoffAt: DateTime.makeUnsafe(milliseconds) }),
          ),
        )
        break
      case "both":
      case "restart":
        if (command === "both" && !this.valid) return
        this.run = Result.getOrThrow(
          this.run.send(
            command === "both" ? ChangeAndRestart.make({ milliseconds }) : RestartDeadline.make({}),
          ),
        )
        this.comparison = { before, after: this.read()! }
        break
      case "advance":
      case "deadline":
        this.run = Result.getOrThrow(
          this.run.advance(command === "advance" ? 400 : Math.max(0, before.deadline - this.now)),
        )
        if (!this.run.snapshot.timers.length) this.spent = before
        break
      case "fire":
        if (this.comparison)
          this.run = Result.getOrThrow(this.run.fireTimer(this.site, { ref: this.comparison.before.ref }))
        break
    }
  }
}
export type Reading = NonNullable<ReturnType<Bench["read"]>>

const DefaultedDeadline = Timer.relative("DefaultedDeadline", {
  input: Schema.Struct({
    milliseconds: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1200))),
    label: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("idle"))),
  }),
})

function defaultInput(override: boolean) {
  const rules = Rules.of<typeof Waiting>()
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [
      override ? arm(DefaultedDeadline, () => ({ label: "vip" })) : arm(DefaultedDeadline),
      on(DefaultedDeadline.Done),
    ])
  }
  const chart = Statechart.make(Waiting)
  const run = Effect.runSync(
    Simulator.make(chart, { timers: { DefaultedDeadline: ({ input }) => input.milliseconds } }),
  )
  return run.snapshot.timers[0]!.input
}

export const probes = {
  bare: "Bare arm",
  partial: "Partial override",
  invalid: "Delay of 0 ms",
  utc: "UTC for relative",
  duration: "Duration for absolute",
  negative: "Negative delay",
}
export type Probe = keyof typeof probes

export function probe(id: Probe) {
  if (id === "bare" || id === "partial")
    return {
      source: id === "bare" ? "arm(DefaultedDeadline)" : 'arm(DefaultedDeadline, () => ({ label: "vip" }))',
      result: JSON.stringify(defaultInput(id === "partial"), null, 2),
    }
  if (id === "invalid") {
    const bench = new Bench()
    const before = bench.read()!
    const change = bench.run.send(ChangeAndRestart.make({ milliseconds: 0 }))
    if (Result.isSuccess(change)) throw new Error("Expected the timer input to reject zero")
    const after = bench.read()!
    const error = change.failure
    const issue =
      error instanceof Violation &&
      error.context instanceof Error &&
      SchemaIssue.isIssue(error.context.cause)
        ? SchemaIssue.makeFormatterDefault()(error.context.cause)
        : error.message
    return {
      source: "ChangeAndRestart({ milliseconds: 0 })",
      result:
        change.failure._tag +
        " · seq " +
        before.seq +
        " → " +
        after.seq +
        "\nDeadline " +
        before.deadline +
        " ms → " +
        after.deadline +
        " ms\n" +
        issue,
    }
  }
  const result = Effect.runSync(
    Effect.result(
      id === "duration"
        ? Effect.asVoid(Simulator.make(absolute.chart, { timers: { Cutoff: 1200 } }))
        : Effect.asVoid(
            Simulator.make(relative.chart, {
              timers: { IdleDeadline: id === "utc" ? DateTime.makeUnsafe(1200) : -1 },
            }),
          ),
    ),
  )
  if (Result.isSuccess(result)) throw new Error("Expected deadline resolution to fail")
  return {
    source:
      id === "duration"
        ? "Cutoff: 1200"
        : id === "utc"
          ? "IdleDeadline: DateTime.makeUnsafe(1200)"
          : "IdleDeadline: -1",
    result: result.failure._tag,
  }
}
