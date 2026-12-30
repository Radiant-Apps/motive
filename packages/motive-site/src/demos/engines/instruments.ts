import { Effect, Scope } from "effect"
import type { Explorable } from "../../contracts.js"
import { button, instruments, type Draw, type UI } from "../scopedInstrument.js"
import { initial, openBench, type Bench, type Commit } from "./memory.js"
import type { Session, openResident } from "./resident.js"
import { styles } from "./styles.js"

const instrument = instruments("Engines", "eng", "commit-bench", styles)
function fact(h: UI, label: string, value: string) {
  return h.div.children(h.dt(label), h.dd(value))
}

function projection(h: UI, s: Bench, commit: Commit) {
  const before = s.cut === "before"
  const handed = s.cut === "handoff"
  const projected = before ? commit.previous : commit.head
  const duty = before ? "No new duty" : commit.address + " · pending"
  return h.details.class("eng-compare").children(
    h.summary("Inspect atomic commit across hosts"),
    h.small(
      "Live execution on Memory in this tab. SQL and IndexedDB rows are projected from the captured decision. SQLite and PostgreSQL require Node.",
    ),
    h.div
      .class("eng-actions")
      .attrs({ role: "group", "aria-label": "Commit boundary" })
      .children(
        button(h, "before", "Before COMMIT", true, before),
        button(h, "after", "After COMMIT, before index write", true, s.cut === "after"),
        button(h, "handoff", "After shard handoff", true, handed),
      ),
    h.div
      .class("eng-columns")
      .children(
        h.div.children(
          h.h4("Cluster + SQL"),
          h.small("One SqlClient transaction"),
          h.dl.children(
            fact(h, "statechart_heads", projected),
            fact(h, "statechart_steps", before ? "No new step" : commit.head),
            fact(h, "statechart_receipts", before ? "No receipt" : commit.key),
            fact(h, "statechart_duties", duty),
            fact(h, "statechart_cluster_messages", before ? "No wakeup" : "Drain"),
            fact(h, "statechart_cluster_replies", before ? "No reply" : "Handled"),
          ),
          h.small(
            handed
              ? "Old runner: CommitExpectedHeadMismatch on a stale head. ProviderFence rejects the late index write with StaleProviderEpoch (epoch, start_id)."
              : before
                ? "Rollback leaves the previous head intact."
                : "After COMMIT, the index receives the duty’s idempotencyKey.",
          ),
        ),
        h.div.children(
          h.h4("Browser SharedWorker"),
          h.small("One IndexedDB readwrite transaction"),
          h.dl.children(
            fact(h, "heads", projected),
            fact(h, "steps", before ? "No new step" : commit.head),
            fact(h, "receipts", before ? "No receipt" : commit.key),
            fact(h, "duties", duty),
            fact(h, "meta.storeId", "Established at boot"),
            fact(h, "Web Lock", 'motive-browser/resident/["documents","guide"]'),
          ),
          h.small(
            handed
              ? "Shard handoff applies only to Cluster."
              : before
                ? "Aborting the transaction keeps the previous head."
                : "Dispatch follows tx.oncomplete.",
          ),
        ),
      ),
  )
}

function bench(h: UI, s: Bench) {
  const published = !!s.commit && !s.closed
  const started = s.timeline.length > 0
  return h.div.children(
    h.div
      .class("eng-actions")
      .attrs({ role: "group", "aria-label": "Document commands" })
      .children(
        button(h, "birth", "Start instance", !started),
        button(h, "publish", 'Publish edition 1 (key: "guide-1")', started && !published),
        button(h, "replay", 'Replay "guide-1"', published),
        button(h, "conflict", 'Send conflicting "guide-1" (edition 2)', published),
        button(h, "close", "Close Scope & reopen Memory", started),
      ),
    h.div
      .class("eng-toggle")
      .children(
        button(h, "hold", "Hold external sink", !s.closed && (!published || s.hold), s.hold),
        h.small(
          s.closed
            ? "Start a new instance to try again."
            : s.hold
              ? "Simulate a slow index"
              : "Index returns immediately",
        ),
      ),
    h.div
      .class("eng-outcome")
      .attrs({ role: "status", "data-error": String(s.closed || s.outcome.startsWith("Conflict")) })
      .children(s.outcome),
    h.dl
      .class("eng-grid")
      .attr("data-closed", String(s.closed))
      .children(
        fact(h, "Memory · Document/guide", s.head),
        fact(h, "Timeline", s.timeline.map((seq) => "#" + seq).join(" → ") || "Empty"),
        fact(h, "Receipt", published ? "Publish / " + s.commit?.key : "None"),
        fact(
          h,
          "Emit handler",
          published
            ? s.commit?.address + " × " + s.count + " · " + (s.hold ? "held" : "returned")
            : s.interrupted
              ? "Interrupted"
              : "None",
        ),
      ),
    s.commit &&
      h.details
        .class("eng-evidence")
        .children(
          h.summary("Captured decision & delivery"),
          h.dl.children(
            fact(h, "result.snapshot", s.commit.head),
            fact(h, "result.plan", s.commit.address),
            fact(h, "meta.messageId", s.commit.messageId),
            fact(h, "idempotencyKey", s.commit.delivery.idempotencyKey),
            fact(h, "event", JSON.stringify(s.commit.delivery.event)),
            fact(h, "stamp", JSON.stringify(s.commit.delivery.stamp)),
            fact(h, "provenance", JSON.stringify(s.commit.delivery.provenance)),
            fact(h, "redelivery", s.commit.delivery.redelivery),
          ),
        ),
    s.commit && projection(h, s, s.commit),
  )
}

export const commitBench: Explorable = {
  _tag: "Explorable",
  outcome: "Publish, replay the key and close the scope to inspect what survives.",
  ...instrument(
    "commit-bench",
    "Live Commit & Scope-Close Bench",
    () => (h) => bench(h, initial),
    () =>
      Effect.map(
        openBench,
        (dispatch) => (action) => Effect.map(dispatch(action), (s) => (h: UI) => bench(h, s)),
      ),
  ),
}

function worker(h: UI, s?: Session) {
  const enabled = !!s && !s.lost && !s.uncertain
  const identity = (label: string, id: Session["current"]) =>
    h.div.children(h.dt(label), h.dd(id.generation.slice(0, 8) + " / " + id.storeId.slice(0, 8)))
  return h.div.children(
    h.div
      .class("eng-intro")
      .children(
        "Two tab clients share one in-page worker host over MessageChannel. To simulate a crash, the host drops the reply after IndexedDB commits and retires the generation. Only the lab’s own database is cleared.",
      ),
    h.div
      .class("eng-actions")
      .attrs({ role: "group", "aria-label": "Worker controls" })
      .children(
        button(h, "connect", "Connect tabs", !s),
        button(
          h,
          "keyed",
          "Keyed Publish + kill worker mid-flight",
          enabled && !s?.published && !s?.interrupted,
        ),
        button(h, "reload", "Reload Tab A", enabled),
        button(h, "interrupt", "Unkeyed interrupt + kill worker mid-flight", enabled && !s?.interrupted),
        button(h, "inspect", "Inspect current head", !!s && !s.lost),
        button(h, "clear", "Clear IndexedDB & reconnect", enabled),
      ),
    h.div
      .class("eng-outcome")
      .attrs({ role: "status", "data-error": String(!!s && (s.lost || s.uncertain)) })
      .children(s?.outcome ?? "Connect tabs to start a live IndexedDB generation in this browser."),
    s &&
      h.div.class("eng-columns").children(
        h.div.children(
          h.h4("BrowserInspect"),
          h.small("Generation / storeId"),
          h.dl.children(
            s.prior && identity("Previous", s.prior),
            identity("Welcome", s.current),
            s.facts.map(([label, value]) => fact(h, label, value)),
          ),
          s.lost && h.small("Store changed. Reset to build a fresh client."),
          s.uncertain && h.small("Inspect the current head before acting again."),
          h.details.children(
            h.summary("Welcome IDs"),
            h.dl.children(
              fact(h, "generation", s.current.generation),
              fact(h, "storeId", s.current.storeId),
            ),
          ),
        ),
        h.div.children(
          h.h4("Live wire log"),
          h.small("Tab → worker · Tab ← worker"),
          h.ol.children(
            s.frames
              .filter((line) => !/Snapshot|Inspect|Heartbeat|Greeting|Hello/u.test(line))
              .slice(-10)
              .map((line) => h.li.attr("data-drop", String(line.includes("dropped"))).children(line)),
          ),
          h.details.children(
            h.summary("Wire history (" + s.frames.length + ")"),
            h.ol.children(s.frames.map((line) => h.li(line))),
          ),
        ),
      ),
  )
}

export const workerLab: Explorable = {
  _tag: "Explorable",
  outcome:
    "Drop a reply after commit, reconnect to the same store, then clear IndexedDB and compare the store IDs.",
  ...instrument(
    "worker-succession",
    "Worker Generation & Succession Lab",
    () => (h) => worker(h),
    () =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        let dispatch: Effect.Success<typeof openResident> | undefined
        return Effect.fnUntraced(function* (action: string) {
          if (action === "connect") {
            const module = yield* Effect.promise(() => import("./resident.js"))
            dispatch = yield* Effect.provideService(module.openResident, Scope.Scope, scope)
          }
          const state = dispatch ? yield* dispatch(action).pipe(Effect.timeout("12 seconds")) : undefined
          return ((h: UI) => worker(h, state)) satisfies Draw
        })
      }),
  ),
}
