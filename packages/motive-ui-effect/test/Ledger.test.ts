import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { layer, play, TestHost } from "@radiantops/motive-ui-effect/testing"

const Credits = Resource.make("Credits", { key: Schema.String, resource: Schema.Int })
const Reserve = Credits.as("Reserve")
const Tenant = Credits.slot("Tenant")
const Run = Activity.make("Run", {
  input: Schema.Struct({ amount: Credits.Input }),
  success: Schema.Int,
})
const offer = Rules.of<typeof Bank>()
class Bank extends State.Atomic<Bank>()("Bank") {
  static rules = offer(this, ({ provide }) => [provide(Credits), provide(Reserve)])
}
const bank = Statechart.make(Bank)
const account = bank.resource(Credits)
const borrow = Rules.of<typeof Borrower>()
class Borrower extends State.Atomic<Borrower>()("Borrower") {
  static rules = borrow(this, ({ invoke, on }) => [
    invoke(Run, () => ({ amount: Credits.acquire("credit") })).using(Tenant),
    on(Run.Done),
    on(Run.Error),
  ])
}
const borrower = Statechart.make(Borrower)
const operations = Credits.toLayer(
  Credits.of({
    acquire: () => Effect.succeed(1),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)

it.effect("shares live provider ledgers per registry even when the chart sequence stays fixed", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    let opened = 0
    let closed = 0
    const measured: Engine.StatechartEngine["Service"] = {
      ...engine,
      observeLedger: (name, id) =>
        Stream.suspend(() => {
          opened++
          return engine.observeLedger(name, id).pipe(Stream.ensuring(Effect.sync(() => closed++)))
        }),
    }
    yield* bank
      .register(undefined, { access: [account.authorize({ input: () => true })] })
      .pipe(Effect.provide(operations))
    const pool = Statechart.id("bank")
    const provider = (yield* Effect.provideService(bank.client, Engine.StatechartEngine, measured))(pool)
    yield* provider.start()
    const before = yield* provider.snapshot
    yield* borrower.register(
      { activities: { Run: () => Effect.never } },
      { slots: { Tenant: account.instance(pool) } },
    )
    const member = (yield* borrower.client)(Statechart.id("member"))
    const source = fromClient(provider)
    const Balances = ChartUI.view({
      name: "Balances",
      chart: source,
      reads: {
        account: source.observe(account.ledger),
        reserve: fromClient(provider).observe(bank.resource(Reserve).ledger),
      },
      view: (h) =>
        h.p.children(
          Object.values(h.reads)
            .map((read) =>
              ChartUI.render(read, {
                initial: () => "Loading",
                failure: () => "Error",
                absent: () => "Absent",
                present: (ledger) => String(ledger.requests.length),
              }),
            )
            .join("/"),
        ),
    })
    const mount = Effect.gen(function* () {
      const ui = yield* play(Balances, {})
      yield* TestHost.settle
      return ui
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ui = yield* mount
        expect(ui.root.text()).toBe("0/0")
        expect(opened).toBe(1)
        yield* member.start()
        yield* TestHost.settle
        expect(ui.root.text()).toBe("1/0")
        yield* Effect.scoped(mount).pipe(Effect.provide(Layer.fresh(AtomRegistry.layer)))
        yield* TestHost.settle
        expect([opened, closed]).toEqual([2, 1])
        yield* member.interrupt
        yield* TestHost.settle
        expect(ui.root.text()).toBe("0/0")
        expect((yield* provider.snapshot).seq).toBe(before.seq)
      }),
    )
    yield* TestHost.settle
    expect([opened, closed]).toEqual([2, 2])
  }).pipe(Effect.provide(Engine.layerMemory.pipe(Layer.provideMerge(layer)))),
)
