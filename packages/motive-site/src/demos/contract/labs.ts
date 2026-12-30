import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { CopyButton } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { ClosureRunner } from "./closure.js"
import { styles } from "./styles.js"
import { AuditTree } from "./tree.js"

type UI = SiteView<string>
type Content = View.Content<string>

function instrument<S>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  update: (state: S, command: string) => S,
  draw: (h: UI, state: S) => Content,
): Explorable {
  // Each mounted lesson owns its handle and frames, including across redraws.
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
    current = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.current = update(cursor.current, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "contract-closure" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("sc-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(h.h3(title), draw(h, cursor.current))
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label: string, disabled = false, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}

export const closureLab = instrument(
  "contract-closure",
  "Open handle and closed state machine",
  "A failed close leaves Self open. Close the same handle successfully, then try again to see ContractMayCloseOnce.",
  () => new ClosureRunner(),
  (run, id) => {
    if (id === "reset") return new ClosureRunner()
    if (id === "name" || id === "output" || id === "event" || id === "valid") run.tryClose(id)
    if (id === "send") run.send()
    return run
  },
  (h, { handle, sites, chart, report, attempts }) => {
    const live = ["as", "batch", "each", "events", "depth", "Done", "Defect", "make"].filter(
      (key) => key in handle,
    )
    const runtime = ["client", "register", "toLayer", "at", "select", "paths", "restore"].filter(
      (key) => chart && key in chart,
    )
    return h.div.children(
      h.div
        .class("sc-strip")
        .children(sites.map((site) => h.span.children(h.code(site.name), " · " + site.mode))),
      h.div
        .class("sc-surface")
        .children(
          h.div.children(
            h.strong("Self"),
            h.b.attr("data-sealed", String(!!chart)).children(chart ? "Sealed" : "Open"),
            h.code(
              live
                .map((k) => (k === "events" ? "events." + Object.keys(handle.events).join(", ") : k))
                .join(", "),
            ),
          ),
          h.div.children(
            h.strong("DependencyAuditChart"),
            chart ? h.code(runtime.join(", ")) : h.span("Unavailable until Self.make succeeds."),
          ),
        ),
      h.div
        .class("sc-controls")
        .children(
          h.div
            .class("sc-buttons")
            .children(
              button(h, "name", "Wrong root name"),
              button(h, "output", "Wrong output schema"),
              button(h, "event", "Undeclared public event"),
            ),
          h.div
            .class("sc-buttons")
            .children(
              button(h, "valid", chart ? "Close again" : "Close with DependencyAudit"),
              button(h, "send", "Start & send StartAudit", !chart),
              button(h, "reset", "Reset handle"),
            ),
        ),
      h.div
        .class("sc-log")
        .attr("role", "status")
        .children(
          !attempts.length && h.span("Try a mismatch, then close the same handle with DependencyAudit."),
          attempts.map(({ number, target, result, sealed }) =>
            h.div
              .key(String(number))
              .class("sc-attempt")
              .children(
                h.span("#" + number),
                h.code(target),
                h.code.attr("data-ok", String(result === "Closed")).children(result),
                h.strong(sealed ? "Sealed" : "Open"),
              ),
          ),
          report &&
            h.div
              .class("sc-run")
              .children(
                h.strong("Single hop · Queued → Complete"),
                h.code(JSON.stringify(report, null, 2)),
              ),
        ),
    )
  },
)

function copyId(h: UI, id: string) {
  const short = id.startsWith("child-") ? id.slice(0, 11) + "…" + id.slice(-4) : id
  return h.span
    .class("sc-id")
    .attr("title", id)
    .children(CopyButton(h, { key: id, props: { code: id, label: short } }))
}

export const treeLab = instrument(
  "contract-tree",
  "Recursive descent and MemberDone returns",
  "Step through four instances. Deliver each MemberDone to return the leaf report to the root. The unguarded run removes both the depth < 3 check and the early always(Complete) edge, then handles MemberDefect so you can inspect the refused member row and its RecursiveDepthExceeded defect.",
  () => new AuditTree(),
  (tree, id) => {
    if (id === "reset") return new AuditTree(tree.guard)
    if (id === "guard" || id === "unguard")
      return (id === "guard") === tree.guard ? tree : new AuditTree(!tree.guard)
    if (id === "step") tree.advance()
    return tree
  },
  (h, tree) => {
    const { frames, action, guard } = tree
    const root = frames[0]!
    const leaf = frames.at(-1)!
    const complete = frames.filter((f) => f.report).length
    const refused = leaf.snapshot.children.find((member) => member.refusal)
    const current = complete ? frames.length - complete : frames.length - 1
    const label =
      action === "start"
        ? "Start root"
        : action === "spawn"
          ? "Spawn next child"
          : action === "deliver"
            ? "Deliver MemberDone"
            : refused
              ? "Spawn refused"
              : "Report returned"
    return h.div.children(
      h.div.class("sc-controls").children(
        h.div
          .class("sc-buttons")
          .attrs({ role: "group", "aria-label": "Base case" })
          .children(
            button(h, "guard", "Guarded · depth < 3", false, guard),
            button(h, "unguard", "Unguarded · maximumDepth: 3", false, !guard),
          ),
        h.div.class("sc-buttons").children(button(h, "step", label, !action), button(h, "reset", "Reset")),
      ),
      h.div
        .class("sc-summary")
        .attr("role", "status")
        .children(
          h.div
            .class("sc-strip")
            .children(
              h.strong("Root · " + root.snapshot._tag),
              h.span("Completed " + complete + " / 4"),
              h.span("Depth refusals " + (refused ? 1 : 0)),
            ),
          h.div
            .class("sc-step")
            .children(
              refused
                ? "SubAudits.MemberDefect · " + refused.key + " refused at depth " + refused.depth
                : complete > 1
                  ? "↑ SubAudits.MemberDone · depth " +
                    (current + 1) +
                    " → " +
                    current +
                    " · " +
                    leaf.report!.leafPackage
                  : complete
                    ? "Base case · " + leaf.packageName + " returns an empty roster."
                    : action === "start"
                      ? root.packageName + " is waiting for StartAudit."
                      : "↓ " + leaf.packageName + " requested " + leaf.snapshot.children[0]!.key + ".",
            ),
        ),
      h.div.class("sc-tree").children(
        frames.map(({ depth, packageName, snapshot, next }, i) =>
          h.div
            .key(snapshot.instanceId)
            .class("sc-node")
            .attrs({ "data-current": String(i === current), "data-done": String(snapshot._tag === "Done") })
            .children(
              h.b.attr("aria-label", "Depth " + depth).children(String(depth)),
              h.strong(packageName),
              h.span
                .class("sc-state")
                .children(snapshot.configuration.at(-1), snapshot._tag === "Done" && " (Done)"),
              copyId(h, snapshot.instanceId),
              h.span
                .class("sc-next")
                .children("nextDependencies ", h.code(JSON.stringify(next).replaceAll(":", ": "))),
            ),
        ),
        refused &&
          h.div
            .class("sc-refusal")
            .children(
              h.strong(refused.key + " · No child instance created"),
              h.span("SubAudits.MemberDefect handled · " + refused.status),
              h.code(JSON.stringify(refused.refusal, null, 2)),
            ),
      ),
      h.div
        .class("sc-report")
        .children(
          h.strong("AuditReport returned to root"),
          root.report
            ? h.code("leafPackage: " + root.report.leafPackage)
            : h.span(refused ? "Blocked by depth refusal" : "Pending"),
          leaf.report &&
            h.details.children(
              h.summary(
                "Query.ancestry · " +
                  leaf.report.lineage.length +
                  " entries" +
                  (root.report ? " · Full report" : ""),
              ),
              h.pre(JSON.stringify(root.report ?? leaf.report.lineage, null, 2)),
            ),
        ),
    )
  },
)
