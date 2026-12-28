import { type DatabaseHandle, driver } from "../Storage.js"
import * as Purge from "../Purge.js"
export type { PurgeEndedTreeRequest, PurgeEndedTreeResult, PurgeReceiptsRequest } from "../Purge.js"

export function purgeEndedTree(db: DatabaseHandle, request: Purge.PurgeEndedTreeRequest) {
  return Purge.purgeEndedTree(driver(db).db, request)
}
export function purgeExpiredReceiptTombstones(db: DatabaseHandle, request: Purge.PurgeReceiptsRequest) {
  return Purge.purgeExpiredReceiptTombstones(driver(db).db, request)
}
