import { canonical, type Manifest } from "./Migration.js"

// Which machines of a tree a migration has already reached. A tree is upgraded
// from the bottom up, one commit for each machine, so a try can end halfway. A
// new try may only skip what the new release already has. Every storage engine
// asks here.

export interface Receipt {
  readonly migrationId: string
  /** The step this migration wrote. */
  readonly seq: number
}

/** True if the destination release saved this checkpoint. False if it did not.
 * Undefined if two releases save this chart alike, since without a release name
 * the manifest is only a shape. Then only a migration receipt can tell. */
export function savedBy(saved: string, from: Manifest, to: Manifest): boolean | undefined {
  if (saved !== canonical(to)) return false
  return to.lineage && saved !== canonical(from) ? true : undefined
}

/** Whether one machine is upgraded, and whether the machines born below it since
 * then are. Undefined if it contradicts this attempt and has to be refused. */
export function judge(machine: {
  readonly migrationId: string
  readonly seq: number
  /** The answer of `savedBy`. */
  readonly saved: boolean | undefined
  /** Every machine above is selected too. */
  readonly execute: boolean
  /** It was born after this attempt had upgraded the machine above it. */
  readonly settled: boolean
  /** What this attempt has already done to it. */
  readonly receipt: Receipt | undefined
  /** Its last migration of any kind, in any attempt. */
  readonly last: Receipt | undefined
}): { readonly upgraded: boolean; readonly settled: boolean } | undefined {
  const { migrationId, seq, saved, execute, settled, receipt, last } = machine
  // Without an answer, a receipt from this attempt or a settled machine counts
  // until another migration follows, which may have rolled it back.
  const latest = last?.seq === receipt?.seq
  const applied = latest && (receipt ? receipt.migrationId === migrationId : settled)
  const claimed = receipt || settled || (last?.seq === seq && last.migrationId === migrationId)
  if (saved === undefined ? claimed && !applied : !saved && !execute) return
  const upgraded = saved ?? applied
  return { upgraded, settled: upgraded && applied }
}

/** An earlier try can leave out a child, and `migrate` leaves out all of them, so
 * one that was there before its parent's receipt is still old. It counts as
 * settled if another attempt ran this same migration last. That refuses it
 * instead of migrating it twice. */
export const leftOut = (
  parent: Receipt | undefined,
  child: { readonly started: number; readonly migrationId: string; readonly last: Receipt | undefined },
) => !!parent && child.started < parent.seq && child.last?.migrationId !== child.migrationId
