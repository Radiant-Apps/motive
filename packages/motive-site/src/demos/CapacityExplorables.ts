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
      h.div
        .class("cp-segments")
        .children(
          button(h, "pause", "Pause at 0", { pressed: capacity === 0 }),
          button(h, "shrink", "Resize to 2", { pressed: capacity === 2 }),
          button(h, "grow", "Grow to 4", { pressed: capacity === 4 }),
        ),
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
          const waiting = row.status === "Waiting" && row.serviceClass === "background"
          const fence = limit !== undefined && waiting && row.overtakes >= limit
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
                ),
              h.div.class("cp-state").children(h.strong(row.status), h.span(row.serviceClass)),
              h.div
                .class("cp-counts")
                .children(
                  limit !== undefined &&
                    (waiting || row.overtakes > 0) &&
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
  "Five jobs, 2p each. Pause at 0, grow to 4, then release transcode-01 and preview-cut."

function narrate(books: readonly Book[], tieWon: boolean) {
  const bounded = books[2]!
  if (bounded.group.capacity === 0) return "Paused at 0. Existing grants stay in force."
  if (tieWon) return "At finish 4, export-4k wins by arrival order."
  if (bounded.history.includes("export-4k")) return "Bounded grants export-4k. Strict skips it."
  if (bounded.history.includes("preview-cut")) return "One overtake puts a fence at export-4k."
  return "transcode-01 holds both permits."
}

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
          h.div
            .class("cp-body")
            .children(
              h.div.class("cp-prompt").children(comparisonPrompt),
              h.div
                .class("cp-console")
                .children(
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
                  h.div.class("cp-notice").attr("role", "status").children(narrate(books, tieWon)),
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
      Effect.map(step(action), ({ book, holder, waiter, probe, decision, outcome }) => (h: UI) => {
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
                  h.strong(
                    capacity
                      ? holder.permits + " of " + capacity + " held"
                      : holder.permits + " held · paused at 0",
                  ),
                  h.div
                    .class("cp-meter")
                    .attrs({
                      "aria-hidden": "true",
                      "data-draining": holder.permits > capacity ? "true" : undefined,
                    })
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
              h.div
                .class("cp-outcome")
                .attrs({ "data-decision": decision })
                .children(
                  probe && h.code(probe),
                  h.strong(
                    outcome ||
                      (waiter
                        ? "Waiting for gpu-a. Later requests must wait too."
                        : "Try a probe to see whether it can run."),
                  ),
                ),
            ),
        )
      }),
  ),
  { prefix: "cp", loading: "Starting RenderStudio…", styles },
)
