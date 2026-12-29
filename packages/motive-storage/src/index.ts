import { driver, type DatabaseHandle } from "./Storage.js"
import { openFences as readFences } from "./Heads.js"
import type { Target } from "./Database.js"

export { StatechartStorage, SqlStatechartStorage, make, type Storage } from "./Storage.js"
export type { Failure, Options, Target } from "./Database.js"
export type { Grant, Reserved } from "./Heads.js"
export { StatechartInspect, type Page } from "./Inspect.js"
export { Inspection } from "@radiantops/motive/driver"
import type { Inspection } from "@radiantops/motive/driver"
export type Head = Inspection.Head
export type Step = Inspection.Step
export type MemberRow = Inspection.Member
export type Job = Inspection.Duty
export * from "./ProviderFence.js"
export * as Purge from "./public/Purge.js"
export * as StatechartMigration from "./public/StatechartMigration.js"
// Layer.provideMerge retains the concrete driver even in apps that only install storage.
export type { SqliteClient } from "@effect/sql-sqlite-node/SqliteClient"
export type { PgClient } from "@effect/sql-pg/PgClient"
export type { MigrationParticipant } from "./StatechartMigration.js"

export function openFences(db: DatabaseHandle, targets: readonly Target[]) {
  return readFences(driver(db).db, targets)
}
