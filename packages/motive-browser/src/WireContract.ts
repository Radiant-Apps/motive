import type { Migration } from "@radiantops/motive"
import { Engine, Identity, type Decision, type Snapshot, type StepMeta } from "@radiantops/motive/driver"
import type { MemberPut, Target } from "./StorageContract.js"
import type { WireIntent } from "./Protocol.js"

export const BrowserWireVersion = 1 as const

/** Hash the full qualified event address with its primary key so placements
 * sharing a bare tag never alias across the SharedWorker bridge. */
export function deriveBrowserEventPrimaryKey(address: string, key: string): string {
  return "sha256-" + Identity.digest("motive/keyed-send/v1\n" + JSON.stringify([address, key]))
}

export interface PortMessageEvent {
  readonly data?: unknown
}

export interface PortLike {
  postMessage(data: unknown): void
  start?(): void
  close(): void
  addEventListener(type: "message" | "messageerror", listener: (event: PortMessageEvent) => void): void
  removeEventListener(type: "message" | "messageerror", listener: (event: PortMessageEvent) => void): void
}

export interface SharedWorkerLike {
  readonly port: PortLike
  addEventListener?(type: "error", listener: (event: unknown) => void): void
  removeEventListener?(type: "error", listener: (event: unknown) => void): void
}

export interface SharedWorkerConnectEvent {
  readonly ports: readonly PortLike[]
}

export interface SharedWorkerHostLike {
  addEventListener(type: "connect", listener: (event: SharedWorkerConnectEvent) => void): void
  removeEventListener(type: "connect", listener: (event: SharedWorkerConnectEvent) => void): void
  close?(): void
}

export interface LockManagerLike {
  request<T>(
    name: string,
    options: {
      readonly mode?: "exclusive" | "shared"
      readonly ifAvailable?: boolean
      readonly signal?: AbortSignal
    },
    callback: (lock: unknown) => Promise<T>,
  ): Promise<T>
  /** Without it, a page that the user left can hold back a new build in Chromium. */
  query?(): Promise<unknown>
}

export interface VisibilityTargetLike {
  readonly visibilityState: string
  addEventListener(type: "visibilitychange", listener: () => void): void
  removeEventListener(type: "visibilitychange", listener: () => void): void
}

export interface WireSnapshotPayload {
  readonly seq: number
  readonly headJson: string
  readonly members: readonly MemberPut[]
  readonly providers: readonly {
    readonly providerId: string
    readonly revision: number
    readonly ledgerJson: string
  }[]
}

export interface WireLedgerPayload {
  readonly revision: number
  readonly snapshot: WireSnapshotPayload
}

export type WireSendReply =
  | {
      readonly kind: "Step"
      readonly position: Engine.Position
      readonly meta: StepMeta
      readonly outcome: Decision["outcome"]
      readonly committed: boolean
      readonly microsteps: number
      readonly trace: NonNullable<Decision["trace"]>
      readonly family: Decision["family"]
      /** Absent on early version 1 workers. */
      readonly plan?: readonly WireIntent[]
      readonly delegated?: readonly {
        readonly providerId: string
        readonly mount: number
        readonly ledgerJson: string
      }[]
      readonly snapshot: WireSnapshotPayload
    }
  | {
      readonly kind: "Receipt"
      readonly receipt: Engine.CommandReceipt
    }
  | {
      readonly kind: "Refused" | "NotStarted"
    }

export interface WireInspectHead {
  readonly epoch: number
  readonly lineageJson: string
  readonly birthDigest: string | null
  readonly resolving: string | null
  readonly through: number
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly status: string
  readonly headJson: string
  readonly updatedAtMs: number
  readonly incidentId: string | null
}

export interface WireInspectStep {
  readonly undoJson: string
  readonly seq: number
  readonly occurredAtMs: number
  readonly eventJson: string
  readonly provenanceJson: string
  readonly traceJson: string
  readonly rules?: string
}

export interface WireInspectDuty extends Target {
  readonly lane: string | null
  readonly payloadJson: string
  readonly claimEpoch: number | null
  readonly failures?: number
  readonly redriven?: boolean
  readonly lastError?: string
  readonly id: string
  readonly seq: number
  readonly actionIndex: number
  readonly kind: string
  readonly source: "Boot" | "Step" | "Held"
  readonly destination: string
  readonly status: "pending" | "delivering" | "failed" | "deferred" | "exhausted"
  readonly attempts: number
  readonly nextDeliverAtMs: number | null
}

export interface WireInspectInstanceSummary {
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly status: string
  readonly updatedAtMs: number
  readonly incidentId: string | null
}

export interface WireInspectParkEntry {
  readonly incidentId: string
  readonly seq: number
  readonly occurredAtMs: number
  readonly causeJson: string
}

export type WireRequestOp =
  | {
      readonly op: "Start"
      readonly chartName: string
      readonly instanceId: string
      readonly input?: Engine.StartInput
    }
  | {
      readonly op: "Send"
      readonly chartName: string
      readonly instanceId: string
      readonly event: unknown
      readonly messageId?: string
      readonly primaryKeyHeader?: string
      readonly discard?: boolean
    }
  | { readonly op: "Snapshot"; readonly chartName: string; readonly instanceId: string }
  | { readonly op: "ResourceLedger"; readonly chartName: string; readonly instanceId: string }
  | {
      readonly op: "Timeline"
      readonly chartName: string
      readonly instanceId: string
      readonly options?: Engine.PageOptions
    }
  | { readonly op: "Interrupt"; readonly chartName: string; readonly instanceId: string }
  | ({ readonly op: "RedriveOutbox"; readonly rowIds?: readonly string[] } & Target)
  | { readonly op: "ListParked"; readonly chartName: string }
  | { readonly op: "RedriveParked"; readonly request: Engine.ParkRequest }
  | { readonly op: "InterruptParked"; readonly request: Engine.ParkRequest }
  | { readonly op: "Disposition"; readonly target: Target; readonly requestId: string }
  | { readonly op: "Incident"; readonly target: Target; readonly incidentId: string }
  | { readonly op: "InspectHeadCheckpoint"; readonly target: Target }
  | { readonly op: "InspectMembers"; readonly target: Target }
  | {
      readonly op: "InspectSteps"
      readonly target: Target
      readonly fromSeq?: number
      readonly toSeq?: number
      readonly limit?: number
    }
  | {
      readonly op: "InspectOutboxPending"
      readonly target: Target
      readonly after?: readonly [number, number]
      readonly limit?: number
    }
  | {
      readonly op: "InspectInstancesByStatus"
      readonly chartName: string
      readonly status: import("@radiantops/motive/driver").Inspection.Status
      readonly after?: readonly [number, string]
      readonly limit?: number
    }
  | {
      readonly op: "InspectParkJournal"
      readonly target: Target
      readonly after?: readonly [number, string]
      readonly limit?: number
    }

export type WireStreamOp =
  | {
      readonly op: "Changes"
      readonly chartName: string
      readonly instanceId: string
      readonly after?: Engine.Cursor
    }
  | { readonly op: "ObserveLedger"; readonly chartName: string; readonly instanceId: string }

// Hello and Greeting are how two releases find out what they can say to each
// other. Each side accepts them whatever their version number. A later release
// may add optional fields to them, and nothing else.
export type ClientWireMessage =
  | {
      readonly __motiveBrowser: number
      readonly kind: "Hello"
      readonly clientId: string
      /** A Web Lock the tab holds while it is open. Granting it means the tab has gone. */
      readonly lock?: string
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Request"
      readonly requestId: string
      readonly generation: string
      readonly op: WireRequestOp
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "StreamOpen"
      readonly streamId: string
      readonly generation: string
      readonly op: WireStreamOp
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "StreamClose"
      readonly streamId: string
      readonly generation: string
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Heartbeat"
      readonly generation: string
      readonly visible: boolean
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "RetireAck"
      readonly generation: string
    }

export type WorkerWireMessage =
  | {
      readonly __motiveBrowser: number
      readonly kind: "Greeting"
      readonly versions: readonly number[]
      /** `starting`, `waiting`, `ready`, `closing` or `failed`. Treat any other as `starting`. */
      readonly status: string
      /** A Web Lock the worker holds until it ends. Granting it means the worker has gone. */
      readonly lock?: string
      /** With `failed`, the app's own error, for a person to read. */
      readonly reason?: string
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Welcome"
      readonly generation: string
      readonly charts: readonly string[]
      /** The database that this worker opened. A tab that knew another one stops. */
      readonly storeId: string
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Response"
      readonly requestId: string
      readonly generation: string
      readonly ok: true
      readonly value: unknown
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Response"
      readonly requestId: string
      readonly generation: string
      readonly ok: false
      readonly error: unknown
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "StreamFrame"
      readonly streamId: string
      readonly generation: string
      readonly frame: unknown
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "StreamEnd"
      readonly streamId: string
      readonly generation: string
      readonly error?: unknown
      /** Absent for a full shared inbox and on older workers. */
      readonly streamLimit?: true
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "Retiring"
      readonly generation: string
    }
  | {
      readonly __motiveBrowser: typeof BrowserWireVersion
      readonly kind: "HeartbeatAck"
      readonly generation: string
    }

export interface WireChangeFrame {
  readonly cursor: Engine.Cursor
  readonly snapshot: WireSnapshotPayload
}

export interface WireFrameShape {
  readonly aliases?: readonly Migration.RetainedAddress[]
  readonly version: 1
  readonly providers: Readonly<Record<string, number>>
  readonly status: Snapshot.Status
  readonly result?: unknown
  readonly states: Readonly<Record<string, unknown>>
  readonly history: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly work: Readonly<Record<string, { readonly token: string; readonly single?: unknown }>>
  readonly ancestors: readonly Snapshot.Identity[]
  readonly delegations: Readonly<Record<string, unknown>>
  readonly depth: number
}
