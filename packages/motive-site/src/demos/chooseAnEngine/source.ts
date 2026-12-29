export const threadSource = `
import { Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { PrimaryKey, Schema } from "effect"

export class Post extends Schema.TaggedClass<Post, { readonly brand: unique symbol }>()("Post", {
  request: Schema.String,
  body: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}
export const PostUnkeyed = Schema.TaggedStruct("PostUnkeyed", { body: Schema.String })
export const IndexMessage = Schema.TaggedStruct("IndexMessage", { body: Schema.String })
export const Escalate = Timer.relative("Escalate")
const rules = Rules.of<typeof Thread>()

export class Thread extends State.Compound<Thread>()("Thread", {
  messages: Schema.Array(Schema.String),
}) {
  static states = States.make(() => [Empty, Waiting, Escalated])
  static rules = rules(this, ({ on }) => [
    on([Post, PostUnkeyed])
      .update(Thread, ({ state, event }) => ({ messages: [...state.messages, event.body] }))
      .emit(IndexMessage, ({ event }) => ({ body: event.body })),
  ])
}
class Empty extends State.Atomic<Empty>()("Empty") {
  static rules = rules(this, ({ always }) => [
    always(Waiting).when(
      Query.gen(function* () {
        return (yield* Thread).messages.length > 0
      }),
    ),
  ])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(Escalate), on(Escalate.Done, Escalated)])
}
class Escalated extends State.Atomic<Escalated>()("Escalated") {}

export const ThreadChart = Statechart.make(Thread, {
  input: Schema.Void,
  init: () => [new Thread({ messages: [] })],
  accepts: [Post, PostUnkeyed],
})
`.trim()
