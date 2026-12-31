import type { Explorable } from "../../contracts.js"
import { CallPlate } from "./CallPlate.js"
import { HierarchyPlate } from "./HierarchyPlate.js"

export const callPlate: Explorable = {
  _tag: "Explorable",
  title: "One Call, state by state",
  outcome:
    "A live `Call` state machine runs in memory. `Dial` moves from `Idle` to `Ringing`. `Answer` enters `Connected` and its first child `Live` together. `Mute` and `Unmute` switch between `Live` and `Muted` inside `Connected`. `HangUp` belongs to `Connected`, so it ends the call from either child and settles on `Ended`.",
  render: (h, key) => CallPlate(h, { key, props: { title: callPlate.title } }),
}

export const hierarchyPlate: Explorable = {
  _tag: "Explorable",
  title: "Flat leaves vs. a shared parent",
  outcome:
    "On the left, `Live` and `Muted` each duplicate `HangUp` to `Ended`, so a new `OnHold` leaf has no exit until someone remembers to wire it too. On the right, lifting those leaves into `Connected` declares `HangUp` once on the parent tray and covers `Live`, `Muted`, and `OnHold` together.",
  render: (h, key) =>
    HierarchyPlate(h, { key, props: { label: hierarchyPlate.outcome.replaceAll("`", "") } }),
}
