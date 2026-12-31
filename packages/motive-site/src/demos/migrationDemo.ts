import { Identity } from "@radiantops/motive/driver"
import { Effect, Exit, Scope } from "effect"
import { button, element, type Stage } from "../components/LiveDemo.js"
import { startMigration, type TimerFacts } from "./migrationRun.js"

type Facts = Record<string, string | number>

const abbreviated = (value: string) => (value.length > 12 ? value.slice(0, 12) + "…" : value)

/** Runs effects in one scope, which closes with the stage, and records what each one committed. */
function recorder({ status, signal, controls, body }: Stage) {
  const actions = element("div", undefined, "ms-demo-actions")
  const ledger = element("div", undefined, "ms-demo-ledger")
  ledger.setAttribute("role", "group")
  ledger.setAttribute("aria-label", "Run log")
  controls.append(actions)
  const scope = Scope.makeUnsafe()
  signal.addEventListener(
    "abort",
    () => {
      void Effect.runPromise(Scope.close(scope, Exit.void))
    },
    { once: true },
  )
  let busy = false
  function report(error: unknown) {
    if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
  }
  // A disabled button drops the keyboard focus, so a busy one only says that it is unavailable.
  function setBusy(value: boolean) {
    busy = value
    actions.setAttribute("aria-busy", String(value))
    for (const control of actions.querySelectorAll("button"))
      control.setAttribute("aria-disabled", String(value))
  }
  async function perform(task: () => Promise<void>) {
    if (busy || signal.aborted) return
    const focused = actions.contains(document.activeElement)
    status.textContent = "Running…"
    setBusy(true)
    try {
      await task()
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
    // The pressed button may be gone. Move on to the one that took its place.
    if (focused && !signal.aborted && document.activeElement === document.body)
      actions.querySelector("button")?.focus({ preventScroll: true })
  }
  return {
    status,
    report,
    show: (...buttons: readonly HTMLButtonElement[]) => actions.replaceChildren(...buttons),
    action: (id: string, label: string, task: () => Promise<void>) =>
      button(id, label, () => {
        void perform(task)
      }),
    run: <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
      Effect.runPromise(effect.pipe(Scope.provide(scope)), { signal }),
    evidence(title: string, facts: Facts, raw?: unknown) {
      if (signal.aborted) return
      const section = element("section")
      const list = element("dl", undefined, "ms-lesson-readouts")
      for (const [key, value] of Object.entries(facts)) {
        const row = element("div")
        if (value === "Yes") row.dataset.tone = "ok"
        row.append(element("dt", key), element("dd", String(value)))
        list.append(row)
      }
      section.append(element("h4", title), list)
      if (raw !== undefined) {
        const details = element("details")
        details.append(element("summary", "Full record"), element("pre", JSON.stringify(raw, null, 2)))
        section.append(details)
      }
      ledger.prepend(section)
      if (!ledger.isConnected) body.append(ledger)
    },
  }
}

const timerFacts = (value: TimerFacts): Facts => ({
  "Deadline UTC": value.iso.replace("T", " ").replace("Z", ""),
  "Deadline ms": value.deadline,
  "Timer ref hash": abbreviated(Identity.digest(value.ref)),
  Revision: value.revision,
})

/** Upgrade a real V1 tree in this tab, straight through or stopped after its leaf. */
export function migrationDemo(stage: Stage) {
  const ui = recorder(stage)
  const start = (interrupt: boolean) => async () => {
    const migration = await ui.run(startMigration(window.indexedDB))
    function treeFacts(
      rows: Effect.Success<typeof migration.inspect>,
      after: TimerFacts,
      epoch: string,
      order: readonly string[],
    ): Facts {
      return {
        "Deadline retained": after.deadline === migration.before.deadline ? "Yes" : "No",
        ...timerFacts(after),
        Epoch: abbreviated(epoch),
        "Commit order": order.join(" → ") || "None",
        ...Object.fromEntries(
          rows.map(({ chartName, seq, migrations }) => [
            chartName,
            "seq " +
              seq +
              " · " +
              migrations.length +
              (migrations.length === 1 ? " migration receipt" : " migration receipts"),
          ]),
        ),
      }
    }
    ui.evidence("V1 · ReviewSla", timerFacts(migration.before), migration.before)
    async function upgrade() {
      const { commit, after, rows, retry, fired } = await ui.run(migration.upgrade)
      const title = "V2 · " + commit.root._tag
      ui.evidence(
        title,
        treeFacts(
          rows,
          after,
          commit.epoch,
          commit.committed.map((c) => c.chartName),
        ),
        { commit, after, rows },
      )
      ui.show(
        ui.action("again", "Retry migration", async () => {
          const again = await ui.run(retry)
          ui.evidence(
            "Root receipt · " + again.root._tag,
            {
              Epoch: abbreviated(again.epoch),
              Migration: again.root.migrationId,
              Sequence: again.root.sourceSeq + " → " + again.root.seq,
              "New commits": again.committed.length,
            },
            again,
          )
          ui.status.textContent = "Stored root receipt matched; nothing re-committed."
        }),
      )
      ui.status.textContent =
        title + ". Waiting for the original 5-second deadline (a fresh V2 timer would wait 60 seconds)."
      void ui.run(fired.pipe(Effect.timeout(15000))).then((result) => {
        ui.evidence("ReviewSla · " + result.state, {
          Firings: result.firingCount,
          "Head seq": result.seq,
          Reason: result.reason,
          "Timers left": result.timers.length,
        })
        ui.status.textContent = "Review overdue · Fired at the original V1 deadline."
      }, ui.report)
    }
    if (!interrupt) return upgrade()
    const rows = await ui.run(migration.interrupt)
    const after = await ui.run(migration.retainedTimer)
    const committed = rows.filter((row) =>
      row.migrations.some((receipt) => receipt.epoch === migration.epoch),
    )
    ui.evidence(
      "Interrupted · IndexedDB",
      treeFacts(
        rows,
        after,
        migration.epoch,
        committed.map((row) => row.chartName),
      ),
      { epoch: migration.epoch, after, rows },
    )
    ui.show(ui.action("retry", "Retry Migration", upgrade))
    ui.status.textContent =
      "Decision migrated, then stopped. Retry the same epoch to finish Node and Graph."
  }
  const first = ui.action("upgrade", "Upgrade V1 → V2", start(false))
  first.classList.add("ms-primary")
  ui.show(first, ui.action("interrupt", "Stop After Leaf Commit", start(true)))
}
