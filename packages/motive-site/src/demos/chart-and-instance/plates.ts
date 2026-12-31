import type { Explorable } from "../../contracts.js"
import { BirthBoundaryCutaway } from "./BirthBoundaryCutaway.js"
import { GateInstancesPlate } from "./GateInstancesPlate.js"

export const gateInstancesPlate: Explorable = {
  _tag: "Explorable",
  title: "One definition, two isolated instances",
  outcome:
    "One immutable AccessGate definition is registered once on the memory engine and runs two isolated instances: north-lobby (minLevel 1) and server-room (minLevel 3). Swiping badge A-104 at level 2 passes the guard on north-lobby, raises internal ClearBolt, moves north-lobby into Unlocked, and increments its openCount to 1 at #2 while server-room stays untouched at #1. The same level 2 swipe is refused on server-room without changing its sequence number. A level 3 swipe unlocks server-room independently, and decommissioning north-lobby leaves server-room live.",
  render: (h, key) => GateInstancesPlate(h, { key, props: { title: gateInstancesPlate.title } }),
}

export const birthBoundaryCutaway: Explorable = {
  _tag: "Explorable",
  title: "Birth seeding and the accepts boundary",
  outcome:
    'A branded RootInstanceId ("server-room") and birth input feed pure init, seating zone, minLevel, and defaulted openCount into AccessGate while Secured constructs with no required fields and stamps #1 Secured. Repeating start with equal encoded bytes returns AlreadyStarted; differing bytes fail with InputMismatch. Across the glass boundary, accepts admits SwipeBadge, Latch, and Decommission while private ClearBolt stays strictly internal.',
  render: (h, key) =>
    BirthBoundaryCutaway(h, {
      key,
      props: { label: birthBoundaryCutaway.outcome.replaceAll("`", "") },
    }),
}
