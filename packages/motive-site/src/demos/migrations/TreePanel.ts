import { Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Layer, Predicate, Queue, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import type { TreeFrame } from "./treeUpgrade.js"

const title = "Live Tree Upgrade in IndexedDB"
const commands = ["upgrade", "interrupt", "retry", "reset"] as const
type Start = Exclude<(typeof commands)[number], "retry">
class Dispatch extends Command.Service<Dispatch>()("@radiantops/motive-site/RequestTreeUpgrade", {
  args: { action: Schema.Literals(commands) },
}) {}
const Frame = Schema.declare<TreeFrame>((value): value is TreeFrame =>
  Predicate.hasProperty(value, "phase"),
)
class Observe extends Command.Service<Observe>()("@radiantops/motive-site/TreeUpgrade", {
  args: {},
  success: Frame,
  stream: true,
}) {}
const preview: TreeFrame = { phase: "preview" }
const unavailable: TreeFrame = { phase: "unavailable" }
// A component-local Layer keeps queues out of serialized state. Server
// rendering and hydration both start with exactly the same V1 preview.
const controls = Layer.unwrap(
  Effect.gen(function* () {
    const requests = yield* Queue.sliding<Start>(1)
    const retries = yield* Queue.dropping<void>(1)
    const dispatch = Dispatch.toLayer(({ action }) =>
      Effect.asVoid(action === "retry" ? Queue.offer(retries, undefined) : Queue.offer(requests, action)),
    )
    const observe = Observe.toLayer(() => {
      if (typeof window === "undefined") return Stream.empty
      let db: IDBFactory
      try {
        db = window.indexedDB
        if (!db) return Stream.succeed(unavailable)
      } catch {
        return Stream.succeed(unavailable)
      }
      // Nothing in the SSR preview or initial client render imports the driver.
      return Stream.fromQueue(requests).pipe(
        Stream.switchMap((action) => {
          if (action === "reset") return Stream.succeed(preview)
          return Stream.callback<TreeFrame>((queue) => {
            const render = (frame: TreeFrame) => {
              Queue.offerUnsafe(queue, frame)
            }
            return Effect.gen(function* () {
              const { runTree } = yield* Effect.promise(() => import("./treeUpgrade.js"))
              return yield* runTree(db, action === "interrupt", retries, render)
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.sync(() => render({ phase: "failed", error: Cause.pretty(cause) })),
              ),
              Effect.forkScoped,
            )
          })
        }),
        Stream.prepend([preview]),
      )
    })
    return Layer.merge(dispatch, observe)
  }),
)
const labels = ["Upgrade V1 → V2", "Stop after leaf commit", "Retry same epoch", "Reset"]
const Tree = Component.provide(
  Html.component({
    name: "MotiveTreeUpgrade",
    props: Schema.Struct({}),
    model: Schema.Struct({ frame: Frame, busy: Schema.Boolean }),
    message: Schema.Union([Schema.Literals(commands), Frame]),
    restore: false,
  }).make({
    init: ($) => $.set({ frame: preview, busy: true }).run(Observe.make({})),
    update: ($, action) => {
      if (typeof action !== "string") return { frame: action, busy: action.phase === "armed" }
      if ($.model.busy && action !== "reset") return $.model
      return $.set({ ...$.model, busy: true }).run(Dispatch.make({ action }))
    },
    view(h, { frame, busy }) {
      const { phase, rows, before, after, commit, fired, epoch, remaining } = frame
      const stopped = phase === "interrupted"
      const live = phase === "migrated" || phase === "replayed"
      const blocked = phase === "unavailable" || phase === "failed"
      const current = after ?? before
      const kept = after && after.deadline === before?.deadline && after.ref === before.ref
      const replayed = commit?.root._tag === "AlreadyMigrated"
      const order =
        phase === "preview"
          ? ["Decision", "Node", "Graph"]
          : (commit?.committed.map((c) => c.chartName) ??
            rows?.filter((r) => r.migrations.length).map((r) => r.chartName) ??
            [])
      const proof = before && JSON.stringify({ epoch, before, after, commit, rows, fired }, null, 2)
      return h.div
        .class("mig", "mig-live")
        .attrs({
          "data-explorable": "tree-upgrade",
          "data-phase": phase,
          role: "group",
          "aria-label": title,
        })
        .children(
          h.div.class("mig-head").children(h.h3(title)),
          h.div
            .class("mig-actions")
            .attr("aria-busy", busy ? "true" : "false")
            .children(
              commands.map((id, i) => {
                const enabled =
                  id === "reset"
                    ? phase !== "unavailable" && phase !== "preview"
                    : id === "retry"
                      ? live || stopped
                      : phase === "preview"
                return h.button
                  .attrs({ type: "button", "data-demo-action": id })
                  .disabled(!enabled || (busy && id !== "reset"))
                  .on("click", id)
                  .children(labels[i])
              }),
            ),
          h.div.class("mig-cards").children(
            ["Graph", "Node", "Decision"].map((name, i) => {
              const row = rows?.find((r) => r.chartName === name)
              const receipt = row?.migrations[0]
              const fenced = row?.fence?.status === "open"
              const release = fenced ? "Fenced" : receipt ? "V2" : "V1"
              return h.div
                .class("mig-node")
                .attrs({ "data-node": name, "data-release": release })
                .children(
                  i > 0 && h.span.class("mig-link").children("spawns"),
                  h.div
                    .class("mig-line")
                    .children(h.strong(name), h.span.class("mig-badge").children(release)),
                  h.div
                    .class("mig-line", "mig-code")
                    .children(
                      row ? "seq #" + row.seq : "",
                      row?.fence && h.span("Fence " + row.fence.status),
                    ),
                  h.div
                    .class("mig-receipt")
                    .children(
                      receipt
                        ? replayed && name === "Graph"
                          ? "AlreadyMigrated"
                          : "Receipt #" + receipt.seq + " (committed)"
                        : "No receipt",
                    ),
                )
            }),
          ),
          h.div
            .class("mig-order")
            .attr("role", "status")
            .children(
              h.span(phase === "preview" ? "Bottom-up order" : "Committed this pass"),
              h.span
                .attr("data-tone", phase !== "preview" && order.length ? "ok" : undefined)
                .children(
                  replayed && !order.length ? "AlreadyMigrated · committed: []" : order.join(" → ") || "[]",
                ),
            ),
          h.div.class("mig-clock").children(
            h.div
              .class("mig-line")
              .children(
                h.strong("Decision · ReviewSla"),
                h.span
                  .class("mig-code")
                  .children(
                    fired
                      ? "0 timers left"
                      : stopped
                        ? ""
                        : current
                          ? (Math.ceil((remaining ?? 0) / 100) / 10).toFixed(1) + "s"
                          : "5.0s",
                  ),
              ),
            h.div
              .class("mig-line", "mig-code")
              .children(
                current && h.span(current.iso.slice(11)),
                current && h.span("Ref " + Identity.digest(current.ref).slice(0, 10)),
              ),
            h.div
              .attr("role", "status")
              .attr("data-tone", blocked ? "error" : stopped ? "warn" : live ? "ok" : "neutral")
              .children(
                blocked
                  ? "IndexedDB is required for the live tree run."
                  : fired
                    ? "ReviewSla fired on V2 → " +
                      fired.state +
                      ' ("' +
                      fired.reason +
                      '") · seq #' +
                      fired.seq
                    : stopped
                      ? "Stopped after leaf commit"
                      : live && kept
                        ? "V2 active · Original V1 deadline kept (same Ref; fresh V2 timer would wait 60s)"
                        : "Decision leaf · V1 timer armed",
              ),
            frame.error && h.pre.attr("tabindex", "0").children(frame.error),
          ),
          proof &&
            h.details
              .class("mig-details")
              .children(
                h.summary("Inspect IndexedDB epoch & receipts"),
                h.div.class("mig-json").children(h.pre.attr("tabindex", "0").children(h.code(proof))),
              ),
        )
    },
  }),
  controls,
  { local: true },
)
export const treeUpgrade: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Runs a real 3-level Graph -> Node -> Decision tree in browser IndexedDB, upgrading cleanly or stopping after the Decision leaf commits, letting BrowserStatechartEngine recover open reservations on restart and resuming the same epoch without re-committing Decision, returning AlreadyMigrated on a subsequent retry, and firing the original 5-second V1 ReviewSla instead of V2's 60-second timer.",
  render: (h, key) => Tree(h, { key, props: {} }),
}
