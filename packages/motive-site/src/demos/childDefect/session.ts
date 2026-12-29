import { StatechartEngine } from "@radiantops/motive"
import { Cause, Effect, Layer, Logger, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { openTree, type Escalation, type Failure, openPipeline, type Precedence } from "./charts.js"
import { styles } from "./styles.js"

const Policy = Schema.Literals(["worker", "middle", "root", "nobody"])
const Scenario = Schema.Literals(["order", "guard", "inner", "parallel"])
const Choice = Schema.Union([Policy, Scenario])
const LastRun = Schema.NullOr(Schema.Struct({ label: Schema.String, incidentId: Schema.String }))
export type PreviousRun = typeof LastRun.Type

// The first command runs only on the client. Start the stream after hydration
// so the activity and click handler share the same session.
class Start extends Command.Service<Start>()("@radiantops/motive-site/ChildDefectStart", {
  args: {},
  success: Schema.Literal("reset"),
}) {}
class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("ChildDefectSession")({}) {
  readonly actions = Effect.runSync(Queue.bounded<Failure>(1))
  tree?: Escalation
  lab?: Precedence
  error?: string
}
class Run extends Command.Service<Run>()("@radiantops/motive-site/ChildDefect", {
  args: { session: Session, choice: Choice, replay: Schema.NullOr(Schema.Literals(["die", "mixed"])) },
  mode: "switch",
  stream: true,
  success: Schema.String,
}) {}

const runtime = Run.toLayer(({ session, choice, replay }) => {
  function listen<A, E, R, F>(
    open: Effect.Effect<{ initial: A; fire: (failure: Failure) => Effect.Effect<A, E> }, F, R>,
    save: (frame: A) => void,
  ) {
    return Stream.unwrap(
      Effect.map(Effect.timeout(open, "5 seconds"), ({ initial, fire }) => {
        const trigger = (action: Failure) => Effect.timeout(fire(action), "5 seconds")
        // A repeat click opens a new engine and publishes only the settled result.
        if (replay) return Stream.fromEffect(trigger(replay)).pipe(Stream.map(save))
        return Stream.concat(
          Stream.succeed(initial),
          Stream.fromQueue(session.actions).pipe(Stream.take(1), Stream.mapEffect(trigger)),
        ).pipe(Stream.map(save))
      }),
    )
  }
  const source = Schema.is(Policy)(choice)
    ? listen(openTree(choice), (frame) => {
        session.tree = frame
      })
    : listen(openPipeline(choice), (frame) => {
        session.lab = frame
      })
  return source.pipe(
    Stream.map(() => "updated"),
    Stream.provide(Layer.fresh(StatechartEngine.layerMemory)),
    Stream.provideService(Logger.CurrentLoggers, new Set()),
    Stream.catchCause((cause) => {
      session.error = Cause.pretty(cause)
      return Stream.succeed("updated")
    }),
  )
})

export type UI = SiteView<string>
function button(h: UI, action: string, label: string, enabled = true, pressed?: boolean) {
  const control = h.button.key(action).attrs({
    type: "button",
    "data-command": action,
    "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    "aria-disabled": enabled ? undefined : "true",
  })
  return (enabled ? control.on("click", action) : control).children(label)
}

type Spec = Pick<Explorable, "title" | "outcome"> &
  (
    | {
        id: "escalation"
        options: Record<typeof Policy.Type, string>
        draw: (
          h: UI,
          frame: Escalation | undefined,
          previous: PreviousRun,
          redact: boolean,
        ) => View.Content<string>
      }
    | {
        id: "precedence"
        options: Record<typeof Scenario.Type, string>
        draw: (h: UI, frame: Precedence | undefined, scenario: typeof Scenario.Type) => View.Content<string>
      }
  )

export function instrument(spec: Spec): Explorable {
  const { title, outcome, id } = spec
  const Panel = Component.provide(
    Html.component({
      name: "ChildDefect-" + id,
      props: Schema.Struct({}),
      message: Schema.String,
      restore: false,
      model: Schema.Struct({
        session: Session,
        choice: Choice,
        busy: Schema.Boolean,
        previous: LastRun,
        redact: Schema.Boolean,
      }),
    }).make({
      init: ($) =>
        $.set({
          session: new Session(),
          choice: id === "escalation" ? "root" : "order",
          busy: true,
          previous: null,
          redact: false,
        }).run(Start.make({})),
      head: () => (id === "escalation" ? [HtmlHead.style(styles)] : []),
      update: ($, action) => {
        const { model } = $
        const { session, choice } = model
        if (action === "updated") return { ...model, busy: false }
        if (action === "redact") return { ...model, redact: !model.redact }
        const failure = action === "die" || action === "mixed" ? action : null
        const incidentId = session.tree?.caught?.incident.incidentId ?? session.tree?.parked[0]?.incidentId
        if (failure) {
          if (model.busy || session.lab?.incident) return model
          if (!incidentId && !session.error) {
            Queue.offerUnsafe(session.actions, failure)
            return { ...model, busy: true }
          }
        }
        const previous =
          incidentId && spec.id === "escalation" && Schema.is(Policy)(choice)
            ? { label: spec.options[choice], incidentId }
            : model.previous
        const next = {
          session: new Session(),
          choice: Schema.is(Choice)(action) ? action : choice,
          busy: true,
          previous,
          redact: false,
        }
        return $.set(next).run(Run.make({ session: next.session, choice: next.choice, replay: failure }))
      },
      view(h, { session, choice, busy, previous, redact }) {
        const ready = !busy && !session.lab?.incident
        return h.div
          .class("cd-instrument")
          .attrs({
            role: "group",
            "aria-label": title,
            "data-explorable": id,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.div.class("cd-title").children(h.h3(title), button(h, "reset", "Reset")),
            h.div
              .class("cd-controls")
              .children(
                h.div
                  .class("cd-options")
                  .children(
                    Object.entries(spec.options).map(([key, label]) =>
                      button(h, key, label, true, key === choice),
                    ),
                  ),
                h.div
                  .class("cd-actions")
                  .children(
                    button(
                      h,
                      "die",
                      id === "escalation" ? "Die inside RenderEdition" : "Die inside Compiler",
                      ready,
                    ),
                    id === "escalation" && button(h, "mixed", "Mixed Fail + Die", ready),
                  ),
              ),
            spec.id === "escalation"
              ? spec.draw(h, session.tree, previous, redact)
              : spec.draw(h, session.lab, Schema.is(Scenario)(choice) ? choice : "order"),
            session.error && h.div.attr("role", "alert").children(session.error),
          )
      },
    }),
    Layer.merge(
      runtime,
      Start.toLayer(() => Effect.succeed("reset" as const)),
    ),
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}
