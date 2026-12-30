import { Activity, Resource, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Exit, Schema } from "effect"
import ts from "typescript-ts6"
import { describe, expect, it } from "vitest"
import { checkTypeChecks, diagnose } from "../scripts/type-checks.ts"
import { typeChecks, underlined } from "../src/data/typeChecks.js"
import { serialize } from "../src/lessons/wave2d/serialize.js"

describe("the three type errors on the homepage", () => {
  it("quotes TypeScript exactly, and quotes nothing when the mistake is gone", () => {
    const { sound, mistakes } = checkTypeChecks(typeChecks)
    expect(sound.found).toEqual([])
    expect(mistakes.map(({ id, found }) => [id, found.length])).toEqual([
      ["read", 1],
      ["enter", 1],
      ["finish", 1],
    ])
    // "Inside Live or Muted, the room is always a string."
    const checker = sound.program.getTypeChecker()
    const selections: string[] = []
    ts.forEachChild(sound.source, (node) => {
      if (!ts.isVariableStatement(node)) return
      for (const { name } of node.declarationList.declarations)
        if (name.getText().startsWith("shown"))
          selections.push(checker.typeToString(checker.getTypeAtLocation(name)))
    })
    expect(selections).toHaveLength(2)
    for (const selection of selections) expect(selection).toContain("Selection<typeof Call, string, ")
  }, 60_000)

  it.each([
    ["law", { ...typeChecks.read, law: 'Problem<"RoomIsPrivate", "Idle">' }],
    ["underline", { ...typeChecks.read, broken: typeChecks.read.broken.replace("(«room»)", "(room«»)") }],
    ["repair", { ...typeChecks.read, fixed: underlined(typeChecks.read.broken).code }],
  ])(
    "refuses to build a page with an invented %s",
    (_, read) => {
      expect(() => checkTypeChecks({ ...typeChecks, read })).toThrow("The homepage misquotes TypeScript")
    },
    60_000,
  )
})

const secret = "sk_test_never_saved"
const Stripe = Resource.make("Stripe", {
  key: Schema.String,
  resource: Schema.Struct({ token: Schema.String }),
})
const Charge = Activity.make("Charge", {
  input: Schema.Struct({ account: Stripe.Input }),
  success: Schema.Void,
})
const Cancel = Schema.TaggedStruct("Cancel", {})
const claim = () => ({ account: Stripe.acquire("stripe-prod") })

const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Charging, Paid, Stopped])
  static rules = rules(this, ({ provide }) => [provide(Stripe)])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge, claim),
    on(Charge.Done, Paid),
    on(Charge.Error, Stopped),
    on(Cancel, Stopped),
  ])
}
class Paid extends State.Atomic<Paid>()("Paid") {}
class Stopped extends State.Atomic<Stopped>()("Stopped") {}
const OrderChart = Statechart.make(Order, { accepts: [Cancel] })

// The same work with nobody to provide for it, alone and then under a parent that does.
const open = Rules.of<typeof Terminal>()
class Terminal extends State.Atomic<Terminal>()("Terminal") {
  static rules = open(this, ({ invoke, on }) => [invoke(Charge, claim), on(Charge.Done), on(Charge.Error)])
}
const TerminalChart = Statechart.make(Terminal)
const shop = Rules.of<typeof Shop>()
class Shop extends State.Atomic<Shop>()("Shop") {
  static rules = shop(this, ({ provide, spawn }) => [provide(Stripe), spawn(TerminalChart)])
}
const ShopChart = Statechart.make(Shop)

/** `settled` completes once the step that ended the Activity has been committed. */
const provider = (calls: string[], settled: Deferred.Deferred<void>) =>
  Stripe.toLayer(
    Stripe.of({
      acquire: ({ key }) =>
        Effect.sync(() => {
          calls.push("open " + key)
          return { token: secret }
        }),
      release: ({ key, exit }) =>
        Effect.sync(() => {
          calls.push("close " + key + " " + (Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag))
        }),
      releaseGrant: () => Effect.asVoid(Deferred.succeed(settled, undefined)),
    }),
  )

describe("what the homepage says about secrets", () => {
  it.each([
    ["the Activity ends", "Paid", "Success"],
    ["its state exits", "Stopped", "Interrupted"],
  ] as const)("saves only the key, and closes the token when %s", async (_, state, exit) => {
    const calls: string[] = []
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Deferred.make<string>()
        const resume = yield* Deferred.make<void>()
        const settled = yield* Deferred.make<void>()
        yield* OrderChart.register({
          activities: {
            Charge: ({ input }) =>
              Deferred.succeed(running, input.account.token).pipe(Effect.andThen(Deferred.await(resume))),
          },
        }).pipe(Effect.provide(provider(calls, settled)))
        const order = (yield* OrderChart.client)(Statechart.id("order-1"))
        yield* order.start()
        const seen = yield* Deferred.await(running)
        const during = yield* order.snapshot
        expect(calls).toEqual(["open stripe-prod"])
        if (state === "Paid") yield* Deferred.succeed(resume, undefined)
        else yield* order.send.Cancel()
        yield* Deferred.await(settled)
        const after = yield* order.snapshot
        return { seen, during, after }
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped),
    )
    expect(result.seen).toBe(secret)
    expect(calls).toEqual(["open stripe-prod", "close stripe-prod " + exit])
    expect(result.during.activities[0]!.input).toMatchObject({ account: { key: "stripe-prod" } })
    expect(serialize(result.during)).toContain('"stripe-prod"')
    for (const frame of [result.during, result.after]) expect(serialize(frame)).not.toContain(secret)
    expect(JSON.stringify(result.after.states)).toContain(state)
  })

  it("refuses to start a machine nobody provides for, and lets a parent provide for its child", async () => {
    const calls: string[] = []
    expect(TerminalChart.resourceRequirements).toMatchObject([{ direction: "Input", reason: "Unresolved" }])
    expect(ShopChart.resourceRequirements).toEqual([])
    await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Deferred.make<void>()
        const settled = yield* Deferred.make<void>()
        const activities = {
          Charge: () =>
            Effect.sync(() => calls.push("ran")).pipe(
              Effect.andThen(Deferred.succeed(running, undefined)),
              Effect.asVoid,
            ),
        }
        yield* TerminalChart.register({ activities })
        const alone = (yield* TerminalChart.client)(Statechart.id("alone"))
        expect((yield* Effect.flip(alone.start()))._tag).toBe("ResourceRequirementsNotClosed")
        expect(calls).toEqual([])
        yield* ShopChart.register().pipe(Effect.provide(provider(calls, settled)))
        yield* (yield* ShopChart.client)(Statechart.id("shop")).start()
        yield* Deferred.await(running)
        expect(calls.slice(0, 2)).toEqual(["open stripe-prod", "ran"])
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped),
    )
  })

  it("stops a forgotten provider Layer and an inactive provider at the compiler", () => {
    const program = (layer: string, home: string) => `import {
  Activity, Resource, Rules, State, Statechart, StatechartEngine, States,
} from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
const Stripe = Resource.make("Stripe", {
  key: Schema.String,
  resource: Schema.Struct({ token: Schema.String }),
})
const Charge = Activity.make("Charge", {
  input: Schema.Struct({ account: Stripe.Input }),
  success: Schema.Void,
})
const Account = Stripe.slot("Account")
const Main = Stripe.as("Main")
const till = Rules.of<typeof Till>()
class Till extends State.Atomic<Till>()("Till") {
  static rules = till(this, ({ invoke, on }) => [
    invoke(Charge, () => ({ account: Stripe.acquire("stripe-prod") })).using(Account),
    on(Charge.Done),
    on(Charge.Error),
  ])
}
const TillChart = Statechart.make(Till)
const rules = Rules.of<typeof Shop>()
class Shop extends State.Compound<Shop>()("Shop") {
  static states = States.make(() => [Open, Shut])
  ${home === "Shop" ? "static rules = rules(this, ({ provide }) => [provide(Main)])" : ""}
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ spawn }) => [spawn(TillChart).bind(TillChart.Account, Main)])
}
class Shut extends State.Atomic<Shut>()("Shut") {
  ${home === "Shut" ? "static rules = rules(this, ({ provide }) => [provide(Main)])" : ""}
}
const ShopChart = Statechart.make(Shop)
export const StripeLive = Stripe.toLayer({
  acquire: () => Effect.succeed({ token: "from the vault" }),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
const Live = ShopChart.toLayer().pipe(${layer}Layer.provideMerge(StatechartEngine.layerMemory))
export const running = Effect.runPromise(Effect.scoped(Layer.build(Live)))
`
    expect(diagnose("shop.ts", program("Layer.provide(StripeLive), ", "Shop")).found).toEqual([])
    const [forgotten, ...others] = diagnose("shop.ts", program("", "Shop")).found
    expect(others).toEqual([])
    expect(forgotten!.message).toMatch(/is not assignable to parameter of type 'Effect<.*, never>'/u)
    expect(forgotten!.message).toContain("Stripe")
    const [inactive, ...rest] = diagnose("shop.ts", program("Layer.provide(StripeLive), ", "Shut")).found
    expect(rest).toEqual([])
    expect(inactive!.message).toContain('Problem<"BoundProviderMustBeActive", "Main">')
  }, 60_000)
})
