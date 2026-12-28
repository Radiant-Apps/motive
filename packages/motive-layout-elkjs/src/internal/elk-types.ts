/** The graph subset exchanged with the layered worker. */
import * as Schema from "effect/Schema"

const shape = {
  id: Schema.String,
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  width: Schema.Finite,
  height: Schema.Finite,
  layoutOptions: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}

const ElkPoint = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type ElkPoint = typeof ElkPoint.Type

const ElkLabel = Schema.Struct({ ...shape, text: Schema.String })
export type ElkLabel = typeof ElkLabel.Type

const ElkPort = Schema.Struct(shape)
export type ElkPort = typeof ElkPort.Type

const ElkEdgeSection = Schema.Struct({
  id: Schema.String,
  startPoint: ElkPoint,
  bendPoints: Schema.optionalKey(Schema.Array(ElkPoint)),
  endPoint: ElkPoint,
})
export type ElkEdgeSection = typeof ElkEdgeSection.Type

const ElkExtendedEdge = Schema.Struct({
  id: Schema.String,
  sources: Schema.Array(Schema.String),
  targets: Schema.Array(Schema.String),
  layoutOptions: shape.layoutOptions,
  labels: Schema.optionalKey(Schema.Array(ElkLabel)),
  sections: Schema.optionalKey(Schema.Array(ElkEdgeSection)),
  junctionPoints: Schema.optionalKey(Schema.Array(ElkPoint)),
})
export type ElkExtendedEdge = typeof ElkExtendedEdge.Type

const NodeShape = Schema.Struct({
  ...shape,
  labels: Schema.optionalKey(Schema.Array(ElkLabel)),
  ports: Schema.optionalKey(Schema.Array(ElkPort)),
  edges: Schema.Array(ElkExtendedEdge),
})
type NodeShape = typeof NodeShape.Type

export interface ElkNode extends NodeShape {
  readonly children: ReadonlyArray<ElkNode>
}

export const ElkNode: Schema.Codec<ElkNode> = Schema.Struct({
  ...NodeShape.fields,
  children: Schema.Array(Schema.suspend(() => ElkNode)),
})

export type ElkCommand =
  | { readonly id: number; readonly cmd: "register"; readonly algorithms: readonly ["layered"] }
  | {
      readonly id: number
      readonly cmd: "layout"
      readonly graph: ElkNode
      readonly layoutOptions: Readonly<Record<string, string>>
      readonly options: { readonly logging: false; readonly measureExecutionTime: false }
    }

interface WorkerMessage {
  readonly data: unknown
}

interface WorkerError {
  readonly message: string
  readonly error?: unknown
}

// The client only installs and clears handlers. Use method variance so a
// native Worker can deliver richer events without requiring DOM declarations.
type WorkerListener<Event> = { handle(event: Event): void }["handle"] | null

/** Only the browser Worker operations used by ELK's request/reply protocol. */
export interface ElkWorkerPort {
  onmessage: WorkerListener<WorkerMessage>
  onmessageerror: WorkerListener<WorkerMessage>
  onerror: WorkerListener<WorkerError>
  postMessage(message: unknown): void
  terminate(): void
}
