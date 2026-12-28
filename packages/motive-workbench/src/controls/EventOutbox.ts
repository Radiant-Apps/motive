import { Predicate, Schema } from "effect"
import type { WorkbenchOutboxItem } from "../Contracts.js"
import { surface } from "../workbench/Html.js"

export interface EventOutboxProps {
  readonly items: readonly WorkbenchOutboxItem[]
}
const marks = { pending: "○", delivering: "→", delivered: "✓", refused: "×", exhausted: "!" }

export const EventOutbox = surface(
  "MotiveEventOutbox",
  Schema.declare<EventOutboxProps>(
    (v): v is EventOutboxProps => Predicate.isObject(v) && Array.isArray(v.items),
  ),
  (h) =>
    h.section
      .class("mw-section mw-outbox")
      .attr("aria-label", "Delivery outbox")
      .children(
        h.h3.children("Outbox", h.span.class("mw-meta").children(String(h.props.items.length))),
        h.props.items.length === 0
          ? h.p.class("mw-meta").children("No deliveries.")
          : h.ol
              .class("mw-list")
              .children(
                h.props.items.map((item) =>
                  h.li
                    .key(item.id)
                    .children(
                      h.div
                        .class("mw-line")
                        .children(
                          h.span
                            .class("mw-token")
                            .attr("data-status", item.status)
                            .children(`${marks[item.status]} ${item.status}`),
                          h.span.children(`#${item.seq} · ${item.kind}`),
                          h.span
                            .class("mw-meta")
                            .children(`${item.attempts} ${item.attempts === 1 ? "attempt" : "attempts"}`),
                        ),
                      h.div
                        .class("mw-line")
                        .children(
                          h.code.children(item.destination),
                          h.span.class("mw-meta").children(item.id),
                        ),
                      item.lastError && h.p.class("mw-error").children(item.lastError),
                    ),
                ),
              ),
      ),
)
