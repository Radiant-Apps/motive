import { type Statechart, type OccurrenceMember, type Simulator, Violation } from "@radiantops/motive"
import { Cause, Effect, Option, Result, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import * as C from "../../lessons/wave2e/charts/coordinator.js"
import * as W from "./score-workers.js"
import * as P from "./publish-revision.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Sim<C extends Statechart.AnyStatechart> = Simulator.Simulator<C>
type Run<C extends Statechart.AnyStatechart> = {
  sim: Sim<C>
  retired?: OccurrenceMember
  failure?: Violation | Schema.SchemaError
  added: number
}

function lab<C extends Statechart.AnyStatechart>(
  id: string,
  title: string,
  outcome: string,
  start: Effect.Effect<Sim<C>, Violation | Schema.SchemaError>,
  apply: (run: Run<C>, command: string) => ReturnType<Sim<C>["crash"]> | undefined,
  draw: (h: UI, run: Run<C>) => View.Content<string>,
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
    run: Run<C> = { sim: Effect.runSync(start), added: 0 }
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    restore: false,
    message: Schema.String,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update({ model }, command) {
      const { cursor, revision } = model
      if (command === "reset") return { cursor: new Cursor(), revision: revision + 1 }
      const { sim, retired } = cursor.run
      const result = apply(cursor.run, command)
      if (!result) return model
      if (Result.isFailure(result))
        cursor.run = { sim, failure: result.failure, added: 0, ...(retired && { retired }) }
      else {
        const next = result.success
        const replaced =
          sim.snapshot.activities.find((old) =>
            next.snapshot.activities.some(
              (current) =>
                current.mount === old.mount && current.key === old.key && current.ref !== old.ref,
            ),
          ) ?? retired
        cursor.run = {
          sim: next,
          added: next.trace.length - sim.trace.length,
          ...(replaced && { retired: replaced }),
        }
      }
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "outcome-lanes" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      const { sim, failure, added } = cursor.run
      const last = sim.trace.at(-1)!
      const context =
        failure instanceof Violation && Array.isArray(failure.context) ? failure.context : undefined
      const result = failure ? "Failure" : last.op === "make" ? "Initial" : "Success"
      const verdict = failure ? failure._tag : [last.outcome, last.reason].filter(Boolean).join(" · ")
      return h.div
        .class("ao-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(
          h.div.class("ao-head").children(h.h3(title), button(h, "reset", "Reset")),
          draw(h, cursor.run),
          h.div
            .class("ao-trace")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(
              h.div
                .class("ao-result")
                .children(
                  h.span(result),
                  h.strong.attr("data-verdict", failure ? "Failure" : last.outcome).children(verdict),
                  context && h.code(JSON.stringify(context)),
                ),
              h.div.class("ao-counts").children(
                // This branch starts at epoch 1. A crash changes ownership before
                // the next Begin updates the snapshot's delivery cursor.
                id === "outcome-publication" &&
                  h.strong("epoch " + (1 + sim.trace.filter((row) => row.op === "crash").length)),
                h.span("seq " + sim.snapshot.seq),
                h.span("trace " + sim.trace.length + (result === "Initial" ? "" : " (+" + added + ")")),
              ),
              h.code(
                failure
                  ? "No trace entry"
                  : sim.trace
                      .slice(added ? -added : 0)
                      .map((row) => row.op + " · " + row.outcome)
                      .join(" → "),
              ),
            ),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label: string, disabled = false) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-command": id })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}

function ref(h: UI, name: string, member?: OccurrenceMember) {
  return member
    ? h.details
        .class("ao-ref")
        .children(
          h.summary(name + " · rev " + member.revision + " · attempt " + member.attempt),
          h.code(member.ref),
        )
    : h.span.class("ao-empty").children(name + " · none")
}

function state(h: UI, site: string, member?: OccurrenceMember) {
  return h.div.class("ao-state").children(h.strong(site), h.code(member?.status ?? "Unmounted"))
}

export const lanes = lab(
  "outcome-lanes",
  "Coordinator",
  "Replace FetchRecord, deliver its retired ref, and settle IndexerSite independently.",
  C.start,
  ({ sim, retired }, action) => {
    const member = sim.snapshot.activities[0]
    switch (action) {
      case "replace":
        if (member) return sim.send(C.Replace.make({}))
        break
      case "retired":
        if (member && retired) return sim.resolve(C.FetchRecord, "old record", { ref: retired.ref })
        break
      case "resolve":
        if (member) return sim.resolve(C.FetchRecord, "record 42", { ref: member.ref })
        break
      case "reject":
        if (member) return sim.reject(C.FetchRecord, Cause.fail("timeout"), { ref: member.ref })
        break
      case "late":
        return sim.resolve(C.FetchRecord, "late record")
      case "child":
        return sim.resolveChild(C.IndexerSite, "indexed")
      case "offline":
        return sim.rejectChild(C.IndexerSite, Cause.fail("offline"))
    }
  },
  (h, { sim, retired }) => {
    const s = sim.snapshot
    const activity = s.activities[0]
    const child = s.children[0]
    const fetched = Option.getOrUndefined(s.at(C.Fetched))
    const unavailable = Option.getOrUndefined(s.at(C.Unavailable))
    const indexed = Option.getOrUndefined(s.at(C.Indexed))
    const blocked = Option.getOrUndefined(s.at(C.Blocked))
    return h.div.class("ao-pair").children(
      h.div.class("ao-lane").children(
        state(h, "FetchRecord", activity),
        h.code
          .class("ao-phase")
          .attr("data-tone", fetched ? "success" : unavailable ? "error" : "running")
          .children(
            fetched
              ? "Fetched · " + fetched.record
              : unavailable
                ? "Unavailable · " + unavailable.reason
                : "Fetching",
          ),
        ref(h, "Live ref", activity),
        ref(h, "Retired ref", retired),
        h.div
          .class("ao-actions")
          .children(
            button(h, "replace", "Replace", !activity),
            button(h, "retired", "Resolve retired ref", !activity || !retired),
            button(h, "resolve", "Resolve live ref", !activity),
            button(h, "reject", "Reject live ref", !activity),
            button(h, "late", "Resolve after settlement", !!activity),
          ),
      ),
      h.div.class("ao-lane").children(
        state(h, "IndexerSite", child),
        h.code
          .class("ao-phase")
          .attr("data-tone", indexed ? "success" : blocked ? "error" : "running")
          .children(
            indexed
              ? "Indexed · " + indexed.result
              : blocked
                ? "Blocked · " + blocked.reason
                : "Delegating",
          ),
        ref(h, "Child ref", child),
        h.code("childThrough · " + (child?.childThrough ?? "none")),
        h.div
          .class("ao-actions")
          .children(
            button(h, "child", 'resolveChild · "indexed"', !child),
            button(h, "offline", 'rejectChild · "offline"', !child),
          ),
      ),
    )
  },
)

export const workers = lab(
  "outcome-workers",
  "Workers",
  "Compare a missing key, an invalid score and a stale ref. Watch beta while alpha restarts.",
  W.start,
  ({ sim, retired }, action) => {
    const key = "alpha"
    const alpha = sim.snapshot.activities.find((m) => m.key === key)
    switch (action) {
      case "omit":
        return sim.resolve(W.Workers, 10)
      case "invalid":
        if (alpha?.status === "Running") return sim.resolve(W.Workers, -1, { key })
        break
      case "restart":
        return sim.send(W.RestartAlpha.make({}))
      case "old":
        if (retired && alpha?.status === "Running")
          return sim.resolve(W.Workers, -1, { key, ref: retired.ref })
        break
      case "score":
        if (alpha?.status === "Running") return sim.resolve(W.Workers, 42, { key, ref: alpha.ref })
        break
    }
  },
  (h, { sim, retired }) => {
    const { roster, scores, errors } = Option.getOrThrow(sim.snapshot.at(W.Board))
    const member = (key: string) => sim.snapshot.activities.find((m) => m.key === key)!
    const running = member("alpha").status === "Running"
    return h.div.children(
      h.div
        .class("ao-actions ao-probes")
        .children(
          button(h, "omit", "Omit key · 10"),
          button(h, "invalid", "Resolve alpha · −1", !running),
          button(h, "restart", "Restart alpha"),
          button(h, "old", "Resolve old alpha ref · −1", !retired || !running),
          button(h, "score", "Resolve alpha · 42", !running),
        ),
      h.div.class("ao-pair").children(
        roster.map((key) => {
          const row = member(key)
          return h.div
            .class("ao-lane")
            .key(key)
            .children(
              state(h, key, row),
              h.code
                .class("ao-phase")
                .attr("data-tone", row.status === "Running" ? "running" : errors[key] ? "error" : "success")
                .children(
                  row.status === "Running" && scores[key] !== undefined
                    ? "Board.scores." + key + " · " + scores[key]
                    : "Score · " + (scores[key] ?? errors[key] ?? "none"),
                ),
              ref(h, "Ref", row),
              key === "alpha" && retired && ref(h, "Retired ref", retired),
            )
        }),
      ),
    )
  },
)

export const publication = lab(
  "outcome-publication",
  "Manual publication",
  "Confirm a committed revision after a crash or replace the writer before confirming.",
  P.start,
  ({ sim }, action) => {
    switch (action) {
      case "publish":
        return sim.resolve(P.Write, { head: 7 })
      case "crash":
        return sim.crash()
      case "rewrite":
        return sim.send(P.Rewrite.make({}))
      case "confirm": {
        const { ref, attempt, provider, path, keyId } = sim.pendingPublications[0]!
        return sim.confirmPublication({ ref, attempt, provider, path, keyId })
      }
    }
  },
  (h, { sim }) => {
    const write = sim.snapshot.activities[0]
    const saved = Option.getOrUndefined(sim.snapshot.at(P.Saved))
    // Keep the original revision available even after its writer leaves the snapshot.
    const revisions = new Map<string, number>()
    for (const { step } of sim.trace) {
      const writer = step?.snapshot.activities[0]
      if (writer?.status === "Publishing") revisions.set(writer.ref, writer.revision)
    }
    const pending = sim.pendingPublications
    return h.div.children(
      h.div
        .class("ao-actions ao-probes")
        .children(
          button(h, "publish", "Resolve Write · 7", write?.status !== "Running"),
          button(h, "crash", "crash()", !write),
          button(h, "rewrite", "Replace Write", write?.status !== "Publishing"),
          button(
            h,
            "confirm",
            pending.length > 1
              ? "confirmPublication() · rev " + revisions.get(pending[0]!.ref)
              : "confirmPublication()",
            !pending.length,
          ),
        ),
      h.div.class("ao-pair").children(
        h.div.class("ao-lane").children(
          state(h, "Write", write),
          h.code
            .class("ao-phase")
            .attr("data-tone", saved ? "success" : "running")
            .children(saved ? "Saved · head " + saved.head : "Writing"),
          ref(h, "Live ref", write),
        ),
        h.div.class("ao-lane").children(
          h.strong("pendingPublications"),
          pending.length === 0 && h.code("None"),
          pending.map((entry) =>
            h.details
              .key(entry.ref)
              .class("ao-ref")
              .children(
                h.summary(
                  "Pending publication",
                  h.span
                    .class("ao-publication")
                    .children(
                      entry.path.join(".") +
                        " · key " +
                        JSON.stringify(entry.key) +
                        " · rev " +
                        revisions.get(entry.ref) +
                        " · attempt " +
                        entry.attempt,
                    ),
                ),
                h.dl
                  .class("ao-fields")
                  .children(
                    Object.entries(entry).map(([field, value]) =>
                      h.div
                        .key(field)
                        .children(
                          h.dt(field),
                          h.dd(typeof value === "string" ? value : JSON.stringify(value)),
                        ),
                    ),
                  ),
              ),
          ),
        ),
      ),
    )
  },
)
