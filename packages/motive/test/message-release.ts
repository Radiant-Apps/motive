import { Effect, Logger, Option, Schema } from "effect"
import { Activity, Migration, Rules, State, Statechart, States } from "@radiantops/motive"

export const one = { release: "1", build: "app-1" }
export const two = { release: "2", build: "app-2" }
export function warnings(build: string) {
  const messages: string[] = []
  const log = Logger.make(({ logLevel, message }) => {
    if (logLevel === "Warn" && String(message).includes(build)) messages.push(String(message))
  })
  return { messages, logger: Logger.layer([log]) }
}
export const version = (current: Migration.Release, ...readsMessagesFrom: Migration.Release[]) => ({
  lineage: {
    ...current,
    readsMessagesFrom,
  },
})

const Begin = Schema.TaggedStruct("Begin", {})
const Confirm = Schema.TaggedStruct("Confirm", {})
const Checked = Schema.TaggedStruct("Checked", {})
export const Poke = Schema.TaggedStruct("Poke", {})
export const Submit = Schema.TaggedStruct("Submit", {})
export const Stop = Schema.TaggedStruct("Stop", {})

const childRules = Rules.of<typeof Review>()
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Idle, Ready, Approved])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = childRules(this, ({ on }) => [on(Begin, Ready)])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = childRules(this, ({ on }) => [on(Confirm, Approved).emit(Checked)])
}
class Approved extends State.Done<Approved>()("Approved") {}
export const child = Statechart.make(Review, { accepts: [Begin, Confirm] })

export const Loop = Activity.make("Loop", { success: Schema.Void })
const oldRules = Rules.of<typeof Before>()
class Before extends State.Atomic<Before>()("Review", {
  pings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = oldRules(this, ({ invoke, on }) => [
    invoke(Loop),
    on(Loop.Done),
    on(Loop.Error),
    on(Begin).update(Before, ({ target }) => ({ pings: target.pings + 1 })),
  ])
}
export const before = Statechart.make(Before, { accepts: [Begin] })
export const upgradeChild = Migration.make({
  from: before,
  to: child,
  migrationId: "review-two",
  rejection: Schema.Never,
  migrate: (s) =>
    child.restore({
      _tag: "Running",
      configuration: [new Review(), new Ready()],
      dispositions: [Migration.cancel(Option.getOrThrow(s.activity(Loop)))],
    }),
})

class RequiresInput extends State.Atomic<RequiresInput>()("Review") {}
export const requiresInput = Statechart.make(RequiresInput, {
  input: Schema.String,
  init: () => [new RequiresInput()],
})

const incompatibleRules = Rules.of<typeof Changed>()
class Changed extends State.Compound<Changed>()("Review") {
  static states = States.make(() => [Pending, Different])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = incompatibleRules(this, ({ on }) => [on(Begin), on(Confirm, Different, () => 42)])
}
class Different extends State.Done<Different>()("Different", Schema.Int) {}
export const changed = Statechart.make(Changed, { accepts: [Begin, Confirm] })

const orderRules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Checking, Finished])
}
class Checking extends State.Atomic<Checking>()("Checking", {
  checked: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = orderRules(this, ({ spawn, on }) => [
    spawn(child),
    on(Poke).send(child.events.Begin),
    on(Submit).send(child.events.Begin).send(child.events.Confirm),
    on(Stop, Finished, () => false),
    on(child.emits.Checked).update(Checking, () => ({ checked: true })),
    on(child.Done, Finished, ({ state }) => state.checked),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.Boolean) {}
export const parent = Statechart.make(Order, { accepts: [Poke, Submit, Stop] })
export const order = { chartName: parent.name, instanceId: "order" }
export const upgrade = Migration.make({
  from: parent,
  to: parent,
  migrationId: "order-two",
  rejection: Schema.Never,
  migrate: (s) =>
    parent.restore({
      _tag: "Running",
      configuration: [new Order(), new Checking()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(child)), child)],
    }),
})
