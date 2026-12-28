import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import {
  Activity,
  Component,
  HistoryDefault,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  check,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { clock } from "./component-subscription.js"

const Edit = Schema.TaggedStruct("Edit", { value: Schema.Int })
const Show = Schema.TaggedStruct("Show", {})
const Switch = Schema.TaggedStruct("Switch", {})
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Pool = Resource.make("Pool", { key: Schema.Int, resource: Schema.Int }).attenuate({
  scope: Schema.Int,
  allows: ({ scope, claim }) => scope === claim.key,
  narrows: ({ parent, child }) => parent === child,
})
const Seats = Resource.make("Seats", { key: Schema.Int, resource: Schema.Int })
const Slot = Pool.slot("Slot")
const Hold = Activity.make("Hold", { input: Schema.Struct({ permit: Pool.Input }), success: Schema.Never })
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [
    invoke(Hold, () => ({ permit: Pool.acquire(22) })).using(Slot),
    on(Hold.Error),
  ])
}
const worker = Statechart.make(Worker)
const SearchField = Component.make(() => {
  class SearchField extends State.Atomic<SearchField>()("SearchField", {
    value: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(11))),
  }) {
    static rules = Rules.of<typeof SearchField>()(this, ({ provide, spawn }) => [
      provide(Pool, { capacity: 1 }),
      spawn(clock),
    ])
  }
  return SearchField
})
class Customers extends SearchField.as<Customers>()("Customers") {}
const current = Query.gen(function* () {
  return (yield* Customers).value
})
const optional = Query.map(Query.option(Customers), (field) => ({
  value: Option.isSome(field) ? field.value.value : -1,
}))
const Search = Activity.make("Search", { input: Schema.Int, success: Schema.Int, error: Schema.String })
const Again = Retry.make("Again", { input: Schema.Int })

const InviteDialog = Component.make(() => {
  const rules = Rules.of<typeof InviteDialog>()
  class InviteDialog extends State.Parallel<InviteDialog>()("InviteDialog", {
    remembered: zero,
    ping: zero,
    result: zero,
    host: zero,
  }) {
    static states = States.make(() => [Customers, Menu])
    static rules = rules(this, ({ on }) => [
      on(Edit).update(Customers, ({ event }) => ({ value: event.value })),
      on(Customers.children.Clock.emits.Ping).update(InviteDialog, ({ event }) => ({ ping: event.value })),
    ])
  }
  class Menu extends State.Compound<Menu>()("Menu") {
    static states = States.make(() => [Idle, Active, Last])
    static rules = rules(this, ({ on }) => [on(Show, Last)])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {}
  class Active extends State.Atomic<Active>()("Active", { value: Schema.Int }) {
    static rules = rules(this, ({ invoke, on, provide, spawn }) => [
      invoke(Search, current).retry(Again, () => current),
      on(Search.Done).update(InviteDialog, ({ event }) => ({ result: event.value })),
      on(Search.Error).update(InviteDialog, () => ({ result: -1 })),
      provide(Seats, { capacity: current }),
      spawn(worker).bind(worker.Slot, Customers.resources.Pool).attenuate(worker.Slot, current),
    ])
  }
  class Last extends State.DeepHistory()("Last") {
    static default = HistoryDefault.make(this, () => Active, optional).update(
      InviteDialog,
      Query.map(current, (value) => ({ remembered: value })),
    )
  }
  return InviteDialog
})
class Invite extends InviteDialog.as<Invite>()("Invite") {
  static rules = Rules.of<typeof Together>()(this, ({ on }) => [
    on(Show).update(
      Invite,
      Query.map(optional, ({ value }) => ({ host: value })),
    ),
  ])
}
class Together extends State.Parallel<Together>()("Together") {
  static states = States.make(() => [Customers, Invite])
}
class Either extends State.Compound<Either>()("Either") {
  static states = States.make(() => [Customers, Invite])
  static rules = Rules.of<typeof Either>()(this, ({ on }) => [on(Switch, Invite)])
}

// The page declares this bookmark. The same query is also used by the dialog.
class Form extends State.Compound<Form>()("Form", { value: zero }) {
  static states = States.make(() => [Closed, Open, Last])
  static rules = Rules.of<typeof Form>()(this, ({ on }) => [on(Show, Last)])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
class Open extends State.Atomic<Open>()("Open", { value: Schema.Int }) {}
class Last extends State.DeepHistory()("Last") {
  static default = HistoryDefault.make(this, () => Open, optional).update(Form, optional)
}
class Page extends State.Parallel<Page>()("Page") {
  static states = States.make(() => [Together, Form])
}
class Choice extends State.Parallel<Choice>()("Choice") {
  static states = States.make(() => [Either, Form])
}
const page = Statechart.make(Page, { accepts: [Edit, Show] })
const choice = Statechart.make(Choice, { accepts: [Edit, Show, Switch] })
const id = Statechart.id("visit")
const pool = Pool.toLayer(
  Pool.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)

/** Shut the durable engine down with a grant held and the second attempt in flight. */
export const visit = (either: boolean) =>
  Effect.gen(function* () {
    const chart = either ? choice : page
    const program = check(chart)
    const policies: number[] = []
    const retrying = yield* Deferred.make<void>()
    const held = yield* Deferred.make<number>()
    const proceed = yield* Deferred.make<void>()
    const activities = {
      Search: Search.of(({ subject, input }) =>
        Effect.gen(function* () {
          if (subject.attempt === 2) {
            yield* Deferred.succeed(retrying, undefined)
            yield* Deferred.await(proceed)
          }
          return subject.attempt < 3 ? yield* Effect.fail("retry") : input
        }),
      ),
    }
    const retries = {
      Again: ({ input }: { input: number }) => {
        policies.push(input)
        return Schedule.recurs(input === 22 ? 2 : 0)
      },
    }
    // Bind the client while the browser generation is still accepting declarations.
    const bind = Effect.gen(function* () {
      const client = (yield* chart.client)(id)
      const switchToInvite = either ? (yield* choice.client)(id).send.Switch() : Effect.void
      return { client, switchToInvite }
    })
    const Session = Context.Service<Effect.Success<typeof bind>>("visit")
    const install = Layer.mergeAll(
      Layer.effect(Session, bind),
      clock.toLayer(),
      worker.toLayer({
        activities: {
          Hold: ({ input }) => Effect.andThen(Deferred.succeed(held, input.permit), Effect.never),
        },
      }),
      either
        ? choice.toLayer({ activities, retries }).pipe(Layer.provide(pool))
        : page.toLayer({ activities, retries }).pipe(Layer.provide(pool)),
    )
    const grants = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { providers } = yield* engine.resourceLedger(chart.name, id)
      const requests = (site: object) =>
        providers.find((p) => p.mount === program.locate(site))?.ledger.entries
      expect(requests(Invite.Customers.resources.Pool)).toMatchObject([{ key: 22, status: "Granted" }])
      if (!either) expect(requests(Customers.resources.Pool)).toEqual([])
      return providers.find((p) => p.mount === program.locate(Invite.Menu.Active.resources.Seats))!.ledger
        .capacity
    })
    const start = Effect.gen(function* () {
      const { client, switchToInvite } = yield* Session
      yield* client.start()
      yield* switchToInvite
      yield* client.send.Edit({ value: 22 })
      yield* client.send.Show()
      const frame = yield* client.snapshot
      expect(Option.getOrThrow(frame.at(Invite.Menu.Active)).value).toBe(22)
      expect(Option.getOrThrow(frame.at(Invite)).remembered).toBe(22)
      expect(Option.getOrThrow(frame.at(Open)).value).toBe(either ? -1 : 11)
      expect(Option.getOrThrow(frame.at(Form)).value).toBe(either ? -1 : 11)
      expect(Option.getOrThrow(frame.at(Invite)).host).toBe(either ? -1 : 11)
      expect(frame.activities[0]?.retryInput).toBe(22)
      yield* Deferred.await(retrying)
      expect(policies).toEqual([22])
      expect(yield* Deferred.await(held)).toBe(22)
      expect(yield* grants).toBe(22)
      yield* client.send.Edit({ value: 33 })
      expect(yield* grants).toBe(33)
    })
    const finish = (restarted: boolean) =>
      Effect.gen(function* () {
        const { client } = yield* Session
        expect(yield* grants).toBe(33)
        yield* Deferred.succeed(proceed, undefined)
        const own = yield* client.child(Invite.Customers.children.Clock)
        const direct = yield* client.childOption(Customers.children.Clock)
        expect(Option.isSome(direct)).toBe(!either)
        if (Option.isSome(direct)) {
          expect(direct.value.id).not.toBe(own.id)
          yield* direct.value.send.Tick({ value: 11 })
        }
        yield* own.send.Tick({ value: 22 })
        const read = Effect.map(client.snapshot, (frame) => Option.getOrThrow(frame.at(Invite)))
        expect(
          yield* read.pipe(
            Effect.repeat({
              schedule: Schedule.spaced("20 millis"),
              times: 200,
              until: (s) => s.ping === 22 && s.result !== 0,
            }),
          ),
        ).toMatchObject({ ping: 22, result: 22, remembered: 22 })
        expect(policies).toEqual(restarted ? [22, 22] : [22])
        expect(yield* grants).toBe(33)
      })
    return { install, start, finish }
  })
