import { Effect } from "effect"
import { button, commandPanel, type UI } from "../CommandPanel.js"
import { bench, retentionScenarios, wireScenarios, type View } from "./bench.js"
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
        Array.from({ length: 4 }, (_, i) =>
          h.span
            .class("ex-tick")
            .style({ left: (i + 1) * 20 + "%" })
            .children(),
        ),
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
        h.code("code-1 (v" + s.version + ")"),
        generations.map(({ winner, end }, i) =>
          h.span("gen-" + (i + 1) + " · ", h.b(winner ?? "Pending"), end !== undefined && " at " + ms(end)),
        ),
        reader && h.strong("Reader since " + ms(reader.start)),
      ),
  )
}

function wire(h: UI, s: View) {
  const current = s.cell?._tag === "Published" ? s.cell.value : undefined
  const diverged = current !== s.naive
  return h.div.class("ex-wire").children(
    h.div
      .class("ex-actions")
      .children(wireScenarios.map(([id, label]) => button(h, id, label, { pressed: id === s.scenario }))),
    s.packets.map(({ call, deliveries, material }) => {
      const split = call.commit.id.indexOf(",") + 1
      const name = call._tag + " #" + call.order
      return h.div
        .key(call.commit.id)
        .class("ex-packet")
        .attr("data-held", String(!deliveries))
        .children(
          h.div.children(
            h.strong(name),
            deliveries ? " · Delivered" : " · Pending",
            deliveries > 1 && " ×" + deliveries,
            " · ",
            h.code(material ?? call.key),
            call.evidence && h.div.children("Evidence ", h.code(JSON.stringify(call.evidence))),
            h.div
              .class("ex-id")
              .children(
                "commit.id ",
                h.code(call.commit.id.slice(0, split), h.wbr, call.commit.id.slice(split)),
              ),
          ),
          button(h, "deliver-" + call.order, (deliveries ? "Replay " : "Deliver ") + name),
        )
    }),
    h.div
      .class("ex-stores")
      .attr("role", "status")
      .attr("aria-atomic", "true")
      .children(
        h.div
          .attr("data-diverged", String(diverged))
          .children(
            h.strong("Checks commit.id only"),
            h.code(s.naive ?? "Empty"),
            diverged && h.b(s.naive ? "Restored the deleted code" : "Deleted the new code"),
          ),
        h.div.children(
          h.strong("Resource.orderedSettlement"),
          h.code(current ?? "Empty"),
          s.cell &&
            h.span(
              s.cell._tag,
              " · order ",
              String(s.cell.order),
              " · ",
              h.span("loadMaterial calls " + s.loads),
            ),
        ),
        h.div.class("ex-decision").children(s.decision),
      ),
  )
}

function retention(h: UI, s: View) {
  const running = s.state !== "Interrupted"
  const readLabel = s.beforePublication ? "Before publication" : "Last read"
  return h.div.class("ex-body").children(
    h.div
      .class("ex-actions ex-presets")
      .attrs({ role: "group", "aria-label": "Retention scenario" })
      .children(
        retentionScenarios.map(([id, label]) => button(h, id, label, { pressed: id === s.scenario })),
      ),
    h.div.class("ex-display").children(
      timeline(h, s),
      h.div
        .class("ex-result")
        .attr("data-outcome", s.readOutcome)
        .attr("role", "status")
        .children(
          s.readOutcome && h.strong(readLabel + " · " + s.readOutcome),
          h.span(s.readers + " active · acquire " + s.acquired + " · handler " + s.handler),
          s.release && h.b("Grant released · " + s.release),
        ),
      h.div.class("ex-notice").attr("role", "status").children(s.notice),
    ),
    h.div.class("ex-controls").children(
      h.div
        .class("ex-policy")
        .attrs({ role: "group", "aria-label": "Retention policy" })
        .children(
          button(h, "retain", "Retain", { pressed: !s.consume }),
          button(h, "consume", "Consume on success", { pressed: s.consume }),
        ),
      h.div
        .class("ex-actions")
        .children(
          s.reader
            ? button(h, "finish", "Finish reader", { active: true })
            : button(h, "read", "Try reading code-1", { active: s.open }),
          s.open && !s.reader && button(h, "publish", "Republish code-1"),
          s.open && button(h, "ack", "Acknowledge (gate A)"),
          s.live && s.generations.length > 1 && button(h, "stale", "Inject old alarm"),
        ),
      h.div
        .class("ex-actions ex-secondary")
        .children(
          (running || s.live) && button(h, "tick", "Advance +40 ms"),
          s.live && button(h, "expire", "Jump to deadline"),
          running && button(h, "close", s.open ? "Exit Open" : "Re-enter Open"),
          running && button(h, "interrupt", "Interrupt Venue"),
        ),
    ),
  )
}

function instrument(draw: typeof retention, initial: string) {
  return Effect.map(
    Effect.sync(bench),
    (step) => (action: string) =>
      Effect.sync(() => {
        const view = step(action === "Start" ? initial : action)
        return (h: UI) => draw(h, view)
      }),
  )
}

export const expirationLab = commandPanel(
  "retention-timeline",
  "Retention timeline",
  "An unpublished key fails admission as Expired. Republishing a live key keeps its first deadline.",
  instrument(retention, "first"),
  { prefix: "ex", loading: "Starting Venue…", styles },
)

export const settlementWire = commandPanel(
  "settlement-wire",
  "Settlement wire",
  "Deliver a late Expire or Publish to compare a store that checks only commit.id with Resource.orderedSettlement.",
  instrument(wire, "late-expire"),
  { prefix: "ex", loading: "Preparing calls…" },
)
