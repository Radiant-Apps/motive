import { expect, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import {
  Activity,
  check,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { Kernel } from "@radiantops/motive/driver"
import { waitFor } from "./contract.js"

const Classes = Resource.ServiceClass.make(["urgent", "normal"])
const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })
const Read = Activity.make("Read", { input: Schema.Struct({ file: File.Input }), success: Schema.String })
const Query = Schema.Struct({ path: Schema.String, permits: Schema.Int, serviceClass: Classes.schema })
const Worker = Statechart.contract({
  name: "Reader",
  input: Query,
  resources: [File.Input],
  output: Schema.Never,
  error: Schema.Never,
})
const rules = Rules.of<typeof Reader>()
class Reader extends State.Atomic<Reader>()("Reader", {
  query: Query,
  seen: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { query } }) => ({
      file: File.acquire(query.path, { permits: query.permits, serviceClass: query.serviceClass }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ seen: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ seen: event.error.reason })),
  ])
}
const reader = Worker.make(Reader, { init: ({ input }) => [new Reader({ query: input })] })
const Gateway = Statechart.contract({
  name: "Middle",
  resources: [File.Input],
  input: Limit,
  output: Schema.Never,
  error: Schema.Never,
})
const base = { path: "a/project/yes/doc", permits: 1, serviceClass: "normal" } as const
const jobs = Worker.each("Jobs")
const branch = Rules.of<typeof Middle>()
class Middle extends State.Atomic<Middle>()("Middle", { scope: Limit }) {
  static rules = branch(this, ({ spawn }) => [
    spawn(jobs, () => ({
      yes: base,
      path: { ...base, path: "a/private" },
      permits: { ...base, path: "a/project/permits/doc", permits: 2 },
      tier: { ...base, path: "a/project/tier/doc", serviceClass: "urgent" as const },
    })).attenuate(File, ({ state, member }) => ({
      ...state.scope,
      prefix: state.scope.prefix + member.key + "/",
    })),
  ])
}
const middle = Gateway.make(Middle, { init: ({ input }) => [new Middle({ scope: input })] })
const child = { prefix: "a/project/", max: 1, tier: "normal" } as const
const outer = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = outer(this, ({ provide, spawn }) => [
    provide(File, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(Gateway, () => child).attenuate(File, { prefix: "a/", max: 2, tier: "normal" }),
  ])
}
const owner = Statechart.make(Owner)
it("requires each further delegation to narrow every dimension of the scope", () => {
  const parent = Kernel.boot(check(owner))
  const bindings = parent.snapshot.children[0]!.bindings!
  const p = check(middle)
  for (const value of [
    { ...child, prefix: "b/" },
    { ...child, max: 3 },
    { ...child, tier: "urgent" },
  ]) {
    expect(() => Kernel.boot(p, value, { book: parent.book, delegations: bindings })).toThrow(
      "ResourceScopeMustNarrow",
    )
  }
  const next = Kernel.boot(p, child, { book: parent.book, delegations: bindings })
  expect(next.snapshot.children).toHaveLength(4)
  for (const m of next.snapshot.children)
    expect(Object.values(m.bindings!)[0]).toMatchObject({
      scope: { ...child, prefix: "a/project/" + m.key + "/" },
    })
})

it.effect("passes key, permits and service class through attenuation before granting", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const calls: unknown[] = []
    yield* reader.register({ activities: { Read: ({ input }) => Effect.succeed(input.file) } })
    yield* middle.register()
    yield* owner.register().pipe(
      Effect.provide(
        File.toLayer(
          File.of({
            acquire: ({ key, permits, serviceClass }) =>
              Effect.sync(() => {
                calls.push([key, permits, serviceClass])
                return "ok"
              }),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
    const c = (yield* owner.client)(Statechart.id("owner"))
    yield* c.start()
    const g = yield* c.child(Gateway)
    for (const key of ["yes", "path", "permits", "tier"]) {
      const w = yield* g.child(jobs, key)
      const frame = yield* waitFor(
        engine,
        reader.name,
        w.id,
        (s) => Option.getOrThrow(s.at(Reader)).seen !== undefined,
      )
      expect(Option.getOrThrow(frame.at(Reader)).seen).toBe(key === "yes" ? "ok" : "Unauthorized")
    }
    expect(calls).toEqual([["a/project/yes/doc", 1, "normal"]])
    expect((yield* engine.resourceLedger(owner.name, c.id)).providers[0]!.ledger.entries).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it("rejects a damaged delegation before using even an inactive, forwarded requirement", () => {
  const parent = Kernel.boot(check(owner))
  const [key, binding] = Object.entries(parent.snapshot.children[0]!.bindings!)[0]!
  for (const broken of [{ provider: binding.provider }, { ...binding, scope: {} }])
    expect(() =>
      Kernel.boot(check(middle), child, { book: parent.book, delegations: { [key]: broken } }),
    ).toThrow("ChildInputMustBeAttenuated")
})

for (const count of [0, 2]) {
  it("rejects " + count + " child scopes when closing the dynamic parent", () => {
    const r = Rules.of<typeof Dynamic>()
    class Dynamic extends State.Atomic<Dynamic>()("Dynamic") {
      static rules = r(this, ({ provide, spawn }) => {
        const edge = spawn(Worker, () => base).attenuate(File, child)
        // A dynamic declaration need not have passed the fluent type check.
        const scopes = Reflect.get(Reflect.get(edge, "mounted"), "attenuation")
        if (count === 0) scopes.pop()
        else scopes.push(scopes[0])
        return [provide(File, { discipline: Resource.Discipline.strictPriority }), edge]
      })
    }
    expect(() => {
      Statechart.make(Dynamic)
    }).toThrow(/ChildInputMustBeAttenuated.*File/)
  })
}

it("local access to the same provider needs no delegation", () => {
  const r = Rules.of<typeof Local>()
  class Local extends State.Atomic<Local>()("Local") {
    static rules = r(this, ({ provide, invoke, on }) => [
      provide(File, { discipline: Resource.Discipline.strictPriority }),
      invoke(Read, () => ({ file: File.acquire("local", { serviceClass: "normal" }) })),
      on(Read.Done),
      on(Read.Error),
    ])
  }
  const decision = Kernel.boot(check(Statechart.make(Local)))
  expect(decision.snapshot.activities[0]?.claims).toMatchObject([{ key: "local" }])
})
