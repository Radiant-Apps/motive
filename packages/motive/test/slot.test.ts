import { createHash } from "node:crypto"
import { Migration } from "@radiantops/motive"
import { Identity, Delivery } from "@radiantops/motive/driver"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  check,
} from "@radiantops/motive"

const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.Int })
const Near = Cache.as("Near")
const Far = Cache.as("Far")
const Read = Activity.make("Read", { input: Schema.Struct({ value: Cache.Input }), success: Schema.Never })
const cache = Cache.toLayer(
  Cache.of({
    acquire: () => Effect.succeed(42),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
const input = () => ({ value: Cache.acquire("one") })
const Token = Cache.slot("Token")
const Alias = Cache.slot("Alias")
const work = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = work(this, ({ invoke, on }) => [invoke(Read, input).using(Token), on(Read.Error)])
}
const worker = Statechart.make(Worker)
const Reader = worker.as("Reader")
const forward = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = forward(this, ({ spawn }) => [spawn(Reader).bind(Reader.Token, Alias)])
}
const relay = Statechart.make(Relay)
const own = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = own(this, ({ spawn, provide }) => [
    provide(Near),
    provide(Far),
    spawn(relay).bind(relay.Alias, Near),
  ])
}
const host = Statechart.make(Host)

it("names the providers and the open slots of a chart in its manifest", () => {
  const provider = check(host).manifest
  const ids = provider.mounts.filter((m) => m.kind === "Provider").map((m) => m.id)
  expect(ids).toHaveLength(2)
  expect(provider.slots).toEqual([])
  expect(check(worker).manifest.slots).toEqual(["Token"])
  expect(check(relay).manifest.slots).toEqual(["Alias"])

  // A release can give a contract version to any of its providers, and only to those.
  const versioned = (manifest: Migration.Manifest, ...names: string[]) =>
    Migration.versioned(manifest, {
      release: "1",
      build: "a",
      providers: Object.fromEntries(names.map((name) => [name, "alpha"])),
    }).lineage.providers
  expect(versioned(provider, ids[1]!)).toEqual({ [ids[1]!]: "alpha" })
  expect(versioned(provider, ...ids)).toEqual({ [ids[0]!]: "alpha", [ids[1]!]: "alpha" })
  expect(() => versioned(provider, ids[0]!, "Near")).toThrow(
    `UnknownProvider ("Near", the chart provides ${ids.join(", ")})`,
  )
  expect(() => versioned(check(worker).manifest, "Token")).toThrow(
    'UnknownProvider ("Token", the chart provides nothing)',
  )
})

it.effect(
  "an inferred slot can cross a named child and a forwarding slot to select one concrete provider",
  () =>
    Effect.gen(function* () {
      expect(Reader.Token).toBe(Token)
      expect(relay.Alias).toBe(Alias)
      expect(worker.spec.slots[0]!.resources[0]).toBe(Cache.Input)
      expect(relay.resourceRequirements).toMatchObject([
        { slot: "Alias", reason: "Unresolved", direction: "Input" },
      ])
      expect(check(host).requirements).toEqual([])
      expect(check(relay).requirements).toHaveLength(1)
      const received = yield* Deferred.make<number>()
      yield* worker.register({
        activities: {
          Read: ({ input }) => Effect.andThen(Deferred.succeed(received, input.value), Effect.never),
        },
      })
      yield* relay.register()
      yield* host.register().pipe(Effect.provide(cache))
      const c = (yield* host.client)(Statechart.id("one"))
      yield* c.start()
      expect(yield* Deferred.await(received)).toBe(42)
      const e = yield* Engine.StatechartEngine
      const middle = yield* c.child(relay)
      const nested = yield* middle.child(Reader)
      for (const child of [middle, nested]) {
        const chart = child === middle ? relay.name : worker.name
        expect(child.id).toMatch(/^child-[a-f0-9]{64}$/)
        expect((yield* Effect.flip(e.start(chart, child.id)))._tag).toBe("InvalidStatechartIdentity")
        expect((yield* Effect.flip(e.interrupt(chart, child.id)))._tag).toBe("InvalidStatechartIdentity")
        expect((yield* child.snapshot)._tag).toBe("Running")
      }
      const { providers } = yield* e.resourceLedger(host.name, c.id)
      expect(providers.map((p) => p.ledger.entries.length)).toEqual([1, 0])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

const choose = Rules.of<typeof Ambiguous>()
class Ambiguous extends State.Atomic<Ambiguous>()("Ambiguous") {
  static rules = choose(this, ({ provide, invoke, on }) => [
    provide(Near),
    provide(Far),
    invoke(Read, input),
    on(Read.Error),
  ])
}
it("refuses an ambiguous requirement before an outer provider could mask it", () => {
  expect(() => {
    Statechart.make(Ambiguous)
  }).toThrow(/AmbiguousResourceProvider.*Near.*Far/)
})

it("versioned child derivation bounds deep paths, including large Unicode keys and fresh attempts", () => {
  let id = "root"
  for (let n = 0; n < 1024; n++) {
    const key = "編集".repeat(200)
    const ref = Delivery.ref("Parent", id, "jobs/Worker", key, n + 1, 1, 0)
    expect(ref).toBe(JSON.stringify(["Ref/v1", "Parent", id, "jobs/Worker", key, n + 1, 1, 0]))
    const next = Identity.child({ ref, attempt: 1 })
    const expected = createHash("sha256")
      .update(JSON.stringify(["Child/v1", ref, 1]))
      .digest("hex")
    expect(next).toBe("child-" + expected)
    expect(next.length).toBeLessThanOrEqual(255)
    expect(Identity.child({ ref, attempt: 2 })).not.toBe(next)
    id = next
  }
})
