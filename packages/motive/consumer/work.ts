import { Activity, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { worker } from "@radiantops/motive-proof-cases/Failures"
import { Effect, Schema } from "effect"
import { expectTypeOf } from "expect-type"

const Fault = Schema.Struct({ _tag: Schema.Literals(["Offline", "Declined"]), code: Schema.Int })
const Charge = Activity.make("Charge", { success: Schema.Never, error: Fault })
const Code = Schema.TaggedStruct("Code", { code: Schema.Int })
class Network extends Schema.Class<Network, { readonly brand: unique symbol }>("Network")({
  _tag: Schema.Literals(["Offline", "Timeout"]),
  delay: Schema.Int,
}) {
  seconds() {
    return this.delay / 1000
  }
}
const Closed = Schema.TaggedStruct("Closed", { reason: Schema.String })
const Report = Activity.make("Report", { success: Schema.Union([Network, Closed]) })
const matchRules = Rules.of<typeof Billing>()
class Billing extends State.Atomic<Billing>()("Billing") {}
declare const choice: "Offline" | "Timeout"
matchRules(Billing, ({ on }) => [
  on(Report.Done, ({ match }) =>
    match.tag(choice).orElse((then) =>
      then.emit(Code, ({ event }) => {
        // @ts-expect-error Only one of the two network errors was matched.
        const _closed: "Closed" = event.value._tag
        return { code: event.value._tag === "Closed" ? event.value.reason.length : event.value.delay }
      }),
    ),
  ),
  on(Report.Done, ({ match }) =>
    match.tag([choice, "Closed"]).orElse((then) =>
      then.emit(Code, ({ event }) => {
        expectTypeOf(event.value._tag).toEqualTypeOf<"Offline" | "Timeout">()
        return { code: event.value.seconds() }
      }),
    ),
  ),
  on(Charge.Error, ({ match }) =>
    match
      .tag("Declined", (then) =>
        then.emit(Code, ({ event }) => {
          expectTypeOf(event.error._tag).toEqualTypeOf<"Declined">()
          // @ts-expect-error The selected error is a struct.
          const _text: string = event.error
          // @ts-expect-error A matching tag cannot eliminate this payload.
          const _n: never = event.error
          return { code: event.error.code }
        }),
      )
      .when(({ event }) => {
        expectTypeOf(event.error._tag).toEqualTypeOf<"Offline">()
        return event.error.code > 0
      })
      .orElse((then) =>
        then.emit(Code, ({ event }) => {
          expectTypeOf(event.error._tag).toEqualTypeOf<"Offline">()
          return { code: event.error.code }
        }),
      ),
  ),
  on(Charge.Error, ({ match }) =>
    match
      .tag(["Offline", "Declined"], (then) => then.emit(Code, ({ event }) => ({ code: event.error.code })))
      .exhaustive(),
  ),
  on(Report.Done, ({ match }) =>
    match
      .tag("Timeout", (then) => then.emit(Code, ({ event }) => ({ code: event.value.seconds() })))
      .tag("Closed", (then) => then.emit(Code, ({ event }) => ({ code: event.value.reason.length })))
      .orElse((then) =>
        then.emit(Code, ({ event }) => {
          expectTypeOf(event.value._tag).toEqualTypeOf<"Offline">()
          return { code: event.value.seconds() }
        }),
      ),
  ),
])

const Backoff = Retry.make("Backoff")
const Shared = Retry.make("Shared")
const Other = Retry.make("Other")
declare const flag: boolean
const Hold = Resource.make("Hold", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", { success: Schema.Never, error: Schema.String })
const Load = Activity.make("Load", { success: Schema.Never, error: Schema.Int, input: Hold.Input })
const Copy = Save.as("Copy")
const Backup = Save.as("Backup")
const Count = Activity.make("Count", { success: Schema.Never, error: Schema.Int })
const retryRules = Rules.of<typeof Sync>()
class Sync extends State.Atomic<Sync>()("Sync") {
  static rules = retryRules(this, ({ invoke, spawn, on, provide }) => [
    provide(Hold),
    invoke(Save).retry(Backoff),
    invoke(Load, () => Hold.acquire("one")),
    spawn(worker),
    invoke(Copy).retry(Shared),
    invoke(Backup).retry(Other),
    invoke(Count).retry(flag ? Shared : Other),
    on([Save.Error, Load.Error, worker.Error, Copy.Error, Backup.Error, Count.Error]),
  ])
}
Statechart.make(Sync).toLayer({
  activities: { Save: () => Effect.never, Load: () => Effect.never, Count: () => Effect.never },
  retries: {
    Backoff: ({ error }) => {
      expectTypeOf(error).toEqualTypeOf<string>()
      expectTypeOf<Extract<typeof error, number | object>>().toBeNever()
      return { times: error.length }
    },
    Shared: ({ error }) => {
      expectTypeOf(error).toEqualTypeOf<string | number>()
      // @ts-expect-error Count may select Shared and fail with a number.
      error.toUpperCase()
      return { times: 1 }
    },
    Other: ({ error }) => {
      expectTypeOf(error).toEqualTypeOf<string | number>()
      // @ts-expect-error Count may select Other and fail with a number.
      error.toUpperCase()
      return { times: 1 }
    },
  },
})

const Names = Schema.Array(Schema.String)
const Undo = Activity.make("Undo", { input: Names, success: Schema.Never })
const Pair = Activity.make("Pair", {
  input: Schema.Tuple([Schema.String, Schema.Int]),
  success: Schema.Never,
})
const Changed = Schema.TaggedStruct("Changed", { names: Names })
const Finish = Schema.TaggedStruct("Finish", {})
const names = () => ["east"].map((x) => x)
const pair: [string, number] = ["east", 1]
const listRules = Rules.of<typeof List>()
class List extends State.Compound<List>()("List") {
  static states = States.make(() => [Editing, Saved])
}
class Editing extends State.Atomic<Editing>()("Editing", { names: Names }) {
  static rules = listRules(this, ({ invoke, on }) => [
    invoke(Undo, names),
    invoke(Pair, () => pair),
    on(Finish, Saved, names).emit(Changed, () => ({ names: names() })),
  ])
}
class Saved extends State.Done<Saved>()("Saved", Names) {}
new Editing({ names: names() })
const extra = () => ({ names: names(), unexpected: true })
declare function hybrid(): { names: string[] } | ReturnType<typeof extra>
listRules(Editing, ({ on, invoke }) => [
  invoke(Undo, () => Object.assign(names(), { "0": "west" })),
  // @ts-expect-error An explicit index can contradict the array's element type.
  invoke(Undo, () => Object.assign(["ok"], { "0": true })),
  // @ts-expect-error A numeric property writes the same index as its string spelling.
  invoke(Undo, () => Object.assign(["ok"], { 0: true })),
  // @ts-expect-error A mutable field does not permit excess keys on the event.
  on(Finish).emit(Changed, extra),
  // @ts-expect-error Every possible return must have only the declared fields.
  on(Finish).emit(Changed, hybrid),
  // @ts-expect-error Only array methods and indices are implicit.
  invoke(Undo, () => Object.assign(names(), { unexpected: true })),
  // @ts-expect-error An untyped producer cannot establish the element type.
  invoke(Undo, () => JSON.parse("[]")),
])
