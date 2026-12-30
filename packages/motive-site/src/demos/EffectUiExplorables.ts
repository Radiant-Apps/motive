import { Effect } from "effect"
import { button, instruments, type UI, type Draw, type Content } from "./scopedInstrument.js"
import { openPanels } from "./effectUi/lifetimes.js"
import { hydrate, openStream } from "./effectUi/resilience.js"
import { runPlay, runScene } from "./effectUi/testingBench.js"
import { styles } from "./effectUi/styles.js"

const instrument = instruments("EffectUI", "eui", "eui-lifetimes", styles)
const bar = (h: UI, ...children: (Content | false)[]) => h.div.class("eui-bar").children(...children)
const fact = (h: UI, name: string, value: string, detail?: string) =>
  h.div.children(h.dt(name), h.dd.children(value, detail && h.small(detail)))
const opening = (): Draw => (h) => h.div.class("eui-opening").children("Opening Ticket 42…")

const lifetimes = instrument("eui-lifetimes", "Who owns Ticket 42?", opening, (notify) =>
  Effect.map(openPanels(notify), ({ panels, read }) => {
    const mounted = new Set(["A", "B", "C"])
    let fresh = false
    return (action) =>
      Effect.map(read, (s): Draw => {
        if (action === "shared" || action === "fresh") fresh = action === "fresh"
        if (["A", "B", "C"].includes(action)) {
          if (mounted.has(action)) mounted.delete(action)
          else mounted.add(action)
        }
        return (h) => {
          const row = (key: string, title: string) => {
            const visible = mounted.has(key)
            return h.div
              .class("eui-row")
              .key(key)
              .children(
                h.div.class("eui-label").children(h.b(key), h.span(title)),
                visible
                  ? panels[key === "B" && fresh ? "fresh" : key]!(h)
                  : h.span.class("eui-off").children("Unmounted"),
                button(h, key, (visible ? "Unmount" : "Mount") + " " + key),
              )
          }
          return h.div.children(
            h.dl
              .class("eui-strip")
              .attr("role", "status")
              .children(
                fact(
                  h,
                  "Active changes streams",
                  String(s.opens - s.closes),
                  "opens: " + s.opens + " · closes: " + s.closes,
                ),
                fact(h, "Resident Ticket #42", s.resident),
                fact(h, "Last onResult", s.receipt),
                fact(h, "C · Private instance", s.local),
              ),
            h.div
              .class("eui-switch")
              .children(
                h.span("Panel B"),
                bar(
                  h,
                  button(h, "shared", "Shared AtomRegistry", true, !fresh),
                  button(h, "fresh", "Fresh AtomRegistry", true, fresh),
                ),
              ),
            row("A", "Ticket header"),
            row("B", "Triage controls"),
            row("C", "Local scratchpad"),
          )
        }
      })
  }),
)

type Live = Effect.Success<ReturnType<Effect.Success<typeof openStream>>>
type Hydrated = Effect.Success<ReturnType<typeof hydrate>>
function network(h: UI, s: Live) {
  const down = s.elapsed !== undefined
  const online = !down && s.allowed
  const paused = s.paused
  return h.div.children(
    h.dl
      .class("eui-grid")
      .attr("role", "status")
      .children(
        fact(h, "Owner render branch", s.owner),
        fact(h, "Status badge", s.status, s.confirmation ?? "Status frames: " + s.frames),
        fact(
          h,
          "Status session floor",
          "seq #" + s.floor,
          s.after === undefined ? "First subscription" : "Last open after.seq: " + s.after,
        ),
        fact(
          h,
          "Outage · status stream",
          (s.elapsed ?? 0) + "s / 30s · opens: " + s.opens,
          !s.allowed
            ? "Access revoked · 10s later"
            : s.assignedOffline
              ? "Server handled Assign #" + s.assignedOffline
              : undefined,
        ),
      ),
    h.div
      .class("eui-actions")
      .children(
        bar(
          h,
          button(h, "assign", "Assign Sam", online && !paused),
          paused
            ? button(h, "resume", "Resume ticket", online)
            : button(h, "pause", "Pause ticket", online),
          button(h, "audit", "Log audit + readAfter", online),
        ),
        bar(
          h,
          button(h, "drop", "Drop connection", online),
          button(h, "15", "+15s", down),
          button(h, "30", "+30s", down),
          button(h, "restore", "Restore connection", down),
          button(h, "revoke", "Revoke access", online),
          down && !paused && button(h, "offline", "Assign Ada while offline", !s.assignedOffline),
        ),
      ),
  )
}
function handoff(h: UI, s: Hydrated) {
  return h.div.children(
    h.dl
      .class("eui-grid")
      .attr("role", "status")
      .children(
        fact(h, "SSR HTML", s.html, "Server frames: " + s.frames + (s.closed ? " (closed)" : " (open)")),
        fact(h, "Hydration resume", "after.seq: " + s.after, "Same DOM button adopted: " + s.sameNode),
        fact(
          h,
          "Browser output",
          String(s.text) + (s.seq ? " · seq #" + s.seq : ""),
          "Opens after 10s: " + s.opens,
        ),
        fact(h, "ChartUI.mounted births", "Server: " + s.serverBirths + " → Client: " + s.clientBirths),
      ),
    h.div
      .class("eui-actions")
      .children(
        bar(
          h,
          button(h, "advance", "Assign Ada in flight", true, s.scenario === "advance"),
          button(h, "fail", "First stream fails", true, s.scenario === "fail"),
          button(h, "denied", "Revoke before hydration", true, s.scenario === "denied"),
        ),
      ),
  )
}
const viewsAndSsr = instrument("eui-views", "Projected ticket Views", opening, () =>
  Effect.map(openStream, (dispatch) => {
    let result: Hydrated | undefined
    let showServer = false
    return (action) =>
      Effect.gen(function* () {
        if (action === "server" || action === "live") showServer = action === "server"
        if (showServer && (!result || action !== "server"))
          result = yield* hydrate(action === "server" ? "advance" : action)
        const stream = yield* dispatch(action)
        const draw: Draw = (h) =>
          h.div.children(
            h.div
              .class("eui-switch")
              .children(
                bar(
                  h,
                  button(h, "live", "Disconnects & readAfter", true, !showServer),
                  button(h, "server", "SSR & hydration", true, showServer),
                ),
              ),
            showServer && result ? handoff(h, result) : network(h, stream),
          )
        return draw
      })
  }),
)

type Scene = Effect.Success<ReturnType<typeof runScene>>
type Play = Effect.Success<ReturnType<typeof runPlay>>
function testingView(scene?: Scene, play?: Play): Draw {
  return (h) => {
    function output(result: Scene | Play | undefined, label: string) {
      return h.dl
        .attr("role", "status")
        .children(
          fact(h, "DOM text", result?.text ?? "Not run"),
          h.div
            .attr("data-failed", String(result?.failed ?? false))
            .children(h.dt(label), h.dd(result?.verdict ?? "Not run")),
        )
    }
    return h.div
      .class("eui-pair")
      .children(
        h.div
          .class("eui-case")
          .children(
            h.strong("scene + expectSend"),
            h.span("Simulator snapshot · no engine or layer"),
            bar(
              h,
              button(h, "scene", "Click Assign"),
              button(h, "absent", "Check Paused"),
              button(h, "wrong", "Assert the wrong payload"),
            ),
            output(scene, "Forward command"),
          ),
        h.div
          .class("eui-case")
          .children(
            h.strong("layer + play"),
            h.span("Live memory engine · TestHost.settle"),
            bar(
              h,
              button(h, "play", "Assign → Pause → close scope"),
              button(h, "leak", "Leave onResult pending"),
            ),
            output(play, "Scope close" + (play ? " · pending: " + play.pending : "")),
          ),
      )
  }
}
const testing = instrument("eui-testing", "Test the ticket panel", testingView, () => {
  let scene: Scene | undefined
  let play: Play | undefined
  return Effect.succeed((action: string) =>
    Effect.gen(function* () {
      if (action === "play" || action === "leak") play = yield* runPlay(action === "leak")
      else if (action !== "start") scene = yield* runScene(action)
      return testingView(scene, play)
    }),
  )
})
export const effectUiExplorables = { lifetimes, viewsAndSsr, testing }
