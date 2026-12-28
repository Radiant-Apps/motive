import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect"
import { Activity, Resource, Retry, Rules, State, Statechart } from "@radiantops/motive"
import { activation, ActivityHost, Engine, Kernel, type Host } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"

const Plate = Resource.make("Plate", { key: Schema.String, resource: Schema.String })
const Print = Activity.make("Print", {
  input: Schema.Struct({ plates: Schema.Array(Plate.Input) }),
  success: Schema.Void,
})
const Again = Retry.make("Again")
class Job extends State.Atomic<Job>()("Job") {
  static rules = Rules.of<typeof Job>()(this, ({ provide, invoke, on }) => [
    provide(Plate),
    invoke(Print, () => ({ plates: [Plate.acquire("one"), Plate.acquire("two")] })).retry(Again),
    on(Print.Done),
    on(Print.Error),
  ])
}
const job = Statechart.make(Job)
const owner = { chartName: job.name, instanceId: "one" }

/** What the engine answers when the Resources are ready, and how the run ends. */
const answers: Record<string, { readonly enter: Host["enter"]; readonly ends: string }> = {
  fails: { enter: Effect.fail(new Engine.RuntimeStopped(owner)), ends: "RuntimeStopped" },
  "names no place": { enter: Effect.undefined, ends: "Success" },
  "is interrupted": { enter: Effect.interrupt, ends: "Interrupt" },
  "is stopped": { enter: Effect.never, ends: "Interrupt" },
}
for (const [what, { enter, ends }] of Object.entries(answers))
  it.effect(`an Activity whose engine ${what} gives its Resources back and does not start`, () =>
    Effect.gen(function* () {
      const calls: string[] = []
      const call = (name: string) => Effect.sync(() => void calls.push(name))
      const asked = yield* Deferred.make<void>()
      let current = true
      const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
      const reg = yield* job
        .registration({
          activities: { Print: () => call("print") },
          retries: { Again: () => Effect.as(call("retry"), { times: 1 }) },
        })
        .pipe(
          Effect.provide(
            Plate.toLayer(
              Plate.of({
                acquire: ({ key }) => Effect.as(call("take " + key), key),
                release: ({ key }) =>
                  Effect.andThen(
                    call("give " + key),
                    key === "one" ? Effect.die(new Error("Plate one is lost")) : Effect.void,
                  ),
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
        )
      const act = yield* activation(reg, owner, scope)
      const options = { instanceId: owner.instanceId, ownerEpoch: 1, beginOnArm: true }
      const decision = Kernel.boot(reg.program, undefined, options)
      const member = decision.snapshot.activities[0]!
      const log = journal()
      const run = yield* ActivityHost.run({
        scope,
        act,
        member,
        meta: decision.meta,
        mount: reg.program.mounts[member.mount]!,
        bindings: () => act,
        providers: () => decision.book,
        current: () => current,
        provenance: { _tag: "ExternalAdmission", admissionId: "one" },
        submit: () => Effect.as(call("submit"), decision),
        enter: Effect.andThen(Deferred.succeed(asked, undefined), enter!),
      }).pipe(Effect.provide(log.logger), Effect.forkChild)
      yield* Deferred.await(asked)
      if (what === "is stopped") {
        current = false
        yield* Fiber.interrupt(run)
      }
      const exit = yield* Fiber.await(run)
      const [reason] = Exit.isFailure(exit) ? exit.cause.reasons : []
      expect(reason?._tag === "Fail" ? reason.error._tag : (reason?._tag ?? exit._tag)).toBe(ends)
      expect(calls).toEqual(["take one", "take two", "give two", "give one"])
      // The Activity never ran, so the machine is not told. The log is all there is.
      expect(log.about("Plate one is lost")).toHaveLength(1)
    }),
  )
