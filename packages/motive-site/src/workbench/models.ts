import {
  Component,
  type Frame,
  HistoryDefault,
  Query,
  Rules,
  Selection,
  type RootInstanceId,
  type SendResult,
  Simulator,
  State,
  Statechart,
  type StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import type { ManualSendRequest } from "@radiantops/motive-workbench/Contracts"
import type { EventSchemas } from "@radiantops/motive-workbench/Controls"
import { type DateTime, Effect, type Layer, PrimaryKey, Schema } from "effect"
import type { WorkbenchScenarioId } from "../contracts.js"

type Send = (
  request: ManualSendRequest,
) => Effect.Effect<SendResult, StatechartEngine.SendError | Schema.SchemaError>

export interface WorkbenchSubject {
  readonly start: Effect.Effect<StatechartEngine.StartAck, StatechartEngine.StartError>
  readonly snapshot: Effect.Effect<Frame, StatechartEngine.SnapshotError>
  readonly timeline: (
    page: StatechartEngine.PageOptions,
  ) => Effect.Effect<StatechartEngine.Timeline, StatechartEngine.TimelineError>
  readonly dispatch: Send
}

export interface WorkbenchScenario<Id extends WorkbenchScenarioId = WorkbenchScenarioId> {
  readonly id: Id
  readonly title: string
  readonly summary: string
  readonly chart: Statechart.AnyStatechart
  readonly registration: Layer.Layer<never, never, StatechartEngine.StatechartEngine>
  readonly events: Statechart.AnyStatechart["accepts"]
  readonly schemas: EventSchemas
  readonly timers: Readonly<Record<string, number>>
  readonly baseId: string
  readonly input: Readonly<Record<string, string>> | undefined
  readonly seed: readonly ManualSendRequest[]
  readonly connect: (
    id: RootInstanceId,
  ) => Effect.Effect<WorkbenchSubject, StatechartEngine.DeclareError, StatechartEngine.StatechartEngine>
  readonly birth: (id: string, startAt: DateTime.Utc) => Effect.Effect<Frame, Error>
}

// JSON Schema describes the bare payload. Keep the qualified address as the
// form's key, even when two placements use exactly the same schema.
function describe<Id extends WorkbenchScenarioId>(
  scenario: Omit<WorkbenchScenario<Id>, "schemas" | "events">,
): WorkbenchScenario<Id> {
  const events = scenario.chart.accepts
  const schemas = Object.fromEntries(
    events.map((event) => [
      eventName(event),
      Schema.toJsonSchemaDocument("prefix" in event ? event.schema : event),
    ]),
  )
  return { ...scenario, events, schemas }
}

function sender<A>(schema: Schema.Decoder<A>, send: (event: A) => ReturnType<Send>): Send {
  const decode = Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })
  return ({ tag, fields }) => {
    if (Object.hasOwn(fields, "_tag")) return Effect.die(new TypeError("The selected event owns its tag."))
    return Effect.flatMap(decode({ ...fields, _tag: tag }), send)
  }
}

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
const Resume = Schema.TaggedStruct("Resume", {})
const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.NonEmptyString })
const Annotate = Schema.TaggedStruct("Annotate", { note: Schema.NonEmptyString })
const Sample = Schema.TaggedStruct("Sample", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const Approve = Schema.TaggedStruct("Approve", {})
const EditDraft = Schema.TaggedStruct("EditDraft", { text: Schema.NonEmptyString })
class Submit
  extends Schema.TaggedClass<Submit, { readonly brand: unique symbol }>()("Submit", {
    key: Schema.NonEmptyString,
    text: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.key
  }
}
const Confirm = Schema.TaggedStruct("Confirm", { key: Schema.NonEmptyString })
const DropReply = Schema.TaggedStruct("DropReply", {})
const Retry = Schema.TaggedStruct("Retry", {})

function incident() {
  const Assigned = Schema.TaggedStruct("Assigned", { assignee: Schema.NonEmptyString })
  const Review = Timer.relative("Review")
  const rules = Rules.of<typeof Incident>()
  class Incident extends State.Compound<Incident>()("Incident", { ticket: Schema.NonEmptyString }) {
    static states = States.make(() => [Unassigned, Active, Cancelled])
  }
  class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
    static rules = rules(this, ({ on }) => [
      on(Assign, Active, ({ event }) => ({ assignee: event.assignee })).emit(Assigned, ({ event }) => ({
        assignee: event.assignee,
      })),
    ])
  }
  class Active extends State.Parallel<Active>()("Active", { assignee: Schema.NonEmptyString }) {
    static states = States.make(() => [Work, SLA])
    static rules = rules(this, ({ on }) => [on(Cancel, Cancelled)])
  }
  class Work extends State.Compound<Work>()("Work") {
    static states = States.make(() => [Triage, Paused, Monitoring])
  }
  class Triage extends State.Atomic<Triage>()("Triage") {
    static rules = rules(this, ({ on }) => [
      on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
      on(Resolve, Monitoring, ({ event }) => ({ note: event.summary, samples: 0 })),
    ])
  }
  class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [on(Resume, Triage)])
  }
  class Monitoring extends State.Atomic<Monitoring>()("Monitoring", {
    note: Schema.NonEmptyString,
    samples: Schema.Int,
  }) {
    static rules = rules(this, ({ on }) => [
      on(Annotate).update(Monitoring, ({ event }) => ({ note: event.note })),
      on(Sample).update(Monitoring, ({ state }) => ({ samples: state.samples + 1 })),
    ])
  }
  class SLA extends State.Atomic<SLA>()("SLA") {
    static rules = rules(this, ({ arm, on }) => [arm(Review), on(Review.Done).restart(Review)])
  }
  class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

  const events = [Assign, Pause, Resume, Resolve, Annotate, Sample, Cancel] as const
  const chart = Statechart.make(Incident, {
    input: Schema.Struct({ ticket: Schema.NonEmptyString }),
    init: ({ input }) => [new Incident(input)],
    accepts: events,
  })
  const input = { ticket: "INC-42" }
  const timers = { Review: 15 * 60 * 1000 }
  return describe({
    id: "incident",
    title: "Incident",
    summary: "Pausing triage leaves the review clock running.",
    baseId: "incident-42",
    chart,
    input,
    timers,
    registration: chart.toLayer({ timers: { Review: () => timers.Review } }),
    seed: [
      { tag: "Assign", fields: { assignee: "Ada Chen" } },
      { tag: "Pause", fields: { reason: "Awaiting rollout" } },
      { tag: "Resume", fields: {} },
      { tag: "Resolve", fields: { summary: "Latency recovered" } },
    ],
    birth: (name, startAt) =>
      Effect.map(Simulator.make(chart, { name, startAt, input, timers }), (s) => s.snapshot),
    connect: (id) =>
      Effect.map(chart.client, (client) => {
        const subject = client(id)
        const { send } = subject
        return {
          ...subject,
          start: subject.start(input),
          dispatch: sender(Schema.Union(events), (event) => {
            switch (event._tag) {
              case "Assign":
                return send.Assign({ assignee: event.assignee })
              case "Pause":
                return send.Pause({ reason: event.reason })
              case "Resume":
                return send.Resume()
              case "Resolve":
                return send.Resolve({ summary: event.summary })
              case "Annotate":
                return send.Annotate({ note: event.note })
              case "Sample":
                return send.Sample()
              case "Cancel":
                return send.Cancel()
            }
          }),
        }
      }),
  })
}

function ticket() {
  const rules = Rules.of<typeof Ticket>()
  class Ticket extends State.Compound<Ticket>()("Ticket", { ticketId: Schema.NonEmptyString }) {
    static states = States.make(() => [Working, Paused, Resolved])
  }
  class Working extends State.Compound<Working>()("Working") {
    static states = States.make(() => [Unassigned, Assigned, LastWorking])
    static rules = rules(this, ({ on }) => [on(Pause, Paused, ({ event }) => ({ reason: event.reason }))])
  }
  class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
    static rules = rules(this, ({ on }) => [
      on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
    ])
  }
  class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [
      on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
    ])
  }
  class LastWorking extends State.DeepHistory()("LastWorking") {
    static default = HistoryDefault.make(this, () => Unassigned)
  }
  class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
  }
  class Resolved extends State.Done<Resolved>()(
    "Resolved",
    Schema.Struct({
      assignee: Schema.NonEmptyString,
      summary: Schema.NonEmptyString,
    }),
  ) {}
  const events = [Assign, Pause, Resume, Resolve] as const
  const chart = Statechart.make(Ticket, {
    input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
    accepts: events,
    init: ({ input }) => [new Ticket(input)],
  })
  const input = { ticketId: "T-42" }
  const scenario = describe({
    id: "ticket",
    title: "Ticket",
    summary: "Resume restores the assignee saved in deep history.",
    baseId: "ticket-42",
    chart,
    input,
    timers: {},
    registration: chart.toLayer(),
    seed: [
      { tag: "Assign", fields: { assignee: "Sam Rivera" } },
      { tag: "Pause", fields: { reason: "Waiting for a reply" } },
      { tag: "Resume", fields: {} },
    ],
    birth: (name, startAt) =>
      Effect.map(Simulator.make(chart, { name, startAt, input }), (s) => s.snapshot),
    connect: (id) =>
      Effect.map(chart.client, (client) => {
        const subject = client(id)
        const { send } = subject
        return {
          ...subject,
          start: subject.start(input),
          dispatch: sender(Schema.Union(events), (event) => {
            switch (event._tag) {
              case "Assign":
                return send.Assign({ assignee: event.assignee })
              case "Pause":
                return send.Pause({ reason: event.reason })
              case "Resume":
                return send.Resume()
              case "Resolve":
                return send.Resolve({ summary: event.summary })
            }
          }),
        }
      }),
  })
  const banner = chart.at(Assigned).select(
    Query.gen(function* () {
      return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
    }),
  )
  return { ...scenario, readBanner: (frame: Frame) => Selection.option(banner, frame) }
}

function desk() {
  const Review = Component.make(({ namespace }) => {
    const events = namespace([Approve])
    const rules = Rules.of<typeof Review>()
    class Review extends State.Compound<Review>()("Review") {
      static states = States.make(() => [Waiting, Approved])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = rules(this, ({ on }) => [on(events.Approve, Approved)])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
    return Review
  })
  const rules = Rules.of<typeof Desk>()
  class Desk extends State.Compound<Desk>()("Desk") {
    static states = States.make(() => [Reviewing, Suspended, Published])
  }
  class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
    static states = States.make(() => [Legal, Editorial, LastReview])
    static rules = rules(this, ({ on }) => [
      on(Pause, Suspended, ({ event }) => ({ reason: event.reason })),
      on(State.done(this), Published),
    ])
  }
  class Legal extends Review.as<Legal>()("Legal") {}
  class Editorial extends Review.as<Editorial>()("Editorial") {}
  class LastReview extends State.DeepHistory()("LastReview") {
    static default = HistoryDefault.make(this, () => Legal.Waiting)
  }
  class Suspended extends State.Atomic<Suspended>()("Suspended", { reason: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [on(Resume, LastReview)])
  }
  class Published extends State.Done<Published>()("Published") {}
  const chart = Statechart.make(Desk, {
    accepts: [Legal.events.Approve, Editorial.events.Approve, Pause, Resume],
  })
  return describe({
    id: "desk",
    title: "Desk",
    summary: "Legal has approved. Once Editorial approves too, the desk publishes.",
    baseId: "desk-17",
    chart,
    input: undefined,
    timers: {},
    registration: chart.toLayer(),
    seed: [
      { tag: "Legal/Approve", fields: {} },
      { tag: "Pause", fields: { reason: "Waiting for a revision" } },
      { tag: "Resume", fields: {} },
    ],
    birth: (name, startAt) => Effect.map(Simulator.make(chart, { name, startAt }), (s) => s.snapshot),
    connect: (id) =>
      Effect.map(chart.client, (client) => {
        const subject = client(id)
        const { send } = subject
        const approval = (approve: () => ReturnType<Send>) => sender(Approve, () => approve())
        const legal = approval(send.Legal.Approve)
        const editorial = approval(send.Editorial.Approve)
        const shared = sender(Schema.Union([Pause, Resume]), (event) =>
          event._tag === "Pause" ? send.Pause({ reason: event.reason }) : send.Resume(),
        )
        return {
          ...subject,
          start: subject.start(),
          dispatch: (request) => {
            switch (request.tag) {
              case "Legal/Approve":
                return legal({ tag: "Approve", fields: request.fields })
              case "Editorial/Approve":
                return editorial({ tag: "Approve", fields: request.fields })
              default:
                return shared(request)
            }
          },
        }
      }),
  })
}

function draftSend() {
  const RetryDeadline = Timer.relative("RetryDeadline")
  const rules = Rules.of<typeof SendFlow>()
  class SendFlow extends State.Compound<SendFlow>()("SendFlow") {
    static states = States.make(() => [Idle, Composing, Submitting, Failed, Acknowledged])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ on }) => [
      on(EditDraft, Composing, ({ event }) => ({ text: event.text })),
    ])
  }
  class Composing extends State.Atomic<Composing>()("Composing", { text: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [
      on(EditDraft).update(Composing, ({ event }) => ({ text: event.text })),
      on(Submit, Submitting, ({ event }) => ({ key: event.key, text: event.text, attempt: 1 })).when(
        ({ event, state }) => event.text === state.text,
      ),
    ])
  }
  const submission = { key: Schema.NonEmptyString, text: Schema.NonEmptyString, attempt: Schema.Int }
  class Submitting extends State.Atomic<Submitting>()("Submitting", submission) {
    static rules = rules(this, ({ on, arm }) => [
      arm(RetryDeadline),
      on(Confirm, Acknowledged, ({ state }) => ({
        key: state.key,
        text: state.text,
        attempt: state.attempt,
      })).when(({ state, event }) => state.key === event.key),
      on(DropReply, Failed, ({ state }) => ({
        key: state.key,
        text: state.text,
        attempt: state.attempt,
        reason: "Lost reply",
      })),
      on(RetryDeadline.Done, Failed, ({ state }) => ({
        key: state.key,
        text: state.text,
        attempt: state.attempt,
        reason: "Timed out",
      })),
    ])
  }
  class Failed extends State.Atomic<Failed>()("Failed", { ...submission, reason: Schema.NonEmptyString }) {
    static rules = rules(this, ({ on }) => [
      on(Retry, Submitting, ({ state }) => ({
        key: state.key,
        text: state.text,
        attempt: state.attempt + 1,
      })),
    ])
  }
  class Acknowledged extends State.Done<Acknowledged>()("Acknowledged", Schema.Struct(submission)) {}
  const events = [EditDraft, Submit, Confirm, DropReply, Retry] as const
  const chart = Statechart.make(SendFlow, { accepts: events })
  const timers = { RetryDeadline: 10 * 60 * 1000 }
  const text = "Ship the revised brief."
  return describe({
    id: "send",
    title: "Lost Reply",
    summary: "Drop a reply mid-submit and retry the draft under the same idempotency key.",
    baseId: "draft-18",
    chart,
    input: undefined,
    timers,
    registration: chart.toLayer({ timers: { RetryDeadline: () => timers.RetryDeadline } }),
    seed: [
      { tag: "EditDraft", fields: { text } },
      { tag: "Submit", fields: { key: "draft-A", text } },
      { tag: "DropReply", fields: {} },
      { tag: "Retry", fields: {} },
    ],
    birth: (name, startAt) =>
      Effect.map(Simulator.make(chart, { name, startAt, timers }), (s) => s.snapshot),
    connect: (id) =>
      Effect.map(chart.client, (client) => {
        const subject = client(id)
        const { send } = subject
        return {
          ...subject,
          start: subject.start(),
          dispatch: sender(Schema.Union(events), (event) => {
            switch (event._tag) {
              case "EditDraft":
                return send.EditDraft({ text: event.text })
              case "Submit":
                return send.Submit({ key: event.key, text: event.text })
              case "Confirm":
                return send.Confirm({ key: event.key })
              case "DropReply":
                return send.DropReply()
              case "Retry":
                return send.Retry()
            }
          }),
        }
      }),
  })
}

export const historySize = 256

export const WORKBENCH_SCENARIOS = {
  incident: incident(),
  ticket: ticket(),
  desk: desk(),
  send: draftSend(),
} satisfies { readonly [Id in WorkbenchScenarioId]: WorkbenchScenario<Id> }

export function getWorkbenchScenario<Id extends WorkbenchScenarioId>(id: Id) {
  return WORKBENCH_SCENARIOS[id]
}
