import { Identity, type Engine } from "@radiantops/motive/driver"
import { Cause, Effect, Queue, References, Result, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, renderInline, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import type { Run } from "./activation.js"
import { compare, destination, presets, type Revision } from "./orders.js"
import { styles } from "./styles.js"

const title = "Release Diff & Activation Check"
const labels: Record<Revision, string> = {
  control: "Unchanged control",
  stable: "Rename + stableId",
  unmarked: "Rename (no stableId)",
  field: "Rename field",
  type: "Change field type",
  topology: "Add child state",
}
const diagnostics: Record<Exclude<Revision, "control">, string> = {
  stable: "`Packed` became `Boxed`. The path changed even though `stableId` kept the state and timer IDs.",
  unmarked: "`Boxed` has no `stableId`. The rename changed the path, state ID and timer mount ID.",
  field: "V1 saved `units`. V2 expects `count`, so the field names in the manifests differ.",
  type: `The field name \`units\` matched, but V2’s string schema rejected \`units: 2\`. Migration bumps lineage to \`${destination("type").build}\`.`,
  topology:
    "`Packed` became a compound state. V2 needs its initial child, `Packed.Sealed`, in the configuration.",
}
const actions = ["migrate", "dispatch"] as const
type Action = (typeof actions)[number]
class Frame extends Schema.Class<Frame, { readonly brand: unique symbol }>("ReleaseFrame")({
  key: Schema.Literals(presets),
}) {
  run?: Run
  actions?: Queue.Queue<Action>
  migrated?: Effect.Success<Run["migrate"]>
  sent?: Effect.Success<Run["dispatch"]>
  error?: string
}
class Open extends Command.Service<Open>()("@radiantops/motive-site/ReleaseActivation", {
  args: { key: Schema.Literals(presets) },
  success: Frame,
  stream: true,
  mode: "switch",
}) {}
// A preset owns one database. Switching releases or navigating away closes
// the command scope, including the active generation and its timer.
const live = Open.toLayer(({ key }) =>
  typeof window === "undefined"
    ? Stream.empty
    : Stream.callback<Frame>((frames) =>
        Effect.gen(function* () {
          const { activate } = yield* Effect.promise(() => import("./activation.js"))
          const run = yield* activate(window.indexedDB, key)
          const actions = yield* Queue.bounded<Action>(1)
          const show = (extra: Partial<Frame>) =>
            Queue.offerUnsafe(frames, Object.assign(new Frame({ key }), { run, actions }, extra))
          let migrated
          show({})
          if (Result.isFailure(run.read)) {
            if ((yield* Queue.take(actions)) !== "migrate") return
            migrated = yield* run.migrate
            show({ migrated })
          }
          if ((yield* Queue.take(actions)) !== "dispatch") return
          const sent = yield* run.dispatch
          show({ ...(migrated && { migrated }), sent })
        }).pipe(
          Effect.provideService(References.MinimumLogLevel, "None"),
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              if (!Cause.hasInterruptsOnly(cause))
                Queue.offerUnsafe(
                  frames,
                  Object.assign(new Frame({ key }), { error: String(Cause.squash(cause)) }),
                )
            }),
          ),
        ),
      ),
)
type UI = SiteView<Frame | Revision | Action>
function diff(h: UI, key: Revision) {
  const { before, after, initial, rules, same } = compare(key)
  const a = before.states[1]!
  const b = after.states[1]!
  const v1 = before.mounts[0]!
  const v2 = after.mounts[0]!
  const row = (label: string, left: string, right: string, hideSame = false) =>
    !(hideSame && left === right) &&
    h.div
      .attr("data-changed", left === right ? "false" : "true")
      .children(
        h.dt(label),
        h.dd.children(breakIdentifier(h, left)),
        h.dd.children(breakIdentifier(h, right)),
      )
  return h.div
    .class("rel-diff")
    .children(
      h.div.class("rel-columns").children(h.strong("Manifest"), h.strong("V1"), h.strong("V2")),
      h.dl.children(
        row("Build", before.lineage.build, after.lineage.build),
        row("State path", a.path, b.path),
        row("State ID", a.id, b.id),
        row("Kind", a.kind, b.kind, true),
        row("Fields", JSON.stringify(a.fields), JSON.stringify(b.fields)),
        row("Initial child", initial[0], initial[1], true),
        row("Mount ID", v1.id, v2.id),
        row("Owner", v1.owner, v2.owner, true),
      ),
      h.div
        .class("rel-summary")
        .children(
          h.span.children("Canonical manifest ", h.strong(same ? "Same" : "Changed")),
          h.span.children("ruleDigest ", h.strong(rules[0] === rules[1] ? "Same" : "Changed")),
        ),
    )
}
function evidence(h: UI, { key, run, migrated, sent, error }: Frame) {
  if (error) return h.div.attr("role", "alert").children(error)
  if (!run) return "Opening order-42 in IndexedDB…"
  const { before, read, write, head } = run
  const original = before.timers[0]!
  const live = migrated?.after ?? (Result.isSuccess(read) ? read.success : undefined)
  const timer = live?.timers[0]
  const kept = timer && timer.deadline === original.deadline && timer.ref === original.ref
  const failure = (problem: Engine.SnapshotError | Engine.SendError) =>
    problem._tag === "CheckpointIncompatible"
      ? problem._tag + " (" + problem.phase + ") · " + problem.artifact
      : problem._tag
  return [
    h.div
      .class("rel-outcome")
      .attr("data-good", live ? "true" : "false")
      .children(
        h.strong(
          sent
            ? sent.shipped.configuration.at(-1) + " #" + sent.shipped.seq
            : migrated
              ? migrated.receipt._tag + " #" + migrated.receipt.seq
              : live
                ? live._tag + " #" + live.seq
                : "Direct activation refused",
        ),
        h.span("order-42 · IndexedDB"),
      ),
    !live && key !== "control" && h.div.class("rel-diagnosis").children(renderInline(h, diagnostics[key])),
    h.dl
      .class("rel-facts")
      .children(
        h.dt("V1 checkpoint"),
        h.dd.children(before._tag + " #" + before.seq + " · " + JSON.stringify(before.states[1])),
        h.dt("V2 snapshot read"),
        h.dd(Result.isFailure(read) ? failure(read.failure) : read.success._tag + " #" + read.success.seq),
        write && [
          h.dt("V2 send attempt"),
          h.dd(Result.isFailure(write) ? failure(write.failure) : write.success.outcome),
        ],
        h.dt("Stored after activation"),
        h.dd("V1 checkpoint #" + head.seq),
        migrated && [
          h.dt("Migrated build"),
          h.dd(migrated.release.build),
          h.dt("Migration result"),
          h.dd(migrated.receipt._tag + " #" + migrated.receipt.sourceSeq + " → #" + migrated.receipt.seq),
        ],
        live && [
          h.dt("V2 configuration"),
          h.dd(live.configuration.slice(1).join(" → ") + " · " + JSON.stringify(live.states[1])),
        ],
        h.dt("PackTimeout"),
        h.dd.children(
          new Date(original.deadline!).toISOString(),
          h.span("Ref " + Identity.digest(original.ref).slice(0, 10)),
          live && h.strong(kept ? "Deadline and Ref retained" : "Deadline or Ref changed"),
        ),
        sent && [
          h.dt("Dispatch"),
          h.dd(sent.ack.outcome + " #" + sent.shipped.seq + " · " + sent.shipped.configuration.at(-1)),
        ],
      ),
    h.details.children(
      h.summary("Checkpoint evidence"),
      h.pre(
        JSON.stringify(
          {
            read: Result.isFailure(read) ? read.failure : read.success.seq,
            send: write && Result.isFailure(write) ? write.failure : sent?.ack.outcome,
            receipt: migrated?.receipt,
            lineage: migrated?.migrated.lineage.lineage,
            original: original.ref,
            retained: timer?.ref,
          },
          null,
          2,
        ),
      ),
    ),
  ]
}
const Activation = Component.provide(
  Html.component({
    name: "ReleaseActivation",
    props: Schema.Struct({}),
    model: Frame,
    message: Schema.Union([Schema.Literals(presets), Schema.Literals(actions), Frame]),
    restore: false,
  }).make({
    init: ($) => $.set(new Frame({ key: "stable" })).run(Open.make({ key: "stable" })),
    update($, message) {
      if (typeof message !== "string") return message
      if (message !== "dispatch" && message !== "migrate")
        return $.set(new Frame({ key: message })).run(Open.make({ key: message }))
      const { actions, key, run, migrated } = $.model
      if (!actions || !Queue.offerUnsafe(actions, message)) return $.model
      return Object.assign(new Frame({ key }), { run, migrated })
    },
    head: () => [HtmlHead.style(styles)],
    view(h, frame) {
      const { key, run, migrated, sent, actions } = frame
      const needsMigration = run && Result.isFailure(run.read) && !migrated
      return h.section
        .class("rel-lab")
        .attrs({ "data-explorable": "release-activation", "aria-label": title, "data-revision": key })
        .children(
          h.div
            .class("rel-head")
            .children(
              h.h3(title),
              h.button
                .attrs({ type: "button", "data-command": "reset" })
                .on("click", key)
                .children("Reset"),
            ),
          h.div
            .class("rel-presets")
            .attrs({ role: "group", "aria-label": "Order revision" })
            .children(
              presets.map((k) =>
                h.button
                  .key(k)
                  .attrs({
                    type: "button",
                    "aria-pressed": key === k ? "true" : "false",
                    "data-command": k,
                  })
                  .on("click", k)
                  .children(labels[k]),
              ),
            ),
          diff(h, key),
          h.div.class("rel-result").children(
            h.div
              .attrs({ role: "status", "aria-busy": actions || frame.error ? "false" : "true" })
              .children(evidence(h, frame)),
            !frame.error &&
              h.div.class("rel-actions").children(
                needsMigration &&
                  h.button
                    .attrs({ type: "button", "data-command": "migrate" })
                    .disabled(!actions)
                    .on("click", "migrate")
                    .children(breakIdentifier(h, "Run BrowserMigration.migrate", true)),
                h.button
                  .attrs({ type: "button", "data-command": "dispatch" })
                  .disabled(!actions || !!needsMigration || !!sent)
                  .on("click", "dispatch")
                  .children("Send Dispatch"),
              ),
          ),
        )
    },
  }),
  live,
)
export const releaseActivation: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Compare canonical manifests and try V2 activation on a live Order checkpoint in IndexedDB.",
  render: (h, key) => Activation(h, { key, props: {} }),
}
