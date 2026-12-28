import { type Frame, Selection, type StateRef } from "@radiantops/motive"
import { Effect, Exit, Layer, Scheduler, type Scope } from "effect"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import { Component, type View } from "effect/ui"
import { type Case, Play, Scene, TestHost } from "effect/ui/testing"
import type { Observation } from "./Client.js"
import { Forward, type Message } from "./Dispatch.js"

export { Locator, Play, Scene, Story, TestHost } from "effect/ui/testing"

// AtomRegistry normally installs a private async scheduler. Put its work on
// the same dispatcher as TestHost so settle also drains external chart edits.
const registry = Layer.unwrap(
  Effect.map(Scheduler.Scheduler, (scheduler) => {
    const dispatcher = scheduler.makeDispatcher()
    return AtomRegistry.layerOptions({
      scheduleTask(task) {
        let cancelled = false
        dispatcher.scheduleTask(() => {
          if (!cancelled) task()
        }, 0)
        return () => {
          cancelled = true
        }
      },
    })
  }),
)

/** Build the backend on top of this layer so its work uses the host scheduler. */
export const layer = Layer.provideMerge(registry, TestHost.layer())

function observation(key: Component.SharedRead): key is Observation<StateRef, unknown> {
  return "selection" in key && Selection.isSelection(key.selection)
}

/** Supply every colocated selection from the same simulator step. Scene runs
 * neither the component layer nor a live client. */
export function scene<C extends Case.AnyComponent>(
  component: C,
  props: Component.Props<C>,
  snapshot: Frame,
): Effect.Effect<Scene.Steps<C>, never, Scope.Scope> {
  return Effect.map(Scene.make(component, props), (steps) => {
    for (const key of Object.values(component.definition.reads ?? {})) {
      if (observation(key))
        steps.shared(key, AsyncResult.success(Selection.option(key.selection, snapshot)))
    }
    return steps
  })
}

/** Match both the exact addressed payload and the whole pending list. A
 * successful assertion acknowledges the send without running the handler. */
export function expectSend<C extends Case.AnyComponent>(
  steps: Scene.Steps<C>,
  event: { readonly _tag: string } & Readonly<Record<string, unknown>>,
  target: string | null = null,
): Scene.Steps<C> {
  const { _tag: address, ...fields } = event
  const command = Forward.make({ _tag: "Send", target, address, fields })
  return steps.expectExact(command).resolve(command, Component.noop)
}

/** Play already checks unhandled interactions and crashes. Also refuse to
 * finish a successful test with an outstanding command, fetch or load. */
export function play<Name extends string, P, R, V extends View.Elements, Q>(
  component: Component.Members<Name, P, null, Message, never, R, V, Q>,
  props: Component.PropsInput<P>,
): Effect.Effect<Play.Play<null, Message, never, P>, Play.StepError, R | TestHost.TestHost | Scope.Scope> {
  return Effect.gen(function* () {
    const cursor = yield* Play.make(component, props)
    const host = yield* TestHost.TestHost
    const settle = Effect.provideService(TestHost.settle, TestHost.TestHost, host)
    yield* Effect.addFinalizer((exit) =>
      Exit.isFailure(exit)
        ? Effect.void
        : Effect.andThen(
            Effect.orDie(settle),
            Effect.sync(() => {
              const pending = cursor.root.pending()
              if (pending.length) throw new Error("Pending UI work " + JSON.stringify(pending))
            }),
          ),
    )
    return cursor
  })
}
