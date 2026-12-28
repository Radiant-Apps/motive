import type { Cause, Exit } from "effect"
import type { Member, Frame, Identity, RetryJournal } from "./Snapshot.js"
import type * as Protocol from "./ResourceProtocol.js"
import type * as Delivery from "./Delivery.js"
import type * as Event from "./Event.js"

export interface StepMeta {
  readonly instanceId: string
  readonly seq: number
  readonly receivedAt: number
  readonly messageId: string
}
export interface Limits {
  readonly maximumDynamicOccurrencesPerInstance?: number
  readonly trace?: boolean
}
export interface Options extends Limits, Protocol.Options {
  readonly instanceId?: string
  readonly now?: number
  readonly messageId?: string
  readonly provenance?: import("./Engine.js").Provenance
  readonly ancestors?: readonly Identity[]
  readonly depth?: number
  readonly ownerEpoch?: number
  /** The random id a durable engine saves when it first creates the machine. */
  readonly startId?: string
  readonly beginOnArm?: boolean
}
export interface Coordinate {
  readonly mount: number
  readonly key?: string
  readonly ref: string
  readonly attempt: number
}
export type Stimulus =
  | { readonly _tag: "Event"; readonly event: unknown; readonly address?: string }
  | { readonly _tag: "Interrupt" | "Cancel" }
  | { readonly _tag: "Escalate"; readonly cause: Cause.Cause<unknown> }
  | {
      readonly _tag: "Expire"
      readonly provider: string
      readonly key: unknown
      readonly generation: string
    }
  | (Coordinate &
      (
        | { readonly _tag: "Timer" | "Retry" }
        | { readonly _tag: "Ready"; readonly refusal?: "Closed" | "ExceedsCapacity" }
        | { readonly _tag: "ChildRetry"; readonly through: number; readonly journal: RetryJournal }
        | {
            readonly _tag: "ChildOutcome"
            readonly through: number
            readonly exit: Exit.Exit<unknown, unknown>
          }
        | { readonly _tag: "WaitRetry"; readonly finish: Delivery.Finish; readonly journal: RetryJournal }
        | {
            readonly _tag: "Outcome"
            readonly exit: Exit.Exit<unknown, unknown>
            readonly finish: Delivery.Finish
          }
        | {
            readonly _tag: "Publish"
            readonly finish: Delivery.Finish
            readonly outputs: readonly Protocol.Output[]
            readonly exit: Exit.Exit<unknown, unknown>
            readonly journal?: RetryJournal
          }
        | { readonly _tag: "Published"; readonly confirmation: Protocol.Confirmation }
        | {
            readonly _tag: "ChildEmit"
            readonly n: number
            readonly address: string
            readonly event: unknown
          }
        | {
            readonly _tag: "ActivityEmit"
            readonly packet: Delivery.Emit
            readonly wire?: unknown
            readonly address: string
            readonly event: unknown
          }
        | {
            readonly _tag: "Progress"
            readonly packet: Delivery.Progress
            readonly wire?: unknown
            readonly event?: unknown
            readonly address?: string
          }
      ))
export interface Signal {
  readonly key: string
  readonly event?: unknown
  readonly batch?: { readonly mount: number; readonly token: string }
  readonly defect?: { readonly owner: number; readonly cause: Cause.Cause<unknown> }
  readonly state?: number
  /** Reports an added or removed member. */
  readonly member?: true
}
export type ActionOrigin = {
  readonly ancestry: readonly Identity[]
  readonly microstep: number
} & (
  | { readonly phase: "entry" | "exit" | "transition" | "history"; readonly statePath: string }
  | {
      readonly phase: "activity"
      readonly address: import("./Runtime.js").Address
      readonly subject: Pick<Delivery.Emit, "ref" | "attempt" | "epoch" | "delivery">
      readonly ordinal: number
    }
)
export type Intent =
  | Protocol.Duty
  | { readonly _tag: "Start" | "Stop"; readonly member: Member }
  | {
      readonly _tag: "Emit"
      readonly address: string
      readonly event: unknown
      readonly origin: ActionOrigin
    }
  | { readonly _tag: "Send"; readonly member: Member; readonly address: string; readonly event: unknown }
export interface Change {
  readonly _tag: "Added" | "Removed" | "Settled" | "Restarted"
  readonly mount: number
  readonly key: string
  readonly ref: string
}
export interface Microstep {
  readonly index: number
  readonly trigger: string
  readonly exits: readonly number[]
  readonly winners: readonly {
    readonly source: number
    readonly position: number
    /** Which branch of a `match` ran, counting from zero. Absent when the rule has only one outcome. */
    readonly branch?: number
  }[]
  readonly entries: readonly number[]
}
export interface Decision {
  readonly outcome: "Handled" | "Refused" | "Stale" | "Duplicate" | "Gap" | "AlreadyTerminal"
  readonly meta: StepMeta
  readonly committed: boolean
  readonly snapshot: Frame
  readonly plan: readonly Intent[]
  readonly trace?: readonly Microstep[]
  readonly family: readonly Change[]
  readonly book: Protocol.LedgerTable
  readonly microsteps: number
}
export type Produce = (input: unknown, scope: import("./Compile.js").Scope, extras?: object) => unknown
export type Emit = (event: Event.Event, input: unknown, at: number) => void
