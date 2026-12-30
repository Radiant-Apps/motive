import { Effect } from "effect"
import { button, commandPanel, type UI } from "../CommandPanel.js"
import { bench, scenarios, type View } from "./bench.js"
import { styles } from "./styles.js"

const ms = (n: number) => n + " ms"

function timeline(h: UI, s: View) {
  const { now, live, generations, reader } = s
  const last = generations.at(-1)
  const end = Math.max(250, Math.ceil(Math.max(last?.deadline ?? 0, now) / 50) * 50)
  const position = (time: number) => (100 * time) / end + "%"
  const span = (from: number, to: number) => ({ left: position(from), width: position(to - from) })
  return h.div.class("ex-time").children(
    h.div.class("ex-row").children(
      h.strong.class("ex-clock").children(ms(now)),
      h.code(s.state),
      h.span("Codes ", h.b(s.open ? "Open" : "Closed")),
      live &&
        h.strong
          .class("ex-alarm")
          .attr("data-detached", String(live.detached))
          .children(live.detached ? "Detached" : "Attached", " · ", ms(live.deadline!)),
    ),
    h.div
      .class("ex-axis")
      .attr("aria-hidden", "true")
      .children(
        last &&
          h.span
            .class("ex-life")
            .attr("data-ended", String(!!last.winner))
            .style(span(last.start, last.end ?? last.deadline))
            .children(),
        live &&
          h.span
            .class("ex-pin")
            .style({ left: position(live.deadline!) })
            .children(ms(live.deadline!)),
        reader && h.span.class("ex-reader").style(span(reader.start, now)).children(),
        h.span
          .class("ex-now")
          .style({ left: position(now) })
          .children(),
      ),
    h.div
      .class("ex-scale")
      .attr("aria-hidden", "true")
      .children(Array.from({ length: 6 }, (_, i) => h.span(ms((end * i) / 5)))),
    h.div
      .class("ex-history")
      .attr("role", "status")
      .children(
        generations.length === 0 && "No live code yet.",
        generations.map(({ winner, end }, i) =>
          h.span("gen-" + (i + 1) + " · ", h.b(winner ?? "Pending"), end !== undefined && " at " + ms(end)),
        ),
        reader && h.strong("Reader since " + ms(reader.start)),
      ),
  )
}

function wire(h: UI, s: View) {
  return h.div.class("ex-wire").children(
    h.div
      .class("ex-row")
      .children(
        h.h4("Settlement wire"),
        h.div
          .class("ex-modes")
          .children(
            button(h, "auto", "Auto-deliver", { pressed: !s.held }),
            button(h, "hold", "Hold in wire", { pressed: s.held }),
          ),
      ),
    s.packets.length === 0 && h.div.class("ex-empty").children("Hold calls to deliver them in any order."),
    s.packets.map(({ call, deliveries }) => {
      const name = call._tag + " #" + call.order
      return h.div
        .key(call.commit.id)
        .class("ex-packet")
        .attr("data-held", String(!deliveries))
        .children(
          h.div.children(
            h.strong(name),
            deliveries ? " · Delivered" : " · Pending",
            " · ",
            h.code(call.key),
            call.evidence && h.code(" · " + JSON.stringify(call.evidence)),
            h.div.class("ex-id").children("commit.id ", h.code(call.commit.id)),
          ),
          button(h, "deliver-" + call.order, (deliveries ? "Replay " : "Deliver ") + name),
        )
    }),
    h.div
      .class("ex-stores")
      .attr("role", "status")
      .children(
        h.div.children(h.strong("Checks commit.id only"), h.code(s.naive ?? "Empty")),
        h.div.children(
          h.strong("Resource.orderedSettlement"),
          h.code(s.cell ? JSON.stringify(s.cell, null, 2) : "Empty"),
          h.span("loadMaterial calls · ", h.b(String(s.loads))),
        ),
        s.decision && h.div.class("ex-decision").children(s.decision),
      ),
  )
}

function draw(h: UI, s: View) {
  const interrupted = s.state === "Interrupted"
  return h.div.class("ex-body").children(
    timeline(h, s),
    h.div.class("ex-controls").children(
      h.div.class("ex-actions").children(
        button(h, "read", "Try reading code-1", { disabled: !!s.reader }),
        button(h, "publish", s.generations.length ? "Republish code-1" : "Publish code-1", {
          disabled: !s.open || !!s.reader,
        }),
        button(h, "finish", "Finish reader", { disabled: !s.reader }),
        button(h, "ack", "Acknowledge (gate A)", { disabled: !s.open }),
      ),
      h.div
        .class("ex-result")
        .attr("role", "status")
        .children(
          h.strong(s.admission ? "Last read · " + s.admission : "No read yet"),
          h.span(s.readers + " active · acquire calls " + s.acquired + " · handler runs " + s.handler),
          s.release && h.b("Grant released · " + s.release),
        ),
      h.div
        .class("ex-actions")
        .children(
          button(h, "tick", "Advance +40 ms"),
          button(h, "expire", "Jump to deadline", { disabled: !s.live }),
          button(h, "close", s.open ? "Exit Open" : "Re-enter Open", { disabled: interrupted }),
          button(h, "interrupt", "Interrupt Venue", { disabled: interrupted }),
          button(h, "stale", "Inject old alarm", { disabled: !s.live || s.generations.length < 2 }),
        ),
      h.div.attr("role", "status").children(s.notice),
      h.div
        .class("ex-row")
        .children(
          button(h, "policy", "Consume on success", { pressed: s.consume }),
          h.span("Changing policy starts a fresh run."),
        ),
    ),
    h.div
      .class("ex-presets")
      .children(
        h.strong("Start from a scenario"),
        h.div.class("ex-actions").children(scenarios.map(([id, label]) => button(h, id, label))),
      ),
    wire(h, s),
  )
}

export const expirationLab = commandPanel(
  "retention-timeline",
  "Retention timeline",
  "An unpublished key fails admission as Expired. Republish while live to keep the first deadline. Deliver an old Expire after a new Publish to compare both stores.",
  Effect.map(
    Effect.sync(bench),
    (step) => (action) =>
      Effect.sync(() => {
        const view = step(action)
        return (h: UI) => draw(h, view)
      }),
  ),
  { prefix: "ex", loading: "Starting Venue…", styles },
)
