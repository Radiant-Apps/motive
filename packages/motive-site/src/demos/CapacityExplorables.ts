import { Effect } from "effect"
import { button, commandPanel, type UI } from "./CommandPanel.js"
import { cases } from "./capacity/boundary.js"
import { openComparison, type Book } from "./capacity/disciplines.js"
import { openPool } from "./capacity/pool.js"
import { styles } from "./capacity/styles.js"
import { breakIdentifier } from "../components/Html.js"

function resize(h: UI, capacity: number) {
  return h.div
    .class("cp-actions")
    .attrs({ role: "group", "aria-label": "Resize pool" })
    .children(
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
                  h.span.attr("aria-label", "Order " + row.order).children("#" + row.order),
                  h.code(row.key),
                  h.span(row.permits + "p"),
                ),
              h.div.class("cp-state").children(h.strong(row.status), h.span(row.serviceClass)),
              h.div
                .class("cp-counts")
                .children(
                  h.span(fence ? row.overtakes + "/" + limit + " fence" : "Overtakes " + row.overtakes),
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
        const { books, capacity, complete, transcode, preview } = step(action)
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
              .class("cp-summary")
              .attr("role", "status")
              .children(
                h.strong("Capacity " + capacity),
                h.span("Permits held · " + books.map((b) => b.held).join(" / ")),
                complete && h.strong.class("cp-done").children("Complete · export-4k wins the tie"),
              ),
            h.div.class("cp-books").children(books.map((book) => ledger(h, book))),
          )
      }),
  ),
  { prefix: "cp", loading: "Starting four RenderStudio instances…", styles },
)

function readout(h: UI, name: string, value: string | number) {
  return h.div.children(h.dt(name), h.dd(breakIdentifier(h, String(value), true)))
}
export const pool = commandPanel(
  "render-studio",
  "Contention in RenderStudio",
  "A three-permit probe exceeds capacity. At four permits, gpu-a stays exclusive and a waiter on gpu-a blocks gpu-b. Cancelling the waiter releases no grant. Matching claims share one grant, while mismatched options and two waiting keys fail admission.",
  Effect.map(
    openPool,
    (step) => (action) =>
      Effect.map(step(action), (state) => (h: UI) => {
        const { book, waiting, held, result, probe, runs, released, withdrawn, complete, input } = state
        return h.div.class("cp-body").children(
          h.div
            .class("cp-prompt")
            .children(
              'Probe 3 permits at capacity 2, grow to 4, probe "gpu-a" (Busy from exclusive: true), queue a Wait on "gpu-a", confirm "gpu-b" is head-of-line blocked, then cancel out of Queued.',
            ),
          h.div.class("cp-toolbar").children(
            resize(h, book.group.capacity),
            h.div
              .class("cp-actions")
              .children(
                button(h, "queue", "Queue 1p Wait on gpu-a", { disabled: !!waiting.length }),
                button(h, "cancel", "Leave Queued (Cancel)", { disabled: !waiting.length }),
              ),
            h.div
              .class("cp-actions")
              .attrs({ role: "group", "aria-label": "FailFast" })
              .children(
                button(h, "large", "Probe 3p on gpu-b"),
                button(h, "same", "Try 1p on gpu-a"),
                button(h, "other", "Try 1p on gpu-b"),
              ),
          ),
          h.div
            .class("cp-results")
            .attr("role", "status")
            .children(
              h.div
                .class("cp-summary")
                .children(
                  h.strong("Held " + held + " of " + book.group.capacity),
                  h.span("HoldNode · gpu-a"),
                  h.code("exclusive: " + book.group.exclusive),
                  complete && h.strong.class("cp-done").children("Complete · waiter withdrawn"),
                ),
              h.dl
                .class("cp-facts")
                .children(
                  readout(h, "Last FailFast result", result),
                  readout(h, "Last probe", probe || "None"),
                  readout(h, "FailFast handler runs", runs),
                  readout(
                    h,
                    "Ledger waiting",
                    waiting.length ? waiting.length + " (" + waiting.join(", ") + ")" : 0,
                  ),
                  readout(h, "Withdrawn cleanly", withdrawn ? "Yes" : "No"),
                  readout(h, "Grants released (releaseGrant)", released),
                ),
            ),
          h.div.class("cp-input").children(
            h.h4("Multi-claim input boundary"),
            h.div
              .class("cp-actions")
              .attrs({ role: "group", "aria-label": "Activity input" })
              .children(
                Object.entries(cases).map(([id, label]) =>
                  button(h, id, label, { pressed: input.shape === id }),
                ),
              ),
            h.div
              .class("cp-verdict")
              .attr("role", "status")
              .children(
                h.div(input.fields.map((field) => h.code(field))),
                h.div(
                  h.strong(
                    input.diagnostic ? "Rejected" : "Admitted",
                    " · ",
                    input.grants === 1 ? "1 grant" : input.grants + " grants",
                  ),
                  h.code(
                    breakIdentifier(
                      h,
                      input.diagnostic ??
                        input.paths.length +
                          " paths · " +
                          input.paths.map((path) => JSON.stringify(path)).join(", "),
                      true,
                    ),
                  ),
                ),
              ),
          ),
        )
      }),
  ),
  { prefix: "cp", loading: "Starting RenderStudio…", styles },
)
