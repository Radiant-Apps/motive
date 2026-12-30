import { Effect, Result, Schema } from "effect"
import { commandPanel, button, type Draw, type UI } from "./CommandPanel.js"
import { openInspector, surfaces, projections, tuple } from "./committedInspection/coldReadInspector.js"
import { openGuard } from "./committedInspection/coherenceGuard.js"
import { styles } from "./committedInspection/styles.js"

type Inspector = Effect.Success<ReturnType<Effect.Success<typeof openInspector>>>
type Guard = Effect.Success<ReturnType<Effect.Success<typeof openGuard>>>

function choices(h: UI, label: string, selected: string, options: readonly (readonly [string, string])[]) {
  return h.div
    .class("ci-options")
    .attrs({ role: "group", "aria-label": label })
    .children(
      h.span(label),
      h.div.children(options.map(([id, text]) => button(h, id, text, { pressed: selected === id }))),
    )
}
function fact(h: UI, label: string, value: string) {
  return h.div.children(h.dt(label), h.dd(value))
}

function inspect(s: Inspector): Draw {
  const { page, projection, instanceId, after, stats } = s
  const outbox = projection === "outboxPending"
  const fleet = projection === "instancesByStatus"
  const paged = outbox || fleet || projection === "parkJournal"
  return (h) =>
    h.div.children(
      h.div
        .class("ci-status")
        .children(h.span("Cold read · no chart registration"), h.span("Queries: " + stats.queries)),
      h.div.class("ci-controls ci-queries").children(
        fleet
          ? choices(h, "Fleet status", s.status, [
              ["running", "running"],
              ["parked", "parked"],
            ])
          : choices(h, "Target", instanceId, [
              ["42", "42 · running"],
              ["99", "99 · parked"],
              ["404", "404 · missing"],
            ]),
        choices(h, "Surface", s.surface, Object.entries(surfaces)),
        choices(
          h,
          "Projection",
          projection,
          projections.map((id) => [id, id]),
        ),
        projection === "steps" &&
          choices(h, "Step range", "from" + s.fromSeq, [
            ["from1", "1..2"],
            ["from2", "2..2"],
          ]),
      ),
      h.div
        .class("ci-result")
        .attr("role", "status")
        .children(
          h.code
            .class("ci-call")
            .children(
              page.call
                .split(/(after: \[\d+, \d+\])/u)
                .map((part, index) => (index === 1 ? h.span.class("ci-cursor").children(part) : part)),
            ),
          h.div
            .class("ci-return")
            .children(
              h.strong(page.shape),
              h.span
                .class("ci-count")
                .children(page.rows.length + (page.rows.length === 1 ? " row" : " rows")),
            ),
          page.rows.map((row) =>
            h.div
              .class("ci-row")
              .children(
                h.strong(row.title),
                row.status && h.span.attr("data-state", row.status).children(row.status),
                h.code(row.detail),
              ),
          ),
          page.comparison && h.div.class("ci-compare").children(page.comparison),
          h.details
            .key(page.call + s.surface)
            .children(
              h.summary("Returned JSON"),
              h.pre(page.value === undefined ? "undefined" : JSON.stringify(page.value, null, 2)),
            ),
        ),
      paged &&
        h.div.class("ci-page").children(
          outbox &&
            choices(h, "Limit", "limit" + s.limit, [
              ["limit1", "1"],
              ["limit2", "2"],
            ]),
          button(h, "first", "First page", { disabled: !after }),
          button(
            h,
            "next",
            page.next
              ? outbox
                ? "Next page · after: " + tuple(page.next)
                : "Next page"
              : "End of results",
            {
              disabled: !page.next,
              active: !!page.next,
            },
          ),
          outbox &&
            instanceId !== "404" &&
            s.limit === 1 &&
            button(h, "compare", "Compare seq-only cursor", { pressed: s.compare }),
        ),
    )
}

const saved = Schema.Struct({ assignee: Schema.String, note: Schema.Option(Schema.String) })
function guard(s: Guard): Draw {
  const { build, document, selected, live, window, projected, candidates } = s
  const shown = s.published.selected
  const view = shown.snapshot
  const assigned = view.facets.Assigned
  const details = assigned ? Schema.decodeSync(Schema.toCodecJson(saved))(assigned) : undefined
  const note = details?.note
  const digest = (value?: string | null) => value?.slice(0, 12) ?? "unavailable"
  const matches = shown.matchesChart
  const mixed = selected.seq !== live.seq
  const held = "Held (#" + shown.identity.seq + ") · "
  const gate = mixed
    ? "Hold · head #" + live.seq + " vs steps #" + selected.seq
    : Result.isFailure(window)
      ? "Hold · " + window.failure.reason
      : projected && Result.isFailure(projected)
        ? "Hold · " + projected.failure.reason
        : !matches
          ? "Degraded · rules digest mismatch"
          : "Show #" + shown.identity.seq
  return (h) =>
    h.div.children(
      h.div
        .class("ci-writer")
        .children(
          h.strong("Ticket/42"),
          button(
            h,
            "advance",
            live.seq === 2
              ? "Tab B: AddNote (#3)"
              : live.seq === 3
                ? "Tab B: Resolve (#4)"
                : "Tab B: Resolved (#4)",
            { disabled: live.seq === 4 },
          ),
          button(h, "refresh", "Refresh rows", { active: mixed }),
        ),
      h.div.class("ci-controls").children(
        choices(h, "Build artifact", build, [
          ["helpdesk-2", "Exact (helpdesk-2)"],
          ["publishing-1", "Namesake (publishing-1)"],
          ["helpdesk-v2", "Drifted rules (helpdesk-v2)"],
        ]),
      ),
      h.div
        .class("ci-evidence")
        .attr("role", "status")
        .children(
          h.dl.children(
            fact(
              h,
              "Live head",
              String(
                Schema.decodeUnknownSync(Schema.Array(Schema.String))(live.snapshot.configuration).at(-1),
              ) +
                " #" +
                live.seq,
            ),
            fact(
              h,
              "Cached step row",
              selected.chartName + "/" + selected.instanceId + " #" + selected.seq,
            ),
            fact(h, "Loaded artifact", document.chartName + " · " + build),
            fact(h, "model.rules / step.rules", digest(document.rules) + " / " + digest(selected.rules)),
            fact(
              h,
              "inspectSteps",
              Result.isFailure(window) ? window.failure.reason : window.success.length + " rows",
            ),
            fact(
              h,
              "projectInspection",
              projected && Result.isFailure(projected)
                ? "Err · " + projected.failure.reason
                : (s.held ? held : "Ok · ") +
                    "matchesChart: " +
                    matches +
                    (matches ? "" : " (rules hidden)"),
            ),
            fact(
              h,
              "projectStepCandidates",
              (s.held ? held : "") +
                (Result.isFailure(candidates)
                  ? candidates.failure.reason
                  : candidates.success.length === 1
                    ? "1 candidate"
                    : candidates.success.length + " candidates"),
            ),
          ),
          h.div.class("ci-published").children(
            h.div
              .class("ci-gate")
              .attr(
                "data-hold",
                s.held || !matches || (projected && Result.isFailure(projected)) ? "true" : "false",
              )
              .children(
                h.span("Coherence gate"),
                h.strong.attr("data-mixed", mixed ? "true" : undefined).children(gate),
              ),
            h.div
              .class("ci-visible")
              .children(
                h.span(s.held ? "Last valid render" : "Visible snapshot"),
                h.strong(shown.configuration.at(-1) + " #" + shown.identity.seq),
                h.div(details?.assignee ?? (typeof view.value === "string" ? view.value : "")),
                note?._tag === "Some" && h.div("“" + note.value + "”"),
                !matches && h.div.class("ci-notice").children("Rules unavailable for this build"),
              ),
          ),
        ),
    )
}

export const coldReadInspector = commandPanel(
  "cold-read-inspector",
  "Cold-Read Inspector",
  "Page from Pick to Label in commit #1, then compare a missing head through BrowserInspect and an in-process InspectRpc boundary.",
  Effect.map(openInspector, (dispatch) => (action) => Effect.map(dispatch(action), inspect)),
  { loading: "Opening Fulfillment/42…", prefix: "ci", styles },
)
export const coherenceGuard = commandPanel(
  "coherence-guard",
  "Build & Coherence Guard",
  "Advance Tab B, refresh rows, and switch builds to compare a held snapshot with a snapshot whose rules are unavailable.",
  Effect.map(openGuard, (dispatch) => (action) => Effect.map(dispatch(action), guard)),
  { loading: "Opening Ticket/42…", prefix: "ci" },
)
