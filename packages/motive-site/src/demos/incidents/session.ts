import { StatechartEngine } from "@radiantops/motive"
import { Cause, Effect, Layer, Logger, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { initialRecovery, openRecovery, type Recovery } from "./recovery.js"
import { initialSupervision, openSupervision, type Supervision } from "./supervision.js"
import { styles } from "./styles.js"

// Hydration decodes a separate Session from the server model. Start the
// command stream in update so it owns the same queue as subsequent clicks.
class StartRecovery extends Command.Service<StartRecovery>()("@radiantops/motive-site/StartRecovery", {
  args: {},
  success: Schema.Literal("Reset"),
}) {}

class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("IncidentSession")({}) {
  readonly actions = Effect.runSync(Queue.bounded<string>(1))
  supervision = initialSupervision(true)
  recovery = initialRecovery()
  error?: string
}

class Run extends Command.Service<Run>()("@radiantops/motive-site/Incidents", {
  args: { session: Session, recovery: Schema.Boolean },
  mode: "switch",
  stream: true,
  success: Schema.String,
}) {}
const layer = Run.toLayer(({ session, recovery }) => {
  const actions = Stream.fromQueue(session.actions)
  function listen<A, E, R, F>(
    open: Effect.Effect<(action: string) => Effect.Effect<A, E>, F, R>,
    save: (frame: A) => void,
  ) {
    return Stream.unwrap(
      Effect.map(Effect.timeout(open, "5 seconds"), (act) =>
        actions.pipe(
          Stream.mapEffect((action) => Effect.timeout(act(action), "5 seconds")),
          Stream.map(save),
        ),
      ),
    )
  }
  const stream = recovery
    ? listen(openRecovery, (frame) => {
        session.recovery = frame
      })
    : listen(openSupervision(session.supervision.supervised), (frame) => {
        session.supervision = frame
      })
  return stream.pipe(
    Stream.map(() => "updated"),
    Stream.provide(Layer.fresh(StatechartEngine.layerMemory)),
    // The two intentional defects are displayed as payload-free evidence.
    Stream.provideService(Logger.CurrentLoggers, new Set()),
    Stream.catchCause((cause) => {
      session.error = Cause.pretty(cause)
      return Stream.succeed("updated")
    }),
  )
})

type UI = SiteView<string>
type Content = View.Content<string>
type Spec = Pick<Explorable, "title" | "outcome"> &
  (
    | { id: "supervision"; draw: (h: UI, run: Supervision) => readonly Content[] }
    | { id: "recovery"; draw: (h: UI, run: Recovery) => readonly Content[] }
  )

export function instrument(spec: Spec): Explorable {
  const { id, title, outcome } = spec
  const Panel = Component.provide(
    Html.component({
      name: "Incidents-" + id,
      props: Schema.Struct({}),
      model: Schema.Struct({ session: Session, busy: Schema.Boolean, started: Schema.Boolean }),
      message: Schema.String,
      restore: false,
    }).make({
      init: ($) => {
        const model = { session: new Session(), busy: id === "recovery", started: false }
        return id === "recovery" ? $.set(model).run(StartRecovery.make({})) : model
      },
      head: () => (id === "supervision" ? [HtmlHead.style(styles)] : []),
      update: ($, action) => {
        const { model } = $
        if (action === "updated") return { ...model, busy: false }
        const replace =
          model.session.error !== undefined ||
          action === "Reset" ||
          action === "handles" ||
          action === "omits"
        if (model.busy && !replace) return model
        const session = replace ? new Session() : model.session
        if (action === "omits") session.supervision = initialSupervision(false)
        Queue.offerUnsafe(session.actions, action)
        const next = { session, busy: true, started: true }
        if (!model.started || replace)
          return $.set(next).run(Run.make({ session, recovery: id === "recovery" }))
        return next
      },
      view(h, { session, busy }) {
        return h.div
          .class("ip-instrument")
          .attrs({
            role: "group",
            "aria-label": title,
            "data-explorable": id,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.div
              .class("ip-title")
              .children(
                h.h3(title),
                h.button
                  .attrs({ type: "button", "data-command": "Reset" })
                  .on("click", "Reset")
                  .children("Reset"),
              ),
            ...(spec.id === "supervision"
              ? spec.draw(h, session.supervision)
              : spec.draw(h, session.recovery)),
            session.error && h.pre.class("ip-diagnostic").attr("role", "alert").children(session.error),
          )
      },
    }),
    Layer.merge(
      layer,
      StartRecovery.toLayer(() => Effect.succeed("Reset" as const)),
    ),
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}
