import { Effect, Exit, Scope } from "effect"
import type { Explorable } from "../../contracts.js"
import { button, instruments, type Draw, type UI } from "../scopedInstrument.js"
import { benchActions, initial, openBench, type Bench, type Commit } from "./memory.js"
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
  return h.details
    .class("eng-compare")
    .attr("open", s.closed ? "" : undefined)
    .children(
      h.summary("Inspect atomic commit across hosts"),
      h.small(
        "Live execution on Memory in this tab. SQL and IndexedDB rows are projected from the captured decision. SQLite and PostgreSQL require Node.",
      ),
      h.div
        .class("eng-actions")
        .attrs({ role: "group", "aria-label": "Commit boundary" })
        .children(
          button(h, "before", "Before COMMIT", true, before),
          button(h, "after", "After COMMIT", true, s.cut === "after"),
          button(h, "handoff", "Shard handoff", true, handed),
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
                ? "The old runner gets StaleEpochOrSequence on a stale head. ProviderFence rejects the late index write with StaleProviderEpoch (epoch, start_id)."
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
              fact(h, "Web Lock · database, namespace", 'motive-browser/resident/["documents","editor"]'),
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
  const enabled = benchActions(s)
  const published = !!s.commit && !s.closed
  return h.div.children(
    h.div
      .class("eng-actions")
      .attrs({ role: "group", "aria-label": "Document commands" })
      .children(
        button(h, "birth", "Start", enabled.birth),
        button(h, "publish", 'Publish ("guide-1")', enabled.publish),
        button(h, "replay", "Replay", enabled.replay),
        button(h, "conflict", "Conflict (ed. 2)", enabled.conflict),
        button(h, "close", "Close Scope", enabled.close),
      ),
    h.div.class("eng-toggle").children(
      h.button
        .attrs({
          type: "button",
          role: "switch",
          "aria-checked": s.hold ? "true" : "false",
          "data-command": "hold",
        })
        .disabled(!enabled.hold)
        .on("click", () => "hold")
        .children("Hold external sink"),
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
    s.closed &&
      s.commit &&
      h.div
        .class("eng-bridge")
        .children(
          "Memory reopened empty. SQL and IndexedDB would still hold the committed rows shown below.",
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

function workerActions(s?: Session) {
  const ready = !!s && !s.lost && !s.uncertain
  return {
    connect: !s,
    keyed: ready && !s.published && !s.interrupted,
    reload: ready,
    interrupt: ready && !s.interrupted,
    inspect: !!s && !s.lost,
    clear: ready,
    rebuild: !!s?.lost,
  }
}

function worker(h: UI, s?: Session) {
  const enabled = workerActions(s)
  const identity = (label: string, id: Session["current"]) =>
    h.div.children(
      h.dt(label),
      h.dd(
        id.generation.slice(0, 8) + " / ",
        s?.lost && id === s.current
          ? h.strong.class("eng-changed").children(id.storeId.slice(0, 8))
          : id.storeId.slice(0, 8),
      ),
    )
  return h.div.children(
    h.div
      .class("eng-intro")
      .children(
        "Two tabs share an in-page worker over MessageChannel. Publish and Interrupt simulate a crash by dropping the reply after IndexedDB commits and retiring the worker.",
      ),
    h.div
      .class("eng-actions")
      .attrs({ role: "group", "aria-label": "Worker controls" })
      .children(
        button(h, "connect", "Connect tabs", enabled.connect),
        button(h, "keyed", "Keyed Publish", enabled.keyed),
        button(h, "reload", "Reload Tab A", enabled.reload),
        button(h, "interrupt", "Interrupt", enabled.interrupt),
        button(h, "inspect", "Inspect head", enabled.inspect),
        button(h, "clear", "Clear IndexedDB & reconnect", enabled.clear),
      ),
    h.small.class("eng-clear-note").children("Only the lab’s own database is cleared."),
    h.div
      .class("eng-outcome")
      .attrs({ role: "status", "data-error": String(!!s && (s.lost || s.uncertain)) })
      .children(
        s?.outcome ?? "Connect tabs to start a live IndexedDB generation in this browser.",
        s?.lost &&
          h.div
            .class("eng-recover")
            .children(
              h.span("The storeId changed. The tab stopped before replaying old commands."),
              button(h, "rebuild", "Reset & build fresh client"),
            ),
      ),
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
              .map((line) => {
                const mismatch =
                  s.lost && line.includes("Welcome") && line.endsWith(s.current.storeId.slice(0, 8))
                return h.li
                  .attrs({
                    "data-drop": String(line.includes("dropped")),
                    "data-mismatch": String(mismatch),
                  })
                  .children(line, mismatch && h.strong(" · storeId changed"))
              }),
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
        let session: Scope.Closeable | undefined
        let dispatch: Effect.Success<typeof openResident> | undefined
        let state: Session | undefined
        const draw =
          (s?: Session): Draw =>
          (h) =>
            worker(h, s)
        return Effect.fnUntraced(function* (action: string) {
          // The previous click may have retired this client while the next was queued.
          const enabled: Record<string, boolean> = workerActions(state)
          if (!enabled[action]) return draw(state)
          if (action === "connect" || action === "rebuild") {
            if (session) yield* Scope.close(session, Exit.void)
            session = yield* Scope.fork(scope)
            const module = yield* Effect.promise(() => import("./resident.js"))
            dispatch = yield* Effect.provideService(module.openResident, Scope.Scope, session)
          }
          if (dispatch)
            state = yield* dispatch(action === "rebuild" ? "connect" : action).pipe(
              Effect.timeout("12 seconds"),
            )
          return draw(state)
        })
      }),
  ),
}
