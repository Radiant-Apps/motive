import type { Explorable } from "../../contracts.js"
import { ControlFlowPlate } from "./ControlFlowPlate.js"
import { LifetimeComparisonPlate } from "./LifetimeComparisonPlate.js"

export const lifetimeComparisonPlate: Explorable = {
  _tag: "Explorable",
  title: "Shared context vs. state-scoped lifetimes",
  outcome:
    "On the left, one flat `context` slab keeps `assignee?`, `reason?`, and `timer?` as optional fields across every phase. On the right, a live `Ticket` seats `assignee` and `Reminder` inside `Assigned`, lifts both cleanly on `Pause` while saving Sam in `H*`, and restores them with a fresh `Reminder` on `Resume`.",
  render: (h, key) => LifetimeComparisonPlate(h, { key, props: { title: lifetimeComparisonPlate.title } }),
}

export const controlFlowPlate: Explorable = {
  _tag: "Explorable",
  title: "Linear workflow vs. reactive state tree",
  outcome:
    "A linear `effect/workflow` runs `Charge`, `Reserve`, `DurableClock`, and `Ship` top to bottom over one durable journal strip. A Motive tree keeps `Working` active across `Legal` and `Editorial` in parallel, handles external events in any order, and cancels every nested timer and Activity when `Pause` leaves `Working`.",
  render: (h, key) =>
    ControlFlowPlate(h, {
      key,
      props: { label: controlFlowPlate.outcome.replaceAll("`", "") },
    }),
}
