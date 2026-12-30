import { Simulator } from "@radiantops/motive"
import { Cause, Effect, Exit, Option, Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable, LessonBeatSnapshot, LessonControls, LessonDefinition } from "../contracts.js"
import { valueOf } from "../lessons/runtime.js"
import { Completed, Events, NeedsReview, OrderChart } from "../lessons/wave2a/charts/fulfilling.js"
import { dimensions, Locker, pair } from "./parallelStates/runtime.js"
import { styles } from "./parallelStates/styles.js"

function eventButton<M>(h: SiteView<M>, id: string, controls: LessonControls<M>, enabled = true) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-action": id })
    .disabled(!enabled)
    .on("click", () => controls.send(id))
    .children(id)
}

function restart<M>(h: SiteView<M>, controls: LessonControls<M>) {
  return h.button
    .class("ms-reset")
    .attr("type", "button")
    .on("click", () => controls.reset)
    .children("Reset demo")
}

function delta(view: LessonBeatSnapshot) {
  return view.seq - (view.trace.at(-2)?.seq ?? view.seq)
}

function commit<M>(h: SiteView<M>, view: LessonBeatSnapshot) {
  const row = view.trace.at(-1)!
  const before = view.trace.at(-2)
  const steps = valueOf(view, "Microsteps")
  const phases = [
    ["Exits", row.exitedPaths ?? []],
    ["Winners", row.transitions?.map(({ traceId }) => traceId.split("#")[0]!) ?? []],
    ["Entries", row.enteredPaths ?? []],
  ] as const
  return h.div
    .class("ps-commit")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      h.div.class("ps-bar").children(
        h.span.children(
          h.strong(row.trigger),
          " · ",
          h.span.attr("data-outcome", row.outcome).children(before ? row.outcome : "Running"),
        ),
        h.span
          .class("ms-lesson-seq")
          .attr("data-seq", String(row.seq))
          .children(
            "seq ",
            before && before.seq !== row.seq && before.seq + " → ",
            String(row.seq),
            before && " (+" + delta(view) + ")",
          ),
        steps && steps + " microstep" + (steps === "1" ? "" : "s"),
      ),
      steps &&
        h.dl
          .class("ps-phases")
          .children(
            phases.map(([name, paths]) =>
              h.div.children(
                h.dt(name),
                h.dd(
                  paths.length
                    ? paths.map((path, index) =>
                        h.span((path || "Order") + (index < paths.length - 1 ? ", " : "")),
                      )
                    : "None",
                ),
              ),
            ),
          ),
    )
}

function channel<M>(
  h: SiteView<M>,
  controls: LessonControls<M>,
  region: string,
  first: string,
  events: readonly [string, string],
) {
  const query = "Query.substate(" + region + ")"
  const leaf = valueOf(controls.runtime.snapshot(), query)!
  return h.div
    .class("ps-channel")
    .attrs({ role: "group", "aria-label": region, "data-region": region, "data-leaf": leaf })
    .children(
      h.div
        .class("ps-name")
        .children(
          h.strong(region),
          h.span.class("ps-query").children("Query.", h.wbr, "substate(" + region + ")"),
        ),
      h.button
        .class("ps-leaf")
        .attrs({
          type: "button",
          role: "switch",
          "aria-label": region === "Door" ? "Door open" : "Payment paid",
          "aria-checked": leaf !== first ? "true" : "false",
        })
        .on("click", () => controls.send(events[leaf === first ? 0 : 1]))
        .children(h.span.class("ps-switch").attr("aria-hidden", "true").children(h.span()), leaf),
      h.div
        .class("ps-actions")
        .children(
          events.map((event, i) => eventButton(h, event, controls, (leaf === first) === (i === 0))),
        ),
    )
}

const Multiplier = Html.component({
  name: "LockerDimensions",
  props: Schema.Struct({}),
  model: Schema.Boolean,
  message: Schema.Literal("toggle"),
  restore: false,
}).make({
  init: () => false,
  update: ({ model }) => !model,
  view(h, latch) {
    const { flat, parallel } = dimensions
    const count = (label: string, leaves: number, rules: number) =>
      h.div.children(h.strong(label), h.span(leaves + " leaves, " + rules + " rules"))
    return h.div.class("ps-multiplier").children(
      h.div.class("ps-bar").children(
        h.strong("Door × Payment"),
        h.button
          .attrs({ type: "button", "aria-pressed": latch ? "true" : "false", "data-command": "Latch" })
          .on("click", "toggle")
          .children("+ Latch", h.span(" (Unlocked / Locked)")),
      ),
      h.div
        .class("ps-counts")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(
          count(
            "Flat",
            latch ? flat.leaves * 2 : flat.leaves,
            latch ? (flat.rules + flat.leaves) * 2 : flat.rules,
          ),
          count("Parallel", parallel.leaves + (latch ? 2 : 0), parallel.rules + (latch ? 2 : 0)),
        ),
    )
  },
})

function flatModel<M>(h: SiteView<M>, controls: LessonControls<M>) {
  const view = controls.runtime.snapshot()
  const row = view.trace.at(-1)!
  const command = row.trigger === "Start" ? "OpenDoor" : row.trigger
  const winner = row.transitions?.[0]?.traceId.split("#")[0]
  const leaves = dimensions.copies.map(({ name, rules }) => ({
    name,
    rule: rules.find(({ event }) => event === command),
  }))
  return h.div
    .class("ps-flat")
    .children(
      h.div
        .class("ps-grid")
        .children(
          leaves.map(({ name }) =>
            h.span.attr("data-active", String(view.activePaths.includes(name))).children(name),
          ),
        ),
      h.div.class("ps-actions").children(view.actions.map(({ id }) => eventButton(h, id, controls))),
      h.div
        .class("ps-copies")
        .children(
          leaves.map(
            ({ name, rule }) =>
              rule &&
              h.div
                .attr("data-won", String(name === winner))
                .children(
                  h.span(name),
                  h.code("on(" + rule.event + ", " + rule.target + ")"),
                  name === winner && h.strong("Ran"),
                ),
          ),
        ),
      Multiplier(h, { key: "dimensions", props: {} }),
    )
}

export const bench: NonNullable<LessonDefinition["bench"]> = {
  initial: "beat-3",
  labels: ["Flat", "Parallel", "Shared Reset"],
  render(h, _beat, controls) {
    const view = controls.runtime.snapshot()
    const regions = valueOf(view, "Query.substates(Order)")
    return h.div
      .class("ps-lab")
      .attr("data-explorable", "locker")
      .children(
        h.div.class("ms-lesson-status", "ps-bar").children(h.strong("Order"), restart(h, controls)),
        regions
          ? [
              h.div
                .class("ps-channels")
                .children(
                  channel(h, controls, "Door", "Closed", ["OpenDoor", "CloseDoor"]),
                  channel(h, controls, "Payment", "Unpaid", ["Pay", "Refund"]),
                ),
              controls.runtime instanceof Locker &&
                h.div.class("ps-trigger").children(eventButton(h, "Reset", controls)),
            ]
          : flatModel(h, controls),
        commit(h, view),
        regions &&
          h.dl
            .class("ms-lesson-readouts", "ps-read")
            .children(
              h.div.children(
                h.dt("Query.substates(Order)"),
                h.dd("{ " + Object.keys(JSON.parse(regions)).join(", ") + " }"),
              ),
            ),
      )
  },
}

export const explorer: Explorable = {
  _tag: "Explorable",
  title: "Every Reset configuration",
  outcome: "One Reset can move both regions, just one, or neither.",
  render(h, key, controls) {
    if (!controls || !(controls.runtime instanceof Locker)) throw new Error("Missing locker runtime")
    const run = controls.runtime
    const view = run.snapshot()
    const current = pair(view)
    return h.div
      .key(key)
      .class("ps-lab", "ps-box")
      .attr("data-explorable", "configurations")
      .children(
        h.div.class("ps-bar", "ps-toolbar").children(h.strong("Before Reset"), restart(h, controls)),
        run.rows.map(({ label, events, preview }) => {
          const tested = run.tested.get(label)
          const result = tested ?? preview
          const active = view.trace.at(-1)?.trigger === "Reset" ? tested === view : current === label
          return h.div
            .class("ps-row")
            .key(label)
            .attr("data-tested", String(!!tested))
            .children(
              h.button
                .attrs({
                  type: "button",
                  "aria-pressed": active ? "true" : "false",
                  "data-position": label,
                })
                .on("click", () => controls.send(label))
                .children(
                  h.span.children(h.strong(label), h.span(events.join(" → ") || "Start · seq 1")),
                  h.span.children(
                    h.span("Winning sources", h.strong(valueOf(result, "Winning sources"))),
                    h.span("Exited together", h.strong(valueOf(result, "Exited together"))),
                  ),
                  h.span.children(
                    h.strong("seq +" + delta(result) + " · " + result.trace.at(-1)!.outcome),
                    tested && h.span("✓ Tested"),
                  ),
                ),
            )
        }),
        h.div.class("ps-current").children(h.strong("Now · " + current), eventButton(h, "Reset", controls)),
        commit(h, view),
      )
  },
}

function resultText(exit: Exit.Exit<void, string>) {
  return Exit.isSuccess(exit)
    ? "Exit.succeed(" + String(exit.value) + ")"
    : "Exit.fail(" + JSON.stringify(Option.getOrThrow(Cause.findErrorOption(exit.cause))) + ")"
}
class ProbeRun extends Schema.Class<ProbeRun, { readonly brand: unique symbol }>("LockerProbe")({}) {
  run = Effect.runSync(Simulator.make(OrderChart))
}
const Probe = Html.component({
  name: "LockerSettlement",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: ProbeRun, seq: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new ProbeRun(), seq: 1 }),
  update: ({ model }, id) => {
    const cursor = id === "restart" ? new ProbeRun() : model.cursor
    if (id !== "restart")
      cursor.run = Result.getOrThrow(cursor.run.send(Schema.decodeUnknownSync(Events)({ _tag: id })))
    return { cursor, seq: cursor.run.snapshot.seq }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { snapshot, trace } = cursor.run
    const result =
      Option.getOrUndefined(snapshot.at(Completed))?.value ??
      Option.getOrUndefined(snapshot.at(NeedsReview))?.value
    const leaf = (name: string) => {
      const prefix = "Fulfilling." + name + "."
      // After the join the regional leaves are no longer active. Read the
      // last leaves from the exits of the completion microstep.
      const paths = result
        ? trace
            .at(-1)
            ?.step?.trace?.findLast((step) => step.winners.length > 0)
            ?.exits.map((i) => snapshot.program.nodes[i]!.path)
        : snapshot.configuration
      return paths?.find((path) => path.startsWith(prefix))?.slice(prefix.length)
    }
    const door = leaf("Door")
    const payment = leaf("Payment")
    function button(id: string, enabled = true, label = id) {
      return h.button
        .attrs({ type: "button", "data-command": id })
        .disabled(!enabled)
        .on("click", id)
        .children(label)
    }
    return h.div
      .class("ps-lab", "ps-box")
      .attrs({ "data-explorable": "settlement", role: "group", "aria-label": "Fulfilling" })
      .children(
        h.div
          .class("ps-toolbar", "ps-bar")
          .children(
            h.strong("Order · " + snapshot.configuration[1]),
            button("restart", true, "Reset probe"),
          ),
        h.div
          .class("ps-channels")
          .children(
            h.div
              .class("ps-channel")
              .children(
                h.strong("Door"),
                h.span.class("ps-leaf").children(door),
                h.div.class("ps-actions").children(button("Collect", door === "Waiting")),
              ),
            h.div
              .class("ps-channel")
              .children(
                h.strong("Payment"),
                h.span.class("ps-leaf").children(payment),
                h.div
                  .class("ps-actions")
                  .children(
                    button("Settle", payment === "Pending"),
                    button("Decline", payment === "Pending"),
                  ),
              ),
          ),
        h.div
          .class("ps-results")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.strong(
              "seq " +
                snapshot.seq +
                " · " +
                (result
                  ? "State.done(Fulfilling) → " + snapshot.configuration[1]
                  : "Fulfilling · " + snapshot._tag),
            ),
            result
              ? h.div.children(
                  h.span("{ Door: " + resultText(result.Door) + ","),
                  h.span(" Payment: " + resultText(result.Payment) + " }"),
                )
              : h.span(
                  "Waiting for " +
                    [door === "Waiting" && "Door", payment === "Pending" && "Payment"]
                      .filter(Boolean)
                      .join(" and "),
                ),
          ),
      )
  },
})
export const probe: Explorable = {
  _tag: "Explorable",
  title: "When Fulfilling settles",
  outcome: "State.done(Fulfilling) carries both regional Exits, even when Payment ends in Declined.",
  render: (h, key) => Probe(h, { key, props: {} }),
}
