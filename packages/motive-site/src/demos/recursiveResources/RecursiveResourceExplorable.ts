import type { View } from "effect/ui"
import { Identity } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { probeDirectRootStart, probeMissingRecursiveBind } from "./charts.js"
import { Descent } from "./engine.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Witness = ReturnType<typeof probeMissingRecursiveBind | typeof probeDirectRootStart>

// Schema hydration constructs the cursor again, so its default must be the
// same descended tree as the server's first frame.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ResourceCursor")({}) {
  run = Descent.atLeaves()
  witness: Witness | undefined
}

function button(
  h: UI,
  command: string,
  label: string,
  enabled = true,
  pressed?: boolean,
): View.Content<string> {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function result(h: UI, witness: Witness): View.Content<string> {
  if ("path" in witness)
    return h.div.children(
      h.strong("Authoring & assembly"),
      h.code.attr("data-ink", "error").children(witness.tag),
      h.code(witness.tsCode + " on spawn(Descendants, …)"),
      h.div(
        "Self.make rejects " + witness.path + " at slot " + witness.detail + " before WorkerChart exists.",
      ),
    )
  const paths = [...new Set(witness.requirements.map((r) => r.path))]
  const needs = paths.map((path) => {
    const rows = witness.requirements
      .filter((r) => r.path === path)
      .sort((a, b) => a.direction.localeCompare(b.direction))
    return h.div
      .class("rr-need")
      .children(
        h.code(path),
        h.span(
          rows.map((r) => r.resource + "." + r.direction + " (" + (r.slot ?? "unnamed") + ")").join(" · "),
        ),
        h.span.attr("data-ink", "warn").children(rows[0]!.reason),
      )
  })
  return h.div.children(
    h.strong("Runtime root boot"),
    h.code.attr("data-ink", "error").children(witness.tag),
    h.div("Simulator.make cannot start this worker without a host. It can still register as a child."),
    needs,
  )
}

function diagnostic(h: UI, witness?: Witness): View.Content<string> {
  const assembly = witness && "path" in witness
  return h.div.class("rr-witness").children(
    h.div
      .class("rr-tray")
      .attrs({ role: "group", "aria-label": "Missing bindings" })
      .children(
        button(h, "omit", "Omit recursive .bind()", true, !!assembly),
        button(h, "boot", "Start WorkNode as root", true, !!witness && !assembly),
      ),
    h.div
      .class("rr-result")
      .attr("role", "status")
      .children(witness ? result(h, witness) : "Choose a missing binding to see where it fails."),
  )
}

function lane(h: UI, run: Descent, input: boolean): View.Content<string> {
  const { id, ledger } = input ? run.input : run.output
  const log = input ? run.poolLog : run.reportLog
  return h.div.class("rr-lane").children(
    h.div
      .class("rr-line")
      .children(
        h.h3(input ? "Pool.Input" : "Report.Output"),
        h.code
          .attrs({ title: id, "aria-label": "Owner · provider " + id })
          .children("Owner · provider " + Identity.digest(id).slice(0, 8)),
      ),
    h.div
      .class("rr-policy")
      .children(input ? "PoolSlot · capacity " + ledger.capacity : "Unnamed · no attenuation"),
    run.leaves.map((leaf) => {
      const status = input ? leaf.status : leaf.result ? "Published" : "Pending"
      const ink =
        status === "Granted"
          ? "active"
          : status === "Waiting"
            ? "warn"
            : status === "Pending"
              ? "muted"
              : "ok"
      return h.div
        .class("rr-leaf")
        .children(
          h.strong(leaf.name),
          h.code(input ? leaf.key : (leaf.result ?? "No key yet")),
          h.strong.attr("data-ink", ink).children(status),
        )
    }),
    h.div
      .class("rr-log")
      .children(
        log.length
          ? log.map((call) => h.code(call))
          : h.span(input ? "No grants yet" : "Waiting for material"),
      ),
  )
}

const Panel = Html.component({
  name: "RecursiveResourcePropagation",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    switch (command) {
      case "reset":
        cursor.run = new Descent()
        cursor.witness = undefined
        break
      case "descend":
        cursor.run.descend()
        break
      case "left":
      case "right":
        cursor.run.finish(command)
        break
      case "omit":
        cursor.witness = probeMissingRecursiveBind()
        break
      case "boot":
        cursor.witness = probeDirectRootStart()
        break
    }
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run, witness } }): View.Content<string> {
    const leaves = run.leaves
    const running = leaves.find((leaf) => leaf.activity === "Running")
    const published = leaves.filter((leaf) => leaf.result).length
    return h.section
      .class("rr-instrument")
      .attrs({
        "data-explorable": "recursive-resource-propagation",
        "aria-label": "Recursive resource propagation",
      })
      .children(
        h.div
          .class("rr-bar")
          .children(
            button(h, "descend", "Descend 0 → 1 → 2", !leaves.length),
            button(h, "left", "Finish left & publish", running?.name === "left"),
            button(h, "right", "Finish right & publish", running?.name === "right"),
            button(h, "reset", "Reset"),
          ),
        h.div.class("rr-route").children(
          h.strong("Owner"),
          run.depths.map(({ depth, name, scope }) =>
            h.div.children(
              h.span(
                "Depth " + depth + " · " + (depth === 2 ? leaves.map((l) => l.name).join(" + ") : name),
              ),
              h.code("scope " + JSON.stringify(scope)),
            ),
          ),
          h.div
            .class("rr-status")
            .attr("role", "status")
            .children(
              h.strong(running ? running.name + " running" : published ? "Complete" : "Ready to descend"),
              h.span(published + " of 2 published"),
            ),
        ),
        h.div.class("rr-lanes").children(lane(h, run, true), lane(h, run, false)),
        diagnostic(h, witness),
      )
  },
})

export const recursiveResourceExplorable: Explorable = {
  _tag: "Explorable",
  title: "Trace Pool.Input and Report.Output",
  outcome:
    'Across depths 0 → 1 → 2, PoolSlot narrows from "" to "public" to "public/". The left leaf holds the only Pool permit while the right waits. Report.Output publishes report/public/a and report/public/b through a separate root provider. Omitting recursive .bind() fails assembly with ChildResourceSlotMustBeBound at Branch. Starting WorkerChart as a root fails with ResourceRequirementsNotClosed for Pool.Input and Report.Output.',
  render: (h, key) => Panel(h, { key, props: {} }),
}
