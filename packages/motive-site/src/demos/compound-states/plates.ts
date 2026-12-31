import type { Explorable } from "../../contracts.js"
import { CompoundCutaway } from "./CompoundCutaway.js"
import { SessionPlate } from "./SessionPlate.js"

export const sessionPlate: Explorable = {
  _tag: "Explorable",
  title: "One Session, inside and outside Online",
  outcome:
    "A live `Session` runs in the browser on its own memory engine. At `#1`, `Session.Online.Channel.Standby` seats `sessionId` on `Session`, `leaseId` and the lit `Heartbeat` dial on `Online`. `Subscribe` moves into `Streaming` with `topic` while `leaseId` and `Heartbeat` stay untouched. `Drain` exits `Channel` into `Draining` with `pending` while `Online` still holds `leaseId` and `Heartbeat`. `Reset` returns to `Standby` without exiting `Online`. `Disconnect` crosses out of `Online` to `Offline`, lifting the child field and `leaseId` away, turning off `Heartbeat`, and seating `reason`. `Reconnect` re-enters `Online` with a fresh `leaseId` and re-arms `Heartbeat`.",
  render: (h, key) => SessionPlate(h, { key, props: { title: sessionPlate.title } }),
}

export const compoundCutaway: Explorable = {
  _tag: "Explorable",
  title: "Entry path, event bubbling, and transition domain",
  outcome:
    "Two static cutaways of `Online`. On the left, `{ initial: () => Standby }` routes entry through `Channel` past `Probing` into `Standby`, while `Disconnect` climbs leaf-to-root to `Online` unless a targetless `on(Disconnect)` detent on `Draining` consumes it first. On the right, `Reset` keeps its loop inside `Online` so `leaseId` and `Heartbeat` stay live, while `Renew` with `.reenter()` steps outside `Online`'s boundary to exit and rebuild it.",
  render: (h, key) =>
    CompoundCutaway(h, { key, props: { label: compoundCutaway.outcome.replaceAll("`", "") } }),
}
