import type { Explorable } from "../../contracts.js"
import { DispatchCutaway } from "./DispatchCutaway.js"
import { ReleaseGatePlate } from "./ReleaseGatePlate.js"

export const releaseGatePlate: Explorable = {
  _tag: "Explorable",
  title: "One Release gate, two active regions",
  outcome:
    "A live `Release` state machine runs in the browser with `Security` and `Compliance` active together inside `Gate`. `PassScan` or `FailScan` settles `Security` while `Compliance` keeps running. `SignAudit` settles `Compliance`; once both regions settle, `State.done(Gate)` joins their `Exit`s into `Shipped` (both succeeded) or `Blocked` (scan failed). `Abort` exits `Gate` and clears both regions together into `Cancelled`.",
  render: (h, key) => ReleaseGatePlate(h, { key, props: { title: releaseGatePlate.title } }),
}

export const dispatchCutaway: Explorable = {
  _tag: "Explorable",
  title: "Simultaneous dispatch, exit-set conflict, and Exit join",
  outcome:
    "Three cuts of the same `Gate` parallel state. Left: `Freeze` moves `Security` and `Compliance` independently inside one macrostep because their exit sets do not overlap. Right: `Pause` on descendant `ScanPending` preempts `Gate` exiting to `Held`. Front: a failed `Security` region and a succeeded `Compliance` region still complete `State.done(Gate)` with one keyed record of `Exit`s (`Failure` and `Success`).",
  render: (h, key) =>
    DispatchCutaway(h, { key, props: { label: dispatchCutaway.outcome.replaceAll("`", "") } }),
}
