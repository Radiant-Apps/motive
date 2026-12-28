import { it } from "@effect/vitest"
import { Context, Effect, Stream, Option, Result } from "effect"
import type { Scope, Layer } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { SemanticComparison, type Decision } from "@radiantops/motive/driver"
import type { Snapshot, Simulator } from "@radiantops/motive"

// Case numbers up to 40 match the original EngineContract suite.
const names = {
  "1": "rejects an unbranded descriptor-shaped registration",
  "2": "rejects a branded chart with no runtime bindings",
  "3": "permits the same chart registration to refresh its bindings",
  "4": "rejects a distinct chart registration with an owned name",
  "5": "send returns an ack carrying the step outcome",
  "6": "snapshot reads the committed value after send",
  "7": "raw engine admission preserves the decoded authored event identity",
  "8": "raw engine keeps in-alphabet refusal distinct from admission failures",
  "9": "retry exhaustion enters Activity.Error with the full Cause and stable identity",
  "10": "Activity sends reach the owner twice while a same-tag emit only reaches its binding",
  "11": "slides relative timers and re-resolves absolute timers on re-entry",
  "12": "restarts a targetless Timer.Done listener as a periodic timer",
  "13": "slides the deadline and prevents the replaced timer delivery from firing",
  "14": "removes an armed timer and commits cancel-when-absent cleanly",
  "15": "re-arms a fired timer slot and fires again",
  "16": "resolves the timer binding again after data changes",
  "17": "leaves no committed step for a stale pre-restart timer delivery",
  "18": "changes emits the current snapshot first and then committed updates",
  "19": "observation rejects an unborn instance without starting it",
  "20": "awaitTerminal resolves to the chart's Done Snapshot",
  "21": "awaitTerminal retains terminal-exit updates in the final facet record",
  "22": "awaitTerminal observes modeled Error as a successful terminal Snapshot",
  "23": "client awaitTerminal returns the chart's full Done Snapshot",
  "24": "client awaitTerminal observes running and born interruption",
  "25": "send fails with ChartNotRegistered for an unregistered name",
  "26": "scoped child emits preserve handler fan-out and partition child delivery from external sends",
  "27": "family-scoped child emits surface the authored member envelope",
  "28": "requires child registration only when the child is armed",
  "29": "child births, emit-up subscriptions, and done notifications converge",
  "30": "decodes transformed child success and Error Cause values before the parent fold",
  "31": "parks the parent before folding an incompatible child outcome",
  "32": "escalates an intermediate child whose nested child outcome is incompatible",
  "33": "streams subscribed emits from a supervised per-tick child activity",
  "34": "interrupt terminates a running instance and resolves awaitTerminal",
  "35": "parent cancellation fences exact child locators before later sends",
  "36": "interrupt is idempotent on an already interrupted instance",
  "37": "interrupt before start materializes a born-interrupted instance without handlers",
  "38": "zero-selection send is refused and leaves seq untouched",
  "39": "excludes ordinary running instances from the Park table",
  "40": "timeline pages committed steps and never starts an absent instance",
  "41": "interrupt before start ends an instance that borrows a Resource",
}
type Case = keyof typeof names extends `${infer N extends number}` ? N : never

/** Test transport only. Deliver the captured member through the driver mailbox
 * and wait until it has classified that delivery, including stale results. */
export class TimerDelivery extends Context.Service<
  TimerDelivery,
  (target: Snapshot.Identity, member: Snapshot.Member) => Effect.Effect<Decision["outcome"], Engine.Fault>
>()("@radiantops/motive/conformance/TimerDelivery") {}
type Services = Engine.StatechartEngine | Engine.StatechartOps | TimerDelivery
/** `retention` is the number of steps to keep, or the default. */
export type EngineFactory<E> = (test: string, retention?: number) => Layer.Layer<Services, E>
export type Contract = ReturnType<typeof suite>
export function suite<E>(layer: EngineFactory<E>, seen: Set<number>) {
  return function contract(
    n: Case,
    run: (
      engine: Engine.StatechartEngine["Service"],
      ops: Engine.StatechartOps["Service"],
    ) => Generator<Effect.Effect<unknown, object | void, Services | Scope.Scope>, void, unknown>,
  ) {
    if (seen.has(n)) throw new Error("Repeated conformance case " + n)
    seen.add(n)
    it.effect(n + ". " + names[n], () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        yield* run(engine, ops)
      }).pipe(Effect.provide(layer(String(n)))),
    )
  }
}
export function waitFor(
  engine: Engine.StatechartEngine["Service"],
  chart: string,
  id: string,
  test: (s: Snapshot.Frame) => boolean,
) {
  return engine.changes(chart, id).pipe(
    Stream.map((c) => c.snapshot),
    Stream.filter(test),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  )
}
export const ok = Result.getOrThrow
export function observation(s: Snapshot.Frame, op: SemanticComparison.OperationDisposition = "Handled") {
  return SemanticComparison.observe(s, Option.some(s.states), op)
}
export function disposition(trace: readonly Simulator.TraceEntry[]) {
  return trace.at(-1)?.outcome === "Unhandled" ? ("Refused" as const) : ("Handled" as const)
}
