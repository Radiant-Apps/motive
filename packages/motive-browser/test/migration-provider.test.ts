import { it } from "@effect/vitest"
import { IDBFactory } from "fake-indexeddb"
import { refuseProviderMove } from "./provider-move.js"

it.live(
  "explains an unsupported IndexedDB provider move before migrating a bound child",
  () => refuseProviderMove(new IDBFactory()),
  15000,
)
