// Generated from charts by wave2d.test.ts --update.
export const overview01 = `import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", { key: Schema.NonEmptyString })
export const Cancel = Schema.TaggedStruct("Cancel", {})

const Receipt = Schema.Struct({ revision: Schema.NonEmptyString })
export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
}).pipe(Resource.eraseOnAcknowledged(Receipt))

export const Transcript = Resource.make("Transcript", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ encryptedBlob: Schema.String }),
  resource: Schema.Struct({ body: Schema.String }),
})

export const AppendMessage = Activity.make("AppendMessage", {
  input: Schema.Struct({ submission: Submission.Input }),
  success: Schema.Struct({ head: Transcript.Output }),
})

const rules = Rules.of<typeof Thread>()

export class Thread extends State.Compound<Thread>()("Thread", {
  head: Schema.optionalKey(Schema.NonEmptyString),
}) {
  static states = States.make(() => [Idle, Appending])
  static rules = rules(this, ({ provide }) => [
    provide(Submission),
    provide(Transcript),
  ])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Appending, ({ event }) => ({ submission: event.key })),
  ])
}

export class Appending extends State.Atomic<Appending>()("Appending", {
  submission: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(AppendMessage, ({ state }) => ({
      submission: Submission.acquire(state.submission),
    })),
    on(AppendMessage.Done, Idle)
      .update(Thread, ({ event }) => ({ head: event.value.head }))
      .acknowledge(Submission, ({ state, event }) => ({
        key: state.submission,
        evidence: { revision: event.value.head },
      })),
    on(AppendMessage.Error, Idle),
    on(Cancel, Idle),
  ])
}

export const ThreadChart = Statechart.make(Thread, { accepts: [Submit, Cancel] })`
