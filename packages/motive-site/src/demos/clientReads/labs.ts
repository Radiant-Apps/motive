import { Effect } from "effect"
import { breakIdentifier } from "../../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { openHistory, openReaders, visibleRows } from "./runtime.js"
import { styles } from "./styles.js"

function line(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(value))
}

type Readers = Effect.Success<ReturnType<Effect.Success<typeof openReaders>>>
function nextRead(s: Readers, mismatch: boolean) {
  if (s.seq === undefined) return "start"
  if (s.closed) return mismatch ? "confirm" : "mismatch"
  if (s.state === "Unassigned") return "assign"
  if (!s.note) return "note"
  return !s.confirmation || mismatch ? "confirm" : "resolve"
}

function readers(s: Readers): Draw {
  const unborn = s.seq === undefined
  const rows = s.rows.slice(-visibleRows)
  const mismatch = s.confirmation?.endsWith("PositionMismatch") ?? false
  const primary = nextRead(s, mismatch)
  const latest = s.timeline.at(-1)
  const changes = rows.at(-1)?.seq
  const positions =
    latest === s.seq && changes === s.seq
      ? s.snapshot
      : [s.snapshot, "#" + changes, "#" + latest].join(" · ")
  const warning = s.outcome === "NotStarted" || s.outcome === "Refused"
  const error = ["InstanceNotStarted", "EventRefused", "InstanceEnded"].includes(s.outcome)
  return (h) =>
    h.div.children(
      h.div
        .class("cr-actions")
        .children(
          button(h, "start", "Start", { active: primary === "start" }),
          button(h, "assign", "Assign Mina", { active: primary === "assign" }),
          button(h, "note", "Add private note", { active: primary === "note" }),
          button(h, "resolve", "Resolve", { active: primary === "resolve" }),
        ),
      h.div
        .class("cr-summary")
        .attr("role", "status")
        .children(
          h.strong("Ticket/42 · " + s.status),
          h.code
            .attrs({ "data-tone": warning ? "warning" : error ? "error" : undefined })
            .children(s.outcome),
        ),
      h.div.class("cr-readings").children(
        h.dl
          .class("cr-instance")
          .children(
            line(h, "Active state", s.state ?? "No instance"),
            line(h, "Private note", s.note ?? "None"),
          ),
        h.div.class("cr-streams").children(
          h.div
            .class("cr-pair")
            .children(
              h.div.children(
                h.strong("Trusted client"),
                h.code.children(breakIdentifier(h, "client.observe(owner)")),
              ),
              h.div.children(
                h.strong("Customer View"),
                h.code.children(breakIdentifier(h, 'view.observe("owner")')),
              ),
            ),
          s.before &&
            h.div
              .class("cr-pair")
              .children(
                h.code.attr("data-tone", "error").children(breakIdentifier(h, s.before.trusted, true)),
                h.code.attr("data-tone", "error").children(breakIdentifier(h, s.before.view, true)),
              ),
          s.rows.length > rows.length && h.div("Latest commits"),
          rows.map(({ seq, client, view }) =>
            h.div
              .key(String(seq))
              .class("cr-pair")
              .attr("data-seq", String(seq))
              .children(
                h.code("#" + seq + "  " + client),
                view
                  ? h.code("#" + seq + "  " + view)
                  : h.span.class("cr-quiet").children("Quiet · same owner"),
              ),
          ),
          s.closed && h.div.class("cr-pair").children(h.span("Stream closed"), h.span("Stream closed")),
        ),
      ),
      h.dl
        .class("cr-wire")
        .children(
          unborn
            ? [
                h.div.children(
                  h.dt("client.snapshot"),
                  h.dd.attr("data-tone", "error").children(s.snapshot),
                ),
                line(h, "client.timeline()", "{ entries: [] }"),
              ]
            : [
                line(h, "snapshot · changes · timeline", positions),
                s.wire && line(h, "Encoded owner", s.wire),
              ],
        ),
      h.div.class("cr-actions").children(
        button(h, "confirm", "Confirm after last receipt", {
          disabled: !s.receipt,
          active: primary === "confirm",
        }),
        button(h, "mismatch", s.closed ? "Read past terminal" : "Try ticket 43’s position", {
          disabled: unborn,
          active: primary === "mismatch",
        }),
      ),
      h.div
        .class("cr-result")
        .attr("role", "status")
        .children(
          h.code("view.read"),
          h.span
            .attrs({ "data-tone": mismatch ? "error" : undefined })
            .children(
              s.confirmation ?? (s.receipt ? "Last receipt #" + s.receipt.seq : "No command receipt yet"),
            ),
        ),
    )
}

export const readersLab = commandPanel(
  "ticket-readers",
  "Who sees the private note?",
  "Follow each commit on the trusted client and the customer’s owner View.",
  Effect.map(openReaders, (dispatch) => (action) => Effect.map(dispatch(action), readers)),
  { prefix: "cr", styles, loading: "Binding Ticket/42…" },
)

type History = Effect.Success<ReturnType<Effect.Success<typeof openHistory>>>
function history(s: History): Draw {
  const next = s.page?.result.next
  const row = s.page?.result.entries[0]
  const event = row?.event
  const tag =
    event && typeof event === "object" && "_tag" in event ? String(event._tag) : JSON.stringify(event)
  const first = s.retained[0]!
  const resume = s.after === undefined || first > s.saved + 1
  const primary = s.gap ? "recover" : resume ? "resume" : s.done ? "page" : "note"
  const strip = Array.from(
    { length: Math.min(visibleRows, s.head) },
    (_, i) => s.head - Math.min(visibleRows, s.head) + 1 + i,
  )
  return (h) =>
    h.div.children(
      h.div
        .class("cr-actions")
        .children(
          button(h, "note", "Add private note", { disabled: s.done, active: primary === "note" }),
          button(h, "resolve", "Resolve", { disabled: s.done }),
        ),
      h.div
        .class("cr-summary")
        .attr("role", "status")
        .children(
          h.strong("Ticket/42 · " + (s.done ? "Done" : "Running") + " #" + s.head),
          h.code("Saved cursor #" + s.saved),
        ),
      h.div.class("cr-strip").children(
        s.head > strip.length && h.span("…"),
        strip.map((seq) =>
          h.div
            .key(String(seq))
            .attr("data-pruned", String(seq < first))
            .children(
              seq < first ? h.s("#" + seq) : h.strong("#" + seq),
              h.span(seq < first ? "Pruned" : seq === s.head ? "Head" : "Retained"),
              seq === s.saved && h.span("Cursor"),
            ),
        ),
      ),
      h.div.class("cr-columns").children(
        h.div.children(
          h.strong("driver.changes"),
          h.div
            .class("cr-options")
            .children(
              button(h, "resume", "Resume from saved cursor", { active: primary === "resume" }),
              button(h, "future", "Try future cursor"),
              button(h, "recover", "Recover", { active: primary === "recover" }),
            ),
          h.div
            .class("cr-output")
            .attr("role", "status")
            .children(
              s.after === undefined
                ? h.span("Resume to read the next commit.")
                : [
                    h.code("after: { seq: " + s.after + " }"),
                    s.gap
                      ? h.div
                          .class("cr-gap")
                          .children(
                            h.strong("ChangesHistoryGap"),
                            h.code("expected: " + s.gap.expected + ", observed: " + s.gap.observed),
                          )
                      : h.div.class("cr-tail").children(
                          s.recovered && h.span("Recovered from snapshot #" + s.after),
                          s.received.length > 0 &&
                            h.code(
                              (s.received.length > visibleRows ? "Latest " : "Received ") +
                                s.received
                                  .slice(-visibleRows)
                                  .map((seq) => "#" + seq)
                                  .join(", "),
                            ),
                          h.span(
                            s.closed
                              ? "Stream closed"
                              : "Listening after #" + (s.received.at(-1) ?? s.after),
                          ),
                        ),
                  ],
            ),
        ),
        h.div.children(
          h.strong("client.timeline"),
          h.div.class("cr-options").children(
            button(h, "page", (next ? "Next page from #" : "Page from #") + (next ?? 1), {
              active: primary === "page",
            }),
          ),
          h.div
            .class("cr-output")
            .attr("role", "status")
            .children(
              !s.page
                ? h.span("Page from #1 to find the oldest retained step.")
                : [
                    h.code("fromSeq: " + s.page.fromSeq + ", limit: 1"),
                    row
                      ? h.dl.children(
                          line(h, "seq", "#" + row.seq),
                          line(h, "event", tag),
                          line(h, "provenance", row.provenance._tag),
                          line(h, "snapshot", String(row.snapshot._tag)),
                        )
                      : h.code("entries: []"),
                    h.code("next: " + String(next)),
                  ],
            ),
        ),
      ),
    )
}

export const historyLab = commandPanel(
  "ticket-history",
  "Which steps can you still read?",
  "Resume a driver stream and page the same retained history independently.",
  Effect.map(openHistory, (dispatch) => (action) => Effect.map(dispatch(action), history)),
  { prefix: "cr", loading: "Starting Ticket/42…" },
)
