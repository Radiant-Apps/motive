import { Activity, Resource, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Exit, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
const DraftUnavailable = Schema.TaggedStruct("DraftUnavailable", { key: Schema.String })
export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: DraftUnavailable,
})
const DraftFiles = DraftFile.as("DraftFiles")
export const ReadDraft = Activity.make("ReadDraft", {
  input: Schema.Struct({ draft: DraftFile.Input }),
  success: Schema.Struct({ characters: Schema.Int }),
})
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Reading, Counted, Closed, Unavailable])
  static rules = rules(this, ({ provide }) => [provide(DraftFiles)])
}
export class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReadDraft, () => ({ draft: DraftFile.acquire("draft-42") })),
    on(ReadDraft.Done, Counted, ({ event }) => event.value.characters),
    on(ReadDraft.Error, Unavailable),
    on(Cancel, Closed),
  ])
}
export class Counted extends State.Done<Counted>()("Counted", Schema.Int) {}
export class Closed extends State.Atomic<Closed>()("Closed") {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable") {}

export const chart = Statechart.make(Editor, { accepts: [Cancel] })
export const requirements = chart.resourceRequirements

// The provider owns the text. The chart holds only its key.
export type DraftCall =
  | { readonly _tag: "acquire" }
  | {
      readonly _tag: "release"
      readonly characters: number
      readonly exit: "Success" | "Failure" | "Interrupted"
    }
  | {
      readonly _tag: "releaseGrant"
      readonly disposition: Resource.Disposition
      readonly commit: Resource.Commit
    }

export function draftHooks(files: ReadonlyMap<string, string>, record: (call: DraftCall) => void) {
  return DraftFile.of({
    acquire: ({ key }) =>
      Effect.suspend(() => {
        record({ _tag: "acquire" })
        const text = files.get(key)
        return text === undefined ? Effect.fail(DraftUnavailable.make({ key })) : Effect.succeed({ text })
      }),
    release: ({ value, exit }) =>
      Effect.sync(() =>
        record({
          _tag: "release",
          characters: value.text.length,
          exit: Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag,
        }),
      ),
    releaseGrant: ({ disposition, commit }) =>
      Effect.sync(() => record({ _tag: "releaseGrant", disposition, commit })),
  })
}
export function draftProvider(files: ReadonlyMap<string, string>, record: (call: DraftCall) => void) {
  return DraftFile.toLayer(draftHooks(files, record))
}
export function count(draft: { readonly text: string }) {
  return Effect.succeed({ characters: draft.text.length })
}

// Run with Effect.runPromise(makeDraftProgram(Effect.succeed("cancel"), console.log)).
// The decision runs only once ReadDraft holds the acquired value.
export function makeDraftProgram(
  decide: Effect.Effect<"complete" | "cancel">,
  record: (call: DraftCall) => void,
) {
  return Effect.gen(function* () {
    const reading = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const released = yield* Deferred.make<void>()
    const settled = yield* Deferred.make<void>()
    const files = new Map([["draft-42", "One short draft"]])
    const provider = draftProvider(files, (call) => {
      record(call)
      if (call._tag === "release") Deferred.doneUnsafe(released, Effect.void)
      if (call._tag === "releaseGrant") Deferred.doneUnsafe(settled, Effect.void)
    })
    yield* chart
      .register({
        activities: {
          ReadDraft: ({ input }) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(reading, undefined)
              yield* Deferred.await(resume)
              return yield* count(input.draft)
            }),
        },
      })
      .pipe(Effect.provide(provider))

    const editor = (yield* chart.client)(Statechart.id("editor"))
    yield* editor.start()
    yield* Deferred.await(reading)
    if ((yield* decide) === "cancel") yield* editor.send.Cancel()
    else yield* Deferred.succeed(resume, undefined)
    yield* Deferred.await(released)
    yield* Deferred.await(settled)
    return yield* editor.snapshot
  }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped)
}
