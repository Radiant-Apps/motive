import { Effect } from "effect"
import { breakIdentifier } from "../../components/Html.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { openHistory, openReaders, visibleRows } from "./runtime.js"
import { styles } from "./styles.js"

function line(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(value))
}

type Readers = Effect.Success<ReturnType<Effect.Success<typeof openReaders>>>
function readers(s: Readers): Draw {
  const unborn = s.seq === undefined
  const rows = s.rows.slice(-visibleRows)
  return (h) =>
    h.div.children(
      h.div
        .class("cr-actions")
        .children(
          button(h, "read", "Read snapshot"),
          button(h, "start", "Start", { active: unborn }),
          button(h, "assign", "Assign Mina", { active: s.state === "Unassigned" }),
          button(h, "note", "View send AddNote", { active: s.state === "Assigned" && !s.note }),
          button(h, "resolve", "Resolve"),
          button(h, "discard", "Discard Assign", { disabled: !unborn }),
        ),
      h.div
        .class("cr-summary")
        .attr("role", "status")
        .children(h.strong("Ticket/42 · " + s.status + (s.seq ? " #" + s.seq : "")), h.code(s.outcome)),
      h.div.class("cr-readings").children(
        h.dl
          .class("cr-instance")
          .children(
            line(h, "Active state", s.state ?? "No instance"),
            s.seq !== undefined && line(h, "client.changes", "#" + s.rows.at(-1)?.seq),
            line(h, "Private note", s.note ?? "None"),
            line(
              h,
              "client.timeline()",
              s.timeline.length ? "Latest #" + s.timeline.at(-1) : "{ entries: [] }",
            ),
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
                h.code.children(breakIdentifier(h, s.before.trusted, true)),
                h.code.children(breakIdentifier(h, s.before.view, true)),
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
        .children(line(h, "client.snapshot", s.snapshot), s.wire && line(h, "Encoded owner", s.wire)),
      h.div.class("cr-actions").children(
        button(h, "confirm", "Confirm after last receipt", {
          disabled: !s.receipt,
          active: !!s.note && !s.confirmation,
        }),
        button(h, "mismatch", s.closed ? "Read past terminal" : "Try ticket 43’s position", {
          disabled: unborn,
        }),
      ),
      h.div
        .class("cr-result")
        .attr("role", "status")
        .children(
          h.code("view.read"),
          h.span(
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
  const strip = Array.from(
    { length: Math.min(visibleRows, s.head) },
    (_, i) => s.head - Math.min(visibleRows, s.head) + 1 + i,
  )
  return (h) =>
    h.div.children(
      h.div
        .class("cr-actions")
        .children(
          button(h, "note", "Add private note", { disabled: s.done, active: !s.done }),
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
              button(h, "resume", "Resume from saved cursor"),
              button(h, "future", "Try future cursor"),
              button(h, "recover", "Recover", { active: !!s.gap }),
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
          h.div
            .class("cr-options")
            .children(button(h, "page", (next ? "Next page from #" : "Page from #") + (next ?? 1))),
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
