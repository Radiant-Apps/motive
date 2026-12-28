import { isRecord } from "./Types.js"

export interface Place {
  readonly chartName: string
  readonly instanceId: string
  readonly state: string
  /** The event or outcome a rule listens for, or the phase that ran. */
  readonly rule?: string
  readonly timer?: string
}
const places = new WeakMap<object, Place>()
export function placeError(error: unknown, place: Place) {
  if (isRecord(error)) places.set(error, place)
}
/** Where in a chart the fold was when it threw this value. */
export function placeOf(error: unknown): Place | undefined {
  return isRecord(error) ? places.get(error) : undefined
}
