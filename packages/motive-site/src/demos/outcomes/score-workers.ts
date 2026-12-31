import { Activity, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const RestartAlpha = Schema.TaggedStruct("RestartAlpha", {})
export const Score = Activity.make("Score", {
  success: Schema.Int.check(Schema.isGreaterThan(0)),
  error: Schema.String,
})
export const Workers = Score.each("Workers")
export const Missing = Score.as("Missing")

const rules = Rules.of<typeof Board>()
export class Board extends State.Atomic<Board>()("Board", {
  roster: Schema.Array(Schema.String),
  scores: Schema.Record(Schema.String, Schema.Int),
  errors: Schema.Record(Schema.String, Schema.String),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Score),
    on(Score.Done),
    on(Score.Error),
    invoke(Workers, ({ state }) => state.roster),
    on(RestartAlpha).restart(Workers, "alpha"),
    on(Workers.MemberDone).update(Board, ({ state, event }) => ({
      scores: { ...state.scores, [event.key]: event.value },
    })),
    on(Workers.MemberError).update(Board, ({ state, event }) => ({
      errors: { ...state.errors, [event.key]: event.error },
    })),
  ])
}

export const BoardChart = Statechart.make(Board, {
  input: Schema.Array(Schema.String),
  init: ({ input }) => [new Board({ roster: input, scores: {}, errors: {} })],
  accepts: RestartAlpha,
})
export const start = Simulator.make(BoardChart, { input: ["alpha", "beta"] })

export const compare = Effect.gen(function* () {
  const sim = yield* start
  const ref = sim.snapshot.activities.find((m) => m.key === "alpha")!.ref
  const ambiguous = sim.resolve(Workers, 10)
  const invalid = sim.resolve(Workers, -1, { key: "alpha", ref })
  const next = Result.getOrThrow(sim.send(RestartAlpha.make({})))
  const stale = next.resolve(Workers, -1, { key: "alpha", ref })
  const scored = Result.getOrThrow(next.resolve(Workers, 42, { key: "alpha" }))
  const beta = scored.resolve(Workers, 10)
  return { ambiguous, invalid, stale, scored, beta }
})
