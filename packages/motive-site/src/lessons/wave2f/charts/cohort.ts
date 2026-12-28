import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Select = Schema.TaggedStruct("Select", { keys: Schema.Array(Schema.String) })
export const Watch = Activity.make("Watch", {
  input: Schema.String,
  success: Schema.Void,
})
export const Watches = Watch.each("Watches")
const rules = Rules.of<typeof Inbox>()
export class Inbox extends State.Atomic<Inbox>()("Inbox", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["a", "b"]))),
}) {
  static rules = rules(this, ({ on, invoke }) => [
    invoke(Watches, ({ state }) => new Map(state.keys.map((key) => [key, key]))),
    on(Select).update(Inbox, ({ event }) => ({ keys: event.keys })),
    on(Watches.Settled),
    on(Watches.Empty),
  ])
}
export const InboxChart = Statechart.make(Inbox, { accepts: [Select] })
