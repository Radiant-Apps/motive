import { Effect } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { openChannels } from "./channels.js"
import { DeliveryQueue, label, refLabel } from "./cursor.js"
import { styles } from "./styles.js"

function metric(h: UI, name: string, value: string | number) {
  return h.div.children(h.dt(name), h.dd(String(value)))
}

function progress(h: UI, name: "fromChild" | "fromExternal", value: number) {
  return h.div.class("ce-meter").children(
    h.dt.children(name, h.span(name === "fromChild" ? "Child emission" : "Parent command")),
    h.dd.attr("data-channel", name).children(
      h.span
        .style({ "--percent": value + "%" })
        .attr("aria-hidden", "true")
        .children(),
      value + "%",
    ),
  )
}

type Channels = Effect.Success<ReturnType<Effect.Success<typeof openChannels>>>
function channels(s: Channels): Draw {
  return (h) =>
    h.div.children(
      h.div.class("ce-controls").children(
        h.div.class("ce-line").children(
          h.code("RenderJobChart.toLayer({ emits })"),
          h.button
            .attrs({
              type: "button",
              role: "switch",
              "aria-label": "External observer",
              "aria-checked": s.bound ? "true" : "false",
              "data-command": "toggle",
            })
            .on("click", "toggle")
            .children(s.bound ? "Bound" : "Omitted"),
        ),
        h.div
          .class("ce-actions")
          .children(
            button(h, "40", "Emit RenderProgress (40%)"),
            button(h, "80", "Emit RenderProgress (80%)"),
            button(h, "heartbeat", "Emit RenderHeartbeat"),
            button(h, "external", "Send plain RenderProgress (50%) to ExportJob"),
          ),
      ),
      h.div
        .class("ce-results")
        .attr("role", "status")
        .children(
          h.div.class("ce-tracks").children(
            h.div.children(
              h.div.class("ce-line").children(
                h.strong("External observer"),
                h.span
                  .class("ce-badge")
                  .attr("data-verdict", s.bound ? "Active" : "Unbound")
                  .children(s.bound ? "Active" : "Unbound · no duty queued"),
              ),
              !s.bound &&
                s.receipts.length > 0 &&
                h.div.class("ce-history").children("Received while Bound"),
              !s.receipts.length && h.div.class("ce-empty").children("No receipts yet."),
              s.receipts.map(({ event, idempotencyKey }) =>
                h.div
                  .class("ce-receipt")
                  .attr("data-prior", String(!s.bound))
                  .key(idempotencyKey)
                  .children(
                    h.div
                      .class("ce-line")
                      .children(h.code(event._tag), "percent" in event && h.span(event.percent + "%")),
                    h.details.children(
                      h.summary("idempotencyKey · " + idempotencyKey.slice(0, 8) + "…"),
                      h.code(idempotencyKey),
                    ),
                  ),
              ),
            ),
            h.div.children(
              h.div.class("ce-line").children(h.strong("Parent · ExportJob"), h.code("seq " + s.seq)),
              h.dl
                .class("ce-fields")
                .children(
                  progress(h, "fromChild", s.fromChild),
                  progress(h, "fromExternal", s.fromExternal),
                  metric(h, "childThrough", s.childThrough),
                ),
            ),
          ),
          h.div
            .class("ce-foot")
            .children(h.code("RenderJob.seq " + s.childSeq), h.code('documentId "guide"')),
        ),
    )
}

export const channelsLab = commandPanel(
  "emission-channels",
  "Who receives RenderProgress?",
  "Compare the external receipts with ExportJob after a heartbeat, a child emission and a plain parent send.",
  Effect.map(openChannels, (dispatch) => (action) => Effect.map(dispatch(action), channels)),
  { prefix: "ce", styles, loading: "Starting RenderJob…" },
)

function explain(q: DeliveryQueue) {
  const { index, decision, before } = q.last!
  if (index < 0)
    return (
      (q.member!.attempt === 2 ? "Attempt 2 keeps the same ref." : "Re-entry gave Renderer a new ref.") +
      (q.rows.length ? " Try an earlier packet." : " Emit #1 to start the new sequence.")
    )
  const packet = q.rows[index]!.packet
  const prior = before.children[0]
  switch (decision.outcome) {
    case "AlreadyTerminal":
      return "ExportJob ended in " + q.state + ". Reset to start another export."
    case "Stale":
      if (packet.ref !== prior?.ref) return "This packet belongs to the renderer that was replaced."
      if (packet.attempt !== prior.attempt)
        return "Attempt " + packet.attempt + " cannot update attempt " + prior.attempt + "."
      return "Renderer is " + prior.status + ". This attempt no longer accepts deliveries."
    case "Gap":
      return packet._tag === "ChildEmit"
        ? "Expected #" +
            (prior!.childThrough! + 1) +
            ", received #" +
            packet.n +
            ". Deliver the missing emission first."
        : "This packet needs childThrough to reach " +
            packet.through +
            ". It is still at " +
            prior!.childThrough +
            "."
    case "Duplicate":
      return "ExportJob already received this emission. The sequence stays at " + before.seq + "."
    default:
      if (packet._tag === "ChildRetry") return "The retry is scheduled. Fire it to start attempt 2."
      if (packet._tag === "ChildOutcome")
        return "ExportJob entered " + q.state + " with no missing emissions."
      return "Progress and childThrough committed together at seq " + q.frame.seq + "."
  }
}

function cursor(q: DeliveryQueue): Draw {
  const { member, canProduce, last } = q
  const waiting = member?.status === "Retrying"
  const finished = q.child._tag === "Done"
  const disconnected = q.child._tag === "Error"
  return (h) =>
    h.div.children(
      h.div.class("ce-controls").children(
        h.div
          .class("ce-note")
          .children(
            "Motive’s kernel makes the decisions. You choose packet order and advance the clock for one fixed retry.",
          ),
        h.div.class("ce-actions ce-steps").children(
          button(h, "first", q.emitted >= 1 ? "✓ Emitted #1" : "Emit #1 (40%)", {
            disabled: !canProduce || q.emitted !== 0,
            active: q.emitted >= 1,
          }),
          button(h, "second", q.emitted === 2 ? "✓ Emitted #2" : "Emit #2 (80%)", {
            disabled: !canProduce || q.emitted !== 1,
            active: q.emitted === 2,
          }),
          button(h, "finish", finished ? "✓ Finished" : "Finish render", {
            disabled: !canProduce,
            active: finished,
          }),
          button(
            h,
            "disconnect",
            disconnected
              ? "✓ Disconnected"
              : member?.attempt === 2
                ? "Disconnect (Error)"
                : "Disconnect & retry",
            {
              disabled: !canProduce,
              active: disconnected,
            },
          ),
          button(h, "retry", "Fire retry", { disabled: !waiting }),
          button(h, "replace", "Replace renderer", { disabled: !member }),
        ),
      ),
      h.div
        .class("ce-readout")
        .attr("role", "status")
        .children(
          h.div
            .class("ce-summary")
            .children(
              h.dl
                .attr("aria-label", "Parent")
                .children(
                  metric(h, "ExportJob", q.state),
                  metric(h, "seq", q.frame.seq),
                  metric(h, "progress", q.progress + "%"),
                  metric(h, "childThrough", member?.childThrough ?? "N/A"),
                ),
              h.dl
                .attr("aria-label", "Child")
                .children(
                  metric(h, "Renderer", member?.status ?? "Unmounted"),
                  metric(h, "attempt", member?.attempt ?? "N/A"),
                  metric(h, "ref", member ? refLabel(member.ref) : "N/A"),
                ),
            ),
          h.div
            .class("ce-decision")
            .children(
              last &&
                h.div
                  .class("ce-verdict")
                  .children(
                    h.strong
                      .class("ce-badge")
                      .attr("data-verdict", last.decision.outcome)
                      .children(last.decision.outcome),
                    h.code("committed: " + last.decision.committed),
                  ),
              h.span(last ? explain(q) : "Emit #1 and #2, then deliver #2 first. Try delivering #1 twice."),
            ),
        ),
      h.div.class("ce-queue").children(
        h.div
          .class("ce-line")
          .children(h.strong("Delivery queue"), h.span("Select a packet to deliver or replay it.")),
        !q.rows.length && h.div.class("ce-empty").children("No packets yet."),
        q.rows.map(({ packet, outcome }, i) =>
          h.button
            .key(String(i))
            .class("ce-row")
            .attrs({
              type: "button",
              "data-command": "deliver-" + i,
              "data-current": String(i === last?.index),
            })
            .on("click", "deliver-" + i)
            .children(
              h.code(label(packet)),
              h.span("Attempt " + packet.attempt + " · " + refLabel(packet.ref)),
              h.strong
                .class("ce-badge")
                .attr("data-verdict", outcome ?? "Pending")
                .children(outcome ?? "Pending"),
            ),
        ),
      ),
    )
}

export const cursorLab = commandPanel(
  "emission-cursor",
  "Deliver the renderer’s packets",
  "Send #2 before #1, replay a delivery or finish early. Retry and replace the renderer to test the old packets.",
  Effect.sync(() => {
    const queue = new DeliveryQueue()
    return (action: string) =>
      Effect.sync(() => {
        if (action.startsWith("deliver-")) queue.deliver(Number(action.slice(8)))
        else if (action === "replace" || action === "retry") queue.restart(action)
        else if (
          action === "first" ||
          action === "second" ||
          action === "finish" ||
          action === "disconnect"
        )
          queue.produce(action)
        return cursor(queue)
      })
  }),
  { prefix: "ce", loading: "Starting ExportJob…" },
)
