import type { Option } from "effect"
import type { Frame } from "./Snapshot.js"

export type OperationDisposition = "Started" | "Handled" | "Refused"
export interface Observation<A> {
  readonly lifecycle: Frame["_tag"]
  readonly sequence: number
  readonly configuration: readonly string[]
  readonly selected: Option.Option<A>
  readonly disposition: OperationDisposition
}
export function observe<A>(
  snapshot: Pick<Frame, "_tag" | "seq" | "configuration">,
  selected: Option.Option<A>,
  disposition: OperationDisposition,
): Observation<A> {
  return Object.freeze({
    lifecycle: snapshot._tag,
    sequence: snapshot.seq,
    configuration: snapshot.configuration,
    selected,
    disposition,
  })
}
