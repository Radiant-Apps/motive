import { StatechartEngine } from "@radiantops/motive"
import { Cause, Effect, Layer, Logger, Queue, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  openRelease,
  policies,
  triggers,
  type Policy,
  type Reading,
  type Trigger,
} from "./defectDispositions/runner.js"
import { styles } from "./defectDispositions/styles.js"

const title = "Supervise a release"
const labels = {
  exact: "Exact + scope",
  guarded: "False guard",
  parallel: "Parallel peer",
  unhandled: "Unhandled root",
  publish: "Die inside Publish",
  index: "Die inside Index",
  fail: "Fail Publish (modeled)",
  escalate: "Escalate error",
  reset: "Reset",
}

// A switch closes the previous command stream and its memory engine. Keep the
// stream open after a decision so a targetless catch really leaves Index running.
class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("ReleaseSession")({
  policy: Schema.Literals(policies),
}) {
  readonly actions = Effect.runSync(Queue.bounded<Trigger | undefined>(1))
  reading?: Reading
  error?: string
}
class Boot extends Command.Service<Boot>()("motive-site/BootRelease", {
  args: {},
  success: Schema.Literal("boot"),
}) {}
class Run extends Command.Service<Run>()("motive-site/RunRelease", {
  args: { session: Session },
  mode: "switch",
  stream: true,
  success: Schema.String,
}) {}
const live = Run.toLayer(({ session }) =>
  Stream.unwrap(
    Effect.map(Effect.timeout(openRelease(session.policy), "5 seconds"), (read) =>
      Stream.fromQueue(session.actions).pipe(
        Stream.mapEffect((trigger) => Effect.timeout(read(trigger), "5 seconds")),
        Stream.map((reading) => {
          session.reading = reading
          return "updated"
        }),
      ),
    ),
  ).pipe(
    Stream.provide(Layer.fresh(StatechartEngine.layerMemory)),
    // Deliberate handler deaths are reported in the instrument.
    Stream.provideService(Logger.CurrentLoggers, new Set()),
    Stream.catchCause((cause) => {
      session.error = Cause.pretty(cause)
      return Stream.succeed("updated")
    }),
  ),
)

function listeners(h: SiteView<string>, policy: Policy, reading?: Reading) {
  const { path, snapshot, exactHits } = reading ?? {}
  const rule = (owner: string, text: string, wins: boolean) =>
    h.li
      .attr("data-winner", wins ? "true" : undefined)
      .children(h.span(owner, wins && h.strong("Selected")), h.code(text))
  return h.ul
    .class("dd-rules")
    .children(
      policy === "exact" &&
        rule("Publishing", "on(State.defect(Publishing), ScopeFallback)", path === "ScopeFallback"),
      policy === "parallel"
        ? rule("Publishing", "on(Publish.Defect) · stay", exactHits === 1)
        : rule(
            "Publishing",
            "on(Publish.Defect, Halted)" + (policy === "guarded" ? ".when(() => false)" : ""),
            path === "Halted",
          ),
      policy === "parallel"
        ? rule("Active", "on(State.defect(Active), IndexOffline)", path === "IndexOffline")
        : policy !== "unhandled" &&
            rule("Release", "on(State.defect(Release), IndexOffline)", path === "IndexOffline"),
      policy === "unhandled" &&
        h.li
          .attr("data-miss", snapshot === "InstanceParked" ? "true" : undefined)
          .children("No matching defect rule for Index"),
      rule(
        "Publishing",
        'Publish.Error · event.error === "forward" → then.escalate()',
        snapshot === "Escalated",
      ),
      rule("Publishing", "Publish.Error · .orElse(…) → Blocked", path === "Blocked"),
    )
}

function decision(reading?: Reading) {
  if (!reading) return ["Starting", "Opening Release"] as const
  if (reading.snapshot === "InstanceParked") return ["Parked", "Index.Defect reached the root"] as const
  if (reading.snapshot === "Escalated") return ["Escalated", "Publish.Error · terminal cause"] as const
  const { trigger } = reading
  if (!trigger) return ["Running", "Waiting for an outcome"] as const
  if (reading.exactHits) return ["Handled", "Publish.Defect · stayed in Active"] as const
  const outcome =
    trigger === "fail" ? "Publish.Error" : trigger === "index" ? "Index.Defect" : "Publish.Defect"
  return ["Handled", outcome + " → " + reading.path] as const
}

function probes(h: SiteView<string>, { reading, policy }: Session) {
  const incident = reading?.parked[0]
  const [status, result] = decision(reading)
  const probe = (name: string, value: string) => h.li(h.code(name), h.span(value))
  return h.div
    .class("dd-probes")
    .attrs({ role: "status", "aria-atomic": "true", "data-status": status })
    .children(
      h.div.class("dd-result").children(h.strong.class("dd-badge").children(status), h.h4(result)),
      h.ul.children(
        probe(
          "client.snapshot",
          !reading
            ? "…"
            : incident
              ? "Failed · " + reading.snapshot
              : reading.snapshot + " · " + reading.path,
        ),
        probe(
          "client.timeline()",
          !reading ? "…" : "seq " + reading.timeline.join(" → ") + (incident ? " · still readable" : ""),
        ),
        probe('ops.listParked("Release")', reading ? reading.parked.length + " parked" : "…"),
        policy === "parallel" &&
          probe(
            "Listener counts",
            "exactHits: " + (reading?.exactHits ?? 0) + " · scopeHits: " + (reading?.scopeHits ?? 0),
          ),
      ),
      incident &&
        h.div
          .class("dd-incident")
          .children(
            h.code(incident.incidentId),
            h.span(
              incident.origin +
                " · seq " +
                incident.seq +
                " · duty " +
                incident.duties.map((d) => d.kind).join(", "),
            ),
            h.code(
              "cause: " +
                incident.cause.map(({ kind, index }) => kind + " (index " + index + ")").join(", "),
            ),
            h.a.attr("href", "/docs/operations/incidents-and-parking").children("Incidents & Parking →"),
          ),
    )
}

const Panel = Component.provide(
  Html.component({
    name: "DefectDispositions",
    props: Schema.Struct({}),
    model: Schema.Struct({ session: Session, busy: Schema.Boolean }),
    message: Schema.String,
    restore: false,
  }).make({
    init: ($) => $.set({ session: new Session({ policy: "exact" }), busy: true }).run(Boot.make({})),
    head: () => [HtmlHead.style(styles)],
    update: ($, action) => {
      const current = $.model.session
      if (action === "updated") return { session: current, busy: !current.reading && !current.error }
      const trigger = triggers.find((key) => key === action)
      const policy = policies.find((key) => key === action) ?? current.policy
      const reuse = trigger && !$.model.busy && !current.error && !current.reading?.trigger
      const session = reuse ? current : new Session({ policy })
      Queue.offerUnsafe(session.actions, trigger)
      const next = { session, busy: true }
      return reuse ? next : $.set(next).run(Run.make({ session }))
    },
    view(h, { session, busy }) {
      const { policy, reading, error } = session
      const button = (key: keyof typeof labels, pressed?: boolean) =>
        h.button
          .key(key)
          .disabled(key === "reset" && !busy && !error && !reading?.trigger)
          .attrs({
            type: "button",
            "data-command": key,
            "data-active": key === reading?.trigger ? "true" : undefined,
            "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
          })
          .on("click", key)
          .children(labels[key])
      const fiber = (name: string, status?: string) =>
        h.span
          .class("dd-fiber")
          .attr("data-work", status)
          .children(h.code(name), status ?? "Starting")
      const path = reading?.path ?? (policy === "parallel" ? "Active" : "Publishing")
      const status = reading?.snapshot === "InstanceParked" ? "Parked" : reading?.snapshot
      return h.div
        .class("dd-panel")
        .attrs({
          role: "group",
          "aria-label": title,
          "data-explorable": "defect-dispositions",
          "aria-busy": busy ? "true" : "false",
        })
        .children(
          h.div.class("dd-head").children(h.h3(title), button("reset")),
          h.div.class("dd-controls").children(
            h.div
              .class("dd-policies")
              .attrs({ role: "group", "aria-label": "Supervision policy" })
              .children(policies.map((key) => button(key, key === policy))),
            h.div
              .class("dd-triggers")
              .attrs({ role: "group", "aria-label": "Run an outcome" })
              .children(triggers.map((key) => button(key))),
          ),
          error && h.div.attr("role", "alert").children(error),
          h.div
            .class("dd-pair")
            .children(
              h.div
                .class("dd-machine")
                .children(
                  h.div
                    .class("dd-path")
                    .children(
                      h.strong("Release → " + path),
                      h.span
                        .class("dd-badge")
                        .children(reading ? "seq " + reading.seq + " · " + status : "…"),
                    ),
                  path === "Active" && h.code("Work → Publishing  |  Audit"),
                  h.div
                    .class("dd-fibers")
                    .children(fiber("Publish", reading?.publish), fiber("Index", reading?.index)),
                  h.h4("Listeners"),
                  listeners(h, policy, reading),
                ),
              probes(h, session),
            ),
          h.div.class("dd-engine").children(h.code("StatechartEngine.layerMemory")),
        )
    },
  }),
  Layer.merge(
    live,
    Boot.toLayer(() => Effect.succeed("boot" as const)),
  ),
)

export const defectDispositionsExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Four Release state machines run on StatechartEngine.layerMemory. Publish.Defect beats an earlier State.defect(Publishing). A false guard falls through to State.defect(Release). In parallel, a targetless catch suppresses State.defect(Active) and leaves Index running. An unhandled Index defect parks the root at seq 1, interrupts Publish and fails client.snapshot with InstanceParked. StatechartOps.listParked exposes the incident and client.timeline() stays readable. Escalating a modeled Publish.Error commits Escalated instead.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
