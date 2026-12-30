import { Effect } from "effect"
import { button, instruments, type UI, type Draw, type Content } from "./scopedInstrument.js"
import { openPanels } from "./effectUi/lifetimes.js"
import { hydrate, openStream, streamActions } from "./effectUi/resilience.js"
import { runPlay, runScene } from "./effectUi/testingBench.js"
import { styles } from "./effectUi/styles.js"

const instrument = instruments("EffectUI", "eui", "eui-lifetimes", styles)
const bar = (h: UI, ...children: Content[]) => h.div.class("eui-bar").children(...children)
const fact = (h: UI, name: string, value: Content | string, detail?: string) =>
  h.div.children(h.dt(name), h.dd.children(value, detail && h.small(detail)))
type Tone = "ok" | "warn" | "error" | "muted"
const badge = (h: UI, text: string, tone: Tone) =>
  h.span.class("eui-badge").attr("data-tone", tone).children(text)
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
                  : h.div.class("eui-body").children(badge(h, "Unmounted", "muted")),
                button(h, key, (visible ? "Unmount" : "Mount") + " " + key),
              )
          }
          return h.div.children(
            h.div.class("eui-group").children(
              h.div
                .class("eui-ownership")
                .attr("role", "status")
                .children(
                  h.strong("ChartUI.view · borrowed"),
                  h.span("Resident Ticket #42"),
                  bar(h, badge(h, s.resident, "ok"), h.span("seq #" + s.seq), h.span(s.state)),
                ),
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
                  fact(h, "Last receipt", s.receipt),
                ),
              h.div
                .class("eui-switch")
                .children(
                  h.span("Panel B"),
                  bar(
                    h,
                    button(h, "shared", "Shared registry", true, !fresh),
                    button(h, "fresh", "Fresh registry", true, fresh),
                  ),
                ),
              row("A", "Ticket header"),
              row("B", "Triage controls"),
            ),
            h.div.class("eui-group", "eui-private").children(
              h.div
                .class("eui-ownership")
                .attr("role", "status")
                .children(
                  h.strong("ChartUI.mounted · private"),
                  h.div
                    .class("eui-bar")
                    .children(
                      badge(h, s.local, s.local === "Running" ? "ok" : "muted"),
                      s.localSeq !== undefined && h.span("seq #" + s.localSeq),
                    ),
                ),
              row("C", "Local scratchpad"),
            ),
          )
        }
      })
  }),
)

type Live = Effect.Success<ReturnType<Effect.Success<typeof openStream>>>
type Hydrated = Effect.Success<ReturnType<typeof hydrate>>
function network(h: UI, s: Live) {
  const group = (label: string, ...buttons: Content[]) =>
    h.div.attrs({ role: "group", "aria-label": label }).children(h.strong(label), bar(h, ...buttons))
  const down = s.elapsed !== undefined
  const enabled = streamActions(s)
  const tone = (value: string) => (value.includes("failure") ? "error" : down ? "warn" : "ok")
  return h.div.children(
    h.dl
      .class("eui-grid")
      .attr("role", "status")
      .children(
        fact(h, "Owner render branch", badge(h, s.owner, tone(s.owner))),
        fact(
          h,
          "Status badge",
          badge(h, s.status, tone(s.status)),
          s.confirmation ?? "Status frames: " + s.frames,
        ),
        fact(
          h,
          "Status session floor",
          "seq #" + s.floor,
          s.after === undefined ? "First subscription" : "Last open after.seq: " + s.after,
        ),
        !s.allowed
          ? fact(
              h,
              "Status stream",
              badge(h, "Access revoked", "error"),
              "retries after revoke (10s): " + s.retriesAfterRevoke,
            )
          : fact(
              h,
              "Status stream",
              badge(h, down ? s.elapsed + "s / 30s offline" : "Connected", down ? "warn" : "ok"),
              "Opens: " +
                s.opens +
                (s.assignedOffline ? " · Server handled Assign #" + s.assignedOffline : ""),
            ),
      ),
    h.div
      .class("eui-actions")
      .children(
        !s.allowed &&
          h.div.attr("role", "status").children("Session revoked. Use Reset to start a fresh session."),
        group(
          "Ticket actions",
          button(h, "assign", "Assign Sam", enabled.assign),
          s.paused
            ? button(h, "resume", "Resume ticket", enabled.resume)
            : button(h, "pause", "Pause ticket", enabled.pause),
          button(h, "audit", "Log audit + readAfter", enabled.audit),
        ),
        group(
          "Network & access faults",
          button(h, "drop", "Drop connection", enabled.drop),
          button(h, "15", "+15s", enabled["15"]),
          button(h, "30", "+30s", enabled["30"]),
          button(h, "restore", "Restore connection", enabled.restore),
          button(h, "revoke", "Revoke access", enabled.revoke),
          button(h, "offline", "Assign Ada while offline", enabled.offline),
        ),
      ),
  )
}
function handoff(h: UI, s: Hydrated) {
  return h.div.children(
    h.div
      .class("eui-actions", "eui-scenarios")
      .children(
        bar(
          h,
          button(h, "advance", "Assign Ada in flight", true, s.scenario === "advance"),
          button(h, "fail", "First stream fails", true, s.scenario === "fail"),
          button(h, "denied", "Revoke before hydration", true, s.scenario === "denied"),
        ),
      ),
    h.dl
      .class("eui-handoff")
      .attr("role", "status")
      .children(
        fact(
          h,
          "Server HTML",
          s.html,
          "Server frame: seq #" + s.serverSeq + (s.closed ? " (closed)" : " (open)"),
        ),
        fact(
          h,
          "In-flight commit",
          s.commit ? badge(h, "Assign Ada · seq #" + s.commit, "ok") : badge(h, "No new commit", "muted"),
          s.scenario === "denied"
            ? "Access revoked"
            : s.scenario === "fail"
              ? "Runtime stopped"
              : "Owner changed",
        ),
        fact(
          h,
          "Client resume",
          badge(h, String(s.text) + (s.seq ? " · seq #" + s.seq : ""), s.seq ? "ok" : "error"),
          "after.seq: " + s.after + " · Access checks: " + s.checks,
        ),
      ),
    h.div
      .class("eui-telemetry")
      .children(
        h.span("Stream opens: " + s.opens + " · retries (10s): " + (s.opens - 1)),
        h.span(
          s.adopted && !s.sameNode && !s.seq
            ? "DOM button: adopted, then replaced by failure"
            : "DOM button: " + (s.sameNode ? "adopted" : "replaced"),
        ),
        h.span("Scratchpad births · Server: " + s.serverBirths + " → Client: " + s.clientBirths),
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
        if (showServer && !result) result = yield* hydrate("advance")
        else if (showServer && ["advance", "fail", "denied"].includes(action))
          result = yield* hydrate(action)
        const stream = yield* dispatch(showServer ? "start" : action)
        const draw: Draw = (h) =>
          h.div.children(
            h.div
              .class("eui-switch", "eui-modes")
              .children(
                bar(
                  h,
                  button(h, "live", "Disconnects", true, !showServer),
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
function testingView(scene: Scene, play: Play, snapshot: string, live: string): Draw {
  return (h) => {
    function output(result: Scene | Play, label: string) {
      return h.dl
        .attr("role", "status")
        .children(
          fact(h, "Rendered text", result.text),
          h.div.children(
            h.dt.children(
              label,
              badge(h, result.failed ? "Failed" : "Passed", result.failed ? "error" : "ok"),
            ),
            h.dd.attr("data-failed", String(result.failed)).children(result.verdict),
          ),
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
              button(h, "scene", "Click Assign", true, snapshot === "scene"),
              button(h, "absent", "Check Paused", true, snapshot === "absent"),
              button(h, "wrong", "Assert the wrong payload", true, snapshot === "wrong"),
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
              button(h, "play", "Assign → Pause → close scope", true, live === "play"),
              button(h, "leak", "Leave the callback pending", true, live === "leak"),
            ),
            output(play, "Scope close · pending: " + play.pending),
          ),
      )
  }
}
const testing = instrument("eui-testing", "Test the ticket panel", opening, () =>
  Effect.gen(function* () {
    let snapshot = "scene"
    let live = "play"
    let scene = yield* runScene(snapshot)
    let play = yield* runPlay(false)
    return (action: string) =>
      Effect.gen(function* () {
        if (action === "play" || action === "leak") {
          live = action
          play = yield* runPlay(action === "leak")
        } else if (action !== "start") {
          snapshot = action
          scene = yield* runScene(action)
        }
        return testingView(scene, play, snapshot, live)
      })
  }),
)
export const effectUiExplorables = { lifetimes, viewsAndSsr, testing }
