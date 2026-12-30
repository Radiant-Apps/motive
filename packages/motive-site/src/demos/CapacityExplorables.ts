import { Effect } from "effect"
import { button, commandPanel, type UI } from "./CommandPanel.js"
import { openComparison, type Book } from "./capacity/disciplines.js"
import { openPool } from "./capacity/pool.js"
import { styles } from "./capacity/styles.js"
import { breakIdentifier } from "../components/Html.js"

function resize(h: UI, capacity: number, labeled = false) {
  return h.div
    .class("cp-actions")
    .attrs({ role: "group", "aria-label": "Capacity" })
    .children(
      labeled && h.strong("Capacity"),
      button(h, "pause", "Pause at 0", { disabled: capacity === 0 }),
      button(h, "shrink", "Resize to 2", { disabled: capacity === 2 }),
      button(h, "grow", "Grow to 4", { disabled: capacity === 4 }),
    )
}

function ledger(h: UI, { group, requests, held, history }: Book) {
  const { policy } = group
  const limit = policy._tag === "boundedPriority" ? policy.maximumOvertakes : undefined
  const label =
    policy._tag === "weightedFair"
      ? policy.weights.interactive + ":" + policy.weights.background
      : limit === undefined
        ? ""
        : String(limit)
  return h.section
    .class("cp-book")
    .attr("data-policy", policy._tag)
    .children(
      h.h4(breakIdentifier(h, policy._tag, true), label && "(" + label + ")"),
      h.div.class("cp-held").children(held + " of " + group.capacity + " held"),
      h.div.class("cp-requests").children(
        requests.map((row) => {
          const fence = limit !== undefined && row.status === "Waiting" && row.overtakes >= limit
          const finish = row.finish && (row.finish[1] === 1n ? String(row.finish[0]) : row.finish.join("/"))
          return h.div
            .key(row.key)
            .class("cp-row")
            .attrs({ "data-state": row.status, "data-fence": fence ? "true" : undefined })
            .children(
              h.div
                .class("cp-job")
                .children(
                  h.span.attr("aria-label", "Arrival " + row.arrival).children("#" + row.arrival),
                  h.code(row.key),
                  h.span(row.permits + "p"),
                ),
              h.div.class("cp-state").children(h.strong(row.status), h.span(row.serviceClass)),
              h.div
                .class("cp-counts")
                .children(
                  limit !== undefined &&
                    h.span
                      .class(row.overtakes ? "cp-overtaken" : "")
                      .children(
                        fence ? row.overtakes + "/" + limit + " fence" : "Overtakes " + row.overtakes,
                      ),
                  finish && h.span("Finish ", h.b(finish)),
                ),
            )
        }),
      ),
      h.div.class("cp-history").children(h.strong("Grant order"), h.ol(history.map((key) => h.li(key)))),
    )
}

const comparisonPrompt =
  "Pause at 0, grow to 4, then release transcode-01 and preview-cut to watch all four disciplines diverge."
export const comparison = commandPanel(
  "permit-ledger",
  "Four scheduling disciplines",
  "FIFO grants export-4k first after transcode-01. Bounded priority grants it after one overtake. Weighted fair grants it on the finish tie, while strict priority still has export-4k waiting.",
  Effect.map(
    openComparison,
    (step) => (action) =>
      Effect.sync(() => {
        const { books, capacity, tieWon, transcode, preview } = step(action)
        return (h: UI) =>
          h.div.class("cp-body").children(
            h.div.class("cp-prompt").children(comparisonPrompt),
            h.div
              .class("cp-toolbar")
              .children(
                resize(h, capacity),
                h.div
                  .class("cp-actions")
                  .children(
                    button(h, "transcode", "Release transcode-01", { disabled: !transcode }),
                    button(h, "preview", "Release preview-cut", { disabled: !preview }),
                  ),
              ),
            h.div
              .class("cp-notice")
              .attr("role", "status")
              .children(
                capacity === 0
                  ? "Capacity 0: active grants preserved"
                  : tieWon && "export-4k wins the Finish 4 tie on arrival order",
              ),
            h.div.class("cp-books").children(books.map((book) => ledger(h, book))),
          )
      }),
  ),
  { prefix: "cp", loading: "Starting four RenderStudio instances…", styles },
)

export const pool = commandPanel(
  "render-studio",
  "Contention in RenderStudio",
  "A three-permit probe exceeds capacity. At four permits, gpu-a stays exclusive and a waiter on gpu-a blocks gpu-b. Cancelling the waiter releases no grant.",
  Effect.map(
    openPool,
    (step) => (action) =>
      Effect.map(step(action), ({ book, holder, waiter, probe, outcome }) => (h: UI) => {
        const { capacity } = book.group
        return h.div.class("cp-body").children(
          h.div
            .class("cp-prompt")
            .children("Grow the pool and try gpu-b before and after queuing a waiter on gpu-a."),
          h.div.class("cp-controls").children(
            resize(h, capacity, true),
            h.div
              .class("cp-actions")
              .attrs({ role: "group", "aria-label": "Waiter" })
              .children(
                h.strong("Waiter"),
                button(h, "queue", "Queue 1p on gpu-a", { disabled: !!waiter }),
                button(h, "cancel", "Withdraw waiter", { disabled: !waiter }),
              ),
            h.div
              .class("cp-actions")
              .attrs({ role: "group", "aria-label": "FailFast probes" })
              .children(
                h.strong("FailFast probes"),
                button(h, "large", "Try 3p on gpu-b"),
                button(h, "same", "Try 1p on gpu-a"),
                button(h, "other", "Try 1p on gpu-b"),
              ),
          ),
          h.div
            .class("cp-results")
            .attr("role", "status")
            .children(
              h.div.class("cp-pool").children(
                h.div.class("cp-budget").children(
                  h.strong(capacity ? holder.permits + " of " + capacity + " held" : "Paused at 0"),
                  h.div
                    .class("cp-meter")
                    .attr("aria-hidden", "true")
                    .children(
                      Array.from({ length: Math.max(capacity, holder.permits) }, (_, i) =>
                        h.span.attrs({ "data-held": i < holder.permits ? "true" : undefined }).children(),
                      ),
                    ),
                ),
                h.div
                  .class("cp-grant")
                  .children(
                    h.strong("Granted"),
                    h.code(holder.key + " · " + holder.permits + "p exclusive"),
                  ),
                h.div
                  .class("cp-queue")
                  .children(
                    h.strong("FIFO head"),
                    waiter ? h.code(waiter.key + " · " + waiter.permits + "p waiting") : "Queue empty",
                  ),
              ),
              outcome && h.div.class("cp-outcome").children(probe && h.code(probe), h.strong(outcome)),
            ),
        )
      }),
  ),
  { prefix: "cp", loading: "Starting RenderStudio…", styles },
)
