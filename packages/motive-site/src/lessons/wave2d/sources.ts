// Generated from charts by wave2d.test.ts --update.
export const sources = {
  capacity01: `import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Resize = Schema.TaggedStruct("Resize", { capacity: Schema.Int })
const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
const HoldRenderPool = Activity.make("HoldRenderPool", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Void,
})
const rules = Rules.of<typeof Studio>()
export class Studio extends State.Atomic<Studio>()("Studio", { capacity: Schema.Int }) {
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(RenderPool, {
      capacity: ({ state }) => Resource.Capacity.make(state.capacity),
      exclusive: true,
    }),
    invoke(HoldRenderPool, () => ({ pool: RenderPool.acquire("gpu", { permits: 2 }) })),
    on(HoldRenderPool.Done),
    on(HoldRenderPool.Error),
    on(Resize).update(Studio, ({ event }) => ({ capacity: event.capacity })),
  ])
}
export const chart = Statechart.make(Studio, {
  accepts: [Resize],
  input: Resource.Capacity,
  init: ({ input }) => [new Studio({ capacity: input })],
})
export const probe = (permits: number) => RenderPool.acquire("gpu", { permits })

export const simulation = Simulator.make(chart, { input: 2 })
`,
  capacity02: `import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Resize = Schema.TaggedStruct("Resize", { capacity: Schema.Int })
const Classes: ResourceScheduling.Classes<"interactive" | "background"> = Resource.ServiceClass.make([
  "interactive",
  "background",
])
const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String }).classify(
  Classes,
)
const Render = Activity.make("Render", {
  input: Schema.Struct({ pool: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
export const Hold = Render.as("Hold")
const Export = Render.as("Export")
const Preview = Render.as("Preview")
const Scrub = Render.as("Scrub")
export const policies = [
  Resource.Discipline.fifo,
  Resource.Discipline.strictPriority,
  Resource.Discipline.boundedPriority({ maximumOvertakes: 1 }),
  Resource.Discipline.weightedFair({ weights: { interactive: 3, background: 1 } }),
] as const
export function studio(
  discipline: (typeof policies)[number],
): Statechart.AnyStatechart & { readonly input: typeof Resource.Capacity } {
  const rules = Rules.of<typeof Studio>()
  class Studio extends State.Atomic<Studio>()("Studio", { capacity: Schema.Int }) {
    static rules = rules(this, ({ invoke, provide, on }) => [
      provide(RenderPool, { capacity: ({ state }) => Resource.Capacity.make(state.capacity), discipline }),
      invoke(Hold, () => ({
        pool: RenderPool.acquire("holder", { permits: 2, serviceClass: "background" }),
      })),
      invoke(Export, () => ({
        pool: RenderPool.acquire("export", { permits: 2, serviceClass: "background" }),
      })),
      invoke(Preview, () => ({
        pool: RenderPool.acquire("preview", { permits: 2, serviceClass: "interactive" }),
      })),
      invoke(Scrub, () => ({
        pool: RenderPool.acquire("scrub", { permits: 2, serviceClass: "interactive" }),
      })),
      on(Hold.Done),
      on(Hold.Error),
      on(Export.Done),
      on(Export.Error),
      on(Preview.Done),
      on(Preview.Error),
      on(Scrub.Done),
      on(Scrub.Error),
      on(Resize).update(Studio, ({ event }) => ({ capacity: event.capacity })),
    ])
  }
  return Statechart.make(Studio, {
    accepts: [Resize],
    input: Resource.Capacity,
    init: ({ input }) => [new Studio({ capacity: input })],
  })
}
export const chart = studio(policies[0])

export const simulation = Simulator.make(chart, { input: 2 })
`,
  capacity03: `import { Activity, Resource, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Try = Schema.TaggedStruct("Try", {})
export const Queue = Schema.TaggedStruct("Queue", {})
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const Pause = Schema.TaggedStruct("Pause", {})
export const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
const Hold = Activity.make("Hold", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Never,
})
const FailFast = Activity.make("FailFast", {
  input: Schema.Struct({ pool: RenderPool.Input }),
  success: Schema.Void,
})
const Wait = Activity.make("Wait", {
  input: Schema.Struct({ pool: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const rules = Rules.of<typeof Studio>()
export class Studio extends State.Compound<Studio>()("Studio", {
  capacity: Schema.Int,
  reason: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [Idle, Trying, Queued])
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(RenderPool, { capacity: ({ state }) => Resource.Capacity.make(state.capacity) }),
    invoke(Hold, request),
    on(Hold.Error),
    on(Pause).update(Studio, () => ({ capacity: 0 })),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Try, Trying), on(Queue, Queued)])
}
class Trying extends State.Atomic<Trying>()("Trying") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FailFast, request),
    on(FailFast.Done, Idle),
    on(FailFast.Error, Idle).update(Studio, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Wait, request),
    on(Wait.Done, Idle),
    on(Wait.Error, Idle),
    on(Cancel, Idle),
  ])
}
const request = () => ({ pool: RenderPool.acquire("gpu") })
export const chart = Statechart.make(Studio, {
  accepts: [Try, Queue, Cancel, Pause],
  input: Resource.Capacity,
  init: ({ input }) => [new Studio({ capacity: input })],
})

export const simulation = Simulator.make(chart, { input: 1 })
`,
  contract01: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
export const sites: readonly { readonly name: string; readonly mode: string }[] = [
  Self,
  Self.as("Next"),
  Self.each("Leaves"),
  Self.batch("Batch"),
]
const rules = Rules.of<typeof WorkNode>()
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Begin, Complete, Query.ancestry)])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
`,
  contract02: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
const Children = Self.each("Children")
export const familyName = Children.name
const rules = Rules.of<typeof WorkNode>()
export const wrongName = Statechart.contract({
  name: "Other",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
})
export const wrongOutput = Statechart.contract({
  name: "WorkNode",
  output: Schema.String,
  error: Schema.Never,
  accepts: [Begin],
})
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Begin, Complete, Query.ancestry)])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
`,
  contract03: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
const Children = Self.each("Children")
export const descendants = Query.gen(function* () {
  const depth = yield* Self.depth
  return depth < 3 ? ["depth-" + (depth + 1)] : []
})
const rules = Rules.of<typeof WorkNode>()
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, descendants),
    always(Complete, Query.ancestry).when(Query.map(Self.depth, (depth) => depth === 3)),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
`,
  contract04: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
const Children = Self.each("Children")
export const descendants = Query.gen(function* () {
  const depth = yield* Self.depth
  return depth < 3 ? ["depth-" + (depth + 1)] : []
})
const rules = Rules.of<typeof WorkNode>()
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, descendants),
    always(Complete, Query.ancestry).when(Query.map(Self.depth, (depth) => depth === 3)),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
export const result = chart.at(Complete).select()
`,
  depth01: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})
export const optional = Query.option(Self.depth)
export const total = Query.ancestryDepth
class WorkNode extends State.Atomic<WorkNode>()("WorkNode") {}
export const worker = Self.make(WorkNode)
const rules = Rules.of<typeof Wrapper>()
class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
  static rules = rules(this, ({ spawn }) => [spawn(worker)])
}
export const chart = Statechart.make(Wrapper)
export default chart
`,
  depth02: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
const Children = Self.each("Children")
export const descendants = Query.gen(function* () {
  const depth = yield* Self.depth
  return depth < 3 ? ["depth-" + (depth + 1)] : []
})
const rules = Rules.of<typeof WorkNode>()
export const lineage = Query.all([Self.depth, Query.ancestryDepth, Query.instanceId])
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, descendants),
    always(Complete, Query.ancestry).when(Query.map(Self.depth, (depth) => depth === 3)),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
`,
  depth03: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})
export const Children: ReturnType<typeof Self.batch<"Children">> = Self.batch("Children")
const request = Query.map(Self.depth, (depth) => ["depth-" + (depth + 1)])
const rules = Rules.of<typeof WorkNode>()
export class WorkNode extends State.Atomic<WorkNode>()("WorkNode", {
  // A defect is often an Error, which Schema.Unknown cannot save.
  fault: Schema.optionalKey(Schema.Defect()),
  aggregate: Schema.optionalKey(Schema.Boolean),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Children, request),
    on(Children.MemberDefect).update(WorkNode, ({ event }) => ({ fault: event.defect })),
    on(Children.Done).update(WorkNode, () => ({ aggregate: true })),
  ])
}
export const chart = Self.make(WorkNode)
`,
  expiry01: `import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })

const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
  Resource.eraseOnAcknowledged(AdmissionReceipt),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })

const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Open])
}
export class Open extends State.Compound<Open>()("Open") {
  static states = States.make(() => [Issuing, Ready])
  static rules = rules(this, ({ provide }) => [provide(Codes)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {}

export const chart = Statechart.make(Venue)
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
`,
  expiry02: `import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })
export const Again = Schema.TaggedStruct("Again", {})
export const Read = Schema.TaggedStruct("Read", {})
export const Close = Schema.TaggedStruct("Close", {})

const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
  Resource.eraseOnAcknowledged(AdmissionReceipt),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })
export const Check = Activity.make("Check", {
  input: Schema.Struct({ code: AccessCode.Input }),
  success: Schema.String,
})
const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Open, Closed])
}
export class Open extends State.Compound<Open>()("Open", { result: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [Issuing, Ready, Reading])
  static rules = rules(this, ({ provide, on }) => [provide(Codes), on(Close, Closed)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Again, Issuing),
    on(Read, Reading, ({ state }) => ({ key: state.key })),
  ])
}
class Reading extends State.Atomic<Reading>()("Reading", { key: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Check, ({ state }) => ({ code: AccessCode.acquire(state.key) })),
    on(Check.Done, Ready, ({ state }) => ({ key: state.key })).update(Open, ({ event }) => ({
      result: event.value,
    })),
    on(Check.Error, Ready, ({ state }) => ({ key: state.key })).update(Open, ({ event }) => ({
      result: event.error.reason,
    })),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
export const chart = Statechart.make(Venue, { accepts: [Again, Read, Close] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
`,
  expiry03: `import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })
export const Again = Schema.TaggedStruct("Again", {})

export const CodeAdmitted = Schema.TaggedStruct("CodeAdmitted", {
  key: Schema.String,
  evidence: AdmissionReceipt,
})
const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
  Resource.eraseOnAcknowledged(AdmissionReceipt),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })

const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Open])
}
export class Open extends State.Compound<Open>()("Open") {
  static states = States.make(() => [Issuing, Ready])
  static rules = rules(this, ({ provide, on }) => [
    provide(Codes),
    on(CodeAdmitted).acknowledge(Codes, ({ event }) => ({ key: event.key, evidence: event.evidence })),
  ])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [on(Again, Issuing)])
}

export const chart = Statechart.make(Venue, { accepts: [Again, CodeAdmitted] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
`,
  expiry04: `import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Again = Schema.TaggedStruct("Again", {})
const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })

export function store(checksOrder: boolean) {
  const codes = new Set<string>()
  const last = new Map<string, number>()
  const hooks = AccessCode.of({
    prepare: () => Effect.succeed("code-1"),
    abandon: () => Effect.void,
    settle: ({ _tag, provider, key, order }) =>
      Effect.sync(() => {
        const entry = JSON.stringify([provider, key])
        if (checksOrder && order <= (last.get(entry) ?? 0)) return
        last.set(entry, order)
        if (_tag === "Publish") codes.add(entry)
        else codes.delete(entry)
      }),
  })
  return { hooks, codes }
}

const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Issuing, Ready])
  static rules = rules(this, ({ provide }) => [provide(Codes)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [on(Again, Issuing)])
}

export const chart = Statechart.make(Venue, { accepts: [Again] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
`,
  factory01: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

const Approval = Component.make(() => {
  const rules = Rules.of<typeof Approval>()
  class Approval extends State.Compound<Approval>()("Approval") {
    static states = States.make(() => [Pending, Approved])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = rules(this, ({ on }) => [on(Approve, Approved)])
  }

  class Approved extends State.Atomic<Approved>()("Approved") {}
  return Approval
})
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [OrderApproval])
}
class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
export const chart = Statechart.make(Order, { accepts: [Approve] })
`,
  factory02: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

export function assemble(value: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    return Statechart.make(Order, { accepts: [Approve] })
  }
  const Approval = approval(mode)

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
export const chart = assemble("standard")

export default chart
`,
  factory03: `import { Component, type StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { type Effect, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Assign = Schema.TaggedStruct("Assign", { reviewer: Schema.String })
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.String),
    }) {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval", {
      reviewer: Schema.optionalKey(Schema.String),
    }) {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

type ApprovalChart = Statechart.AnyStatechart & {
  register(): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
}
export function assemble(value: unknown): ApprovalChart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)
    const host = Rules.of<typeof Order>()
    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {
      static rules = host(this, ({ on }) => [
        on(Assign).update(OrderApproval, ({ event }) => ({ reviewer: event.reviewer })),
      ])
    }
    return Statechart.make(Order, { accepts: [Approve, Assign] })
  }
  const Approval = approval(mode)
  const host = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {
    static rules = host(this, ({ on }) => [
      on(Assign).update(OrderApproval, ({ event }) => ({ reviewer: event.reviewer })),
    ])
  }
  return Statechart.make(Order, { accepts: [Approve, Confirm, Assign] })
}
export const chart = assemble("escalated")

export default chart
`,
  identity01: `import { Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

export function assemble(value: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    return Statechart.make(Order, { accepts: [Approve] })
  }
  const Approval = approval(mode)

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
export const chart = assemble("standard")
export const manifest = compile(chart).manifest
export const representation = Migration.canonical(manifest)

export default chart
`,
  identity02: `import { Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

export function assemble(value: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    return Statechart.make(Order, { accepts: [Approve] })
  }
  const Approval = approval(mode)

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
export const chart = assemble("standard")
export const manifest = compile(chart).manifest
export const representation = Migration.canonical(manifest)
export function reproduce() {
  const fresh = assemble("standard")
  return Migration.canonical(compile(fresh).manifest) === representation
}

export default chart
`,
  identity03: `import { Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})

export const Confirm = Schema.TaggedStruct("Confirm", {})
export const ApprovalMode = Schema.Literals(["standard", "escalated"])
type ApprovalMode = typeof ApprovalMode.Type
function standard() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved)])
    }

    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}
function escalated() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on }) => [on(Approve, Escalated)])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export function approval(mode: "standard"): ReturnType<typeof standard>
export function approval(mode: "escalated"): ReturnType<typeof escalated>
export function approval(mode: ApprovalMode) {
  return mode === "standard" ? standard() : escalated()
}

export function assemble(value: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(ApprovalMode)(value)
  if (mode === "standard") {
    const Approval = approval(mode)

    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [OrderApproval])
    }
    class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
    return Statechart.make(Order, { accepts: [Approve] })
  }
  const Approval = approval(mode)

  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [OrderApproval])
  }
  class OrderApproval extends Approval.as<OrderApproval>()("OrderApproval") {}
  return Statechart.make(Order, { accepts: [Approve, Confirm] })
}
export const chart = assemble("standard")
export const manifest = compile(chart).manifest
export const representation = Migration.canonical(manifest)

export const successor = assemble("escalated")
export const next = Migration.versioned(compile(successor).manifest, {
  release: "2",
  build: "review",
})

export default chart
`,
  identity04: `import { Activity, Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Reset = Schema.TaggedStruct("Reset", {})
const RecordVote = Activity.make("RecordVote", { success: Schema.Never })
function approval(vote = RecordVote, event = Approve) {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
      static rules = rules(this, ({ on }) => [on(event, Approved)])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ invoke }) => [invoke(vote)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export type Choice = "reuse" | "fresh" | "event" | "activity" | "shadow"
export function pair(choice: Choice): Statechart.AnyStatechart {
  const first = approval()
  const second =
    choice === "reuse"
      ? first
      : approval(
          choice === "activity" ? Activity.make("RecordVote", { success: Schema.Never }) : RecordVote,
          choice === "event" ? Schema.TaggedStruct("Approve", {}) : Approve,
        )
  const host = Rules.of<typeof Reviews>()
  class Reviews extends State.Parallel<Reviews>()("Reviews") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends first.as<Left>()("Left") {}
  class Right extends second.as<Right>()("Right") {
    static rules = host(this, ({ on }) => [on(choice === "shadow" ? Approve : Reset, Right.Pending)])
  }
  return Statechart.make(Reviews, { accepts: [Approve, Reset] })
}
export const chart = pair("reuse")

// At a JavaScript boundary the hierarchy can arrive without tuple proofs.
export function hierarchy(kind: "sibling" | "mount" | "fixed") {
  const Approval = approval()
  class Reviews extends State.Parallel<Reviews>()("Reviews") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [Primary])
  }
  class Primary extends Approval.as<Primary>()("Primary") {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [Secondary])
  }
  class Secondary extends Approval.as<Secondary>()("Secondary") {}
  if (kind === "sibling")
    Object.assign(Reviews, { states: Reflect.apply(States.make, States, [() => [Left, Left]]) })
  if (kind === "mount") Object.assign(Right, { states: States.make(() => [Primary]) })
  const result = Statechart.make(Reviews, { accepts: [Approve] })
  return [...result.paths.values()]
}

export default chart
`,
  indicator01: `import { Component, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Ping = Schema.TaggedStruct("Ping", {})

export const Pulse = Timer.relative("Pulse")
const Indicator = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Ping])
  const rules = Rules.of<typeof Indicator>()
  class Indicator extends State.Compound<Indicator>()("Indicator", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Waiting, Lit])
    static rules = rules(this, ({ on }) => [
      on(local.Ping, Waiting).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Pulse), on(Pulse.Done, Lit)])
  }
  class Lit extends State.Atomic<Lit>()("Lit") {}
  return Indicator
})
class Dashboard extends State.Compound<Dashboard>()("Dashboard") {
  static states = States.make(() => [Left])
}
export class Left extends Indicator.as<Left>()("Left") {}

export const chart = Statechart.make(Dashboard, {
  accepts: [Left.events.Ping],
})
export const simulation = Simulator.make(chart, { timers: { Pulse: 5000 } })
`,
  indicator02: `import {
  Component,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Ping = Schema.TaggedStruct("Ping", {})
export const Global = Namespace.make("Global", [Ping])
export const Pulse = Timer.relative("Pulse")
const Indicator = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Ping])
  const rules = Rules.of<typeof Indicator>()
  class Indicator extends State.Compound<Indicator>()("Indicator", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Waiting, Lit])
    static rules = rules(this, ({ on }) => [
      on(local.Ping, Waiting).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
      on(Global.Ping).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Pulse), on(Pulse.Done, Lit)])
  }
  class Lit extends State.Atomic<Lit>()("Lit") {}
  return Indicator
})
class Dashboard extends State.Parallel<Dashboard>()("Dashboard") {
  static states = States.make(() => [Left, Right])
}
export class Left extends Indicator.as<Left>()("Left") {}
export class Right extends Indicator.as<Right>()("Right") {}
export const chart = Statechart.make(Dashboard, {
  accepts: [Left.events.Ping, Right.events.Ping, Global.Ping],
})
export const simulation = Simulator.make(chart, { timers: { Pulse: 5000 } })
`,
  indicator03: `import {
  Component,
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Ping = Schema.TaggedStruct("Ping", {})
export const Global = Namespace.make("Global", [Ping])
export const Pulse = Timer.relative("Pulse")
const Indicator = Component.make(({ namespace }: Component.Context) => {
  const local = namespace([Ping])
  const rules = Rules.of<typeof Indicator>()
  class Indicator extends State.Compound<Indicator>()("Indicator", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Waiting, Lit])
    static rules = rules(this, ({ on }) => [
      on(local.Ping, Waiting).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
      on(Global.Ping).update(Indicator, ({ state }) => ({ count: state.count + 1 })),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Pulse), on(Pulse.Done, Lit)])
  }
  class Lit extends State.Atomic<Lit>()("Lit") {}
  return Indicator
})
class Dashboard extends State.Parallel<Dashboard>()("Dashboard") {
  static states = States.make(() => [Left, Right])
}
export class Left extends Indicator.as<Left>()("Left") {}
export class Right extends Indicator.as<Right>()("Right") {}
export const chart = Statechart.make(Dashboard, {
  accepts: [Left.events.Ping, Right.events.Ping, Global.Ping],
})
export const simulation = Simulator.make(chart, { timers: { Pulse: 5000 } })
export const fireLeft = (sim: Simulator.Simulator<typeof chart>) => sim.fireTimer(Left.Waiting.timers.Pulse)
export const fireRight = (sim: Simulator.Simulator<typeof chart>) =>
  sim.fireTimer(Right.Waiting.timers.Pulse)
`,
  input01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SourceDocument = Resource.make("SourceDocument", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
})
const Input = Schema.Struct({ document: SourceDocument.Input })
export const IndexDocument = Activity.make("IndexDocument", { input: Input, success: Schema.Int })
export const Producer = Resource.ProducerSchemaOf(Input)
export const Durable = Resource.DurableSchemaOf(Input)
export const Handler = Resource.HandlerSchemaOf(Input)
export type Claim = Activity.ActivityProducerInputOf<typeof IndexDocument>
export type Saved = Activity.ActivityDurableInputOf<typeof IndexDocument>
export type Acquired = Activity.ActivityInputOf<typeof IndexDocument>
export const claim: Claim = { document: SourceDocument.acquire("doc-42") }
const rules = Rules.of<typeof Indexer>()
class Indexer extends State.Atomic<Indexer>()("Indexer") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(SourceDocument),
    invoke(IndexDocument, () => claim),
    on(IndexDocument.Done),
    on(IndexDocument.Error),
  ])
}
export const chart = Statechart.make(Indexer)
export const sample = { title: "Launch notes", body: "Keep the draft outside the saved chart frame." }
export const hooks = SourceDocument.of({
  acquire: () => Effect.succeed(sample),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
`,
  input02: `import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SourceDocument = Resource.make("SourceDocument", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ title: Schema.String, body: Schema.String }),
})
const Input = Schema.Struct({ documents: Schema.Array(Schema.Struct({ source: SourceDocument.Input })) })
export const IndexDocuments = Activity.make("IndexDocuments", { input: Input, success: Schema.Int })
export function produce(permits: number) {
  return {
    documents: [
      { source: SourceDocument.acquire("doc-42") },
      { source: SourceDocument.acquire("doc-42", { permits }) },
    ],
  }
}
const rules = Rules.of<typeof Indexer>()
class Indexer extends State.Atomic<Indexer>()("Indexer", { permits: Schema.Int }) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(SourceDocument),
    invoke(IndexDocuments, ({ state }) => produce(state.permits)),
    on(IndexDocuments.Done),
    on(IndexDocuments.Error),
  ])
}
export const chart = Statechart.make(Indexer, {
  input: Schema.Int,
  init: ({ input }) => [new Indexer({ permits: input })],
})
export const sample = { title: "Launch notes", body: "Keep the draft outside the saved chart frame." }
export const hooks = SourceDocument.of({
  acquire: () => Effect.succeed(sample),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})

export const simulation = Simulator.make(chart, { input: 1 })
`,
  mutual01: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const boundary = { output: Schema.Never, error: Schema.Never }
export const recursive = { maximumDepth: 2 }
export const members = { Planner: boundary, Executor: boundary }
const declare = {
  Planner: Statechart.contract({ name: "Planner", ...boundary }),
  Executor: Statechart.contract({ name: "Executor", ...boundary }),
}
let peers: typeof declare
const plan = Rules.of<typeof Planner>()
export class Planner extends State.Atomic<Planner>()("Planner") {
  static rules = plan(this, ({ spawn }) => [
    spawn(
      peers.Executor.each("Runs"),
      Query.map(peers.Planner.depth, (depth) => (depth < 2 ? ["execute"] : [])),
    ),
  ])
}
const execute = Rules.of<typeof Executor>()
export class Executor extends State.Atomic<Executor>()("Executor") {
  static rules = execute(this, ({ spawn }) => [
    spawn(
      peers.Planner.each("Plans"),
      Query.map(peers.Executor.depth, (depth) => (depth < 2 ? ["plan"] : [])),
    ),
  ])
}
export const group = Statechart.contract({ recursive, members }, (handles) => {
  peers = handles
  const { Planner: planner, Executor: executor } = handles
  return { Planner: planner.make(Planner), Executor: executor.make(Executor) }
})
export const chart = group.Planner

export default chart
`,
  mutual02: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const boundary = { output: Schema.Never, error: Schema.Never }
export const recursive = { maximumDepth: 2 }
export const members = { Planner: boundary, Executor: boundary }
const declare = {
  Planner: Statechart.contract({ name: "Planner", ...boundary }),
  Executor: Statechart.contract({ name: "Executor", ...boundary }),
}
const Bridge = Statechart.contract({ name: "Wrapper", ...boundary })
let peers: typeof declare
const plan = Rules.of<typeof Planner>()
export class Planner extends State.Atomic<Planner>()("Planner") {
  static rules = plan(this, ({ spawn }) => [
    spawn(
      Bridge.each("Detours"),
      Query.map(Query.ancestryDepth, (depth) => (depth === 0 ? ["wrapped"] : [])),
    ),
    spawn(
      peers.Executor.each("Runs"),
      Query.map(peers.Planner.depth, (depth) => (depth < 2 ? ["execute"] : [])),
    ),
  ])
}
const execute = Rules.of<typeof Executor>()
export class Executor extends State.Atomic<Executor>()("Executor") {
  static rules = execute(this, ({ spawn }) => [
    spawn(
      peers.Planner.each("Plans"),
      Query.map(peers.Executor.depth, (depth) => (depth < 2 ? ["plan"] : [])),
    ),
  ])
}
const wrap = Rules.of<typeof Wrapper>()
class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
  static rules = wrap(this, ({ spawn }) => [spawn(group.Executor)])
}
export const group = Statechart.contract({ recursive, members }, (handles) => {
  peers = handles
  const { Planner: planner, Executor: executor } = handles
  return { Planner: planner.make(Planner), Executor: executor.make(Executor) }
})
export const wrapper = Bridge.make(Wrapper)

export const chart = group.Planner
export default chart
`,
  mutual03: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const boundary = { output: Schema.Never, error: Schema.Never }
export const recursive = { maximumDepth: 2 }
export const members = { Planner: boundary, Executor: boundary }
const declare = {
  Planner: Statechart.contract({ name: "Planner", ...boundary }),
  Executor: Statechart.contract({ name: "Executor", ...boundary }),
}
let peers: typeof declare
const plan = Rules.of<typeof Planner>()
export class Planner extends State.Atomic<Planner>()("Planner") {
  static rules = plan(this, ({ spawn }) => [
    spawn(
      peers.Executor.each("Runs"),
      Query.map(peers.Planner.depth, (depth) => (depth < 2 ? ["execute"] : [])),
    ),
  ])
}
const execute = Rules.of<typeof Executor>()
export class Executor extends State.Atomic<Executor>()("Executor") {
  static rules = execute(this, ({ spawn }) => [
    spawn(
      peers.Planner.each("Plans"),
      Query.map(peers.Executor.depth, (depth) => (depth < 2 ? ["plan"] : [])),
    ),
  ])
}
export const group = Statechart.contract({ recursive, members }, (handles) => {
  peers = handles
  const { Planner: planner, Executor: executor } = handles
  return { Planner: planner.make(Planner), Executor: executor.make(Executor) }
})
export const chart = group.Planner

export const registrations: readonly [
  ReturnType<typeof group.Planner.register>,
  ReturnType<typeof group.Executor.register>,
] = [group.Planner.register(), group.Executor.register()]
export default chart
`,
  output01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const PreparationFailed = Schema.TaggedStruct("PreparationFailed", {})

export const TokenEvidence = Resource.make("TokenEvidence", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ rawToken: Schema.String }),
  resource: Schema.Struct({ claims: Schema.Array(Schema.String) }),
  preparationError: PreparationFailed,
})
const EvidenceStore = TokenEvidence.as("EvidenceStore")
export const IssueToken = Activity.make("IssueToken", {
  success: Schema.Struct({ evidence: TokenEvidence.Output }),
  error: Schema.Struct({ rejection: TokenEvidence.Output }),
})
const rules = Rules.of<typeof Issuing>()

export class Issuing extends State.Atomic<Issuing>()("Issuing", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(EvidenceStore),
    invoke(IssueToken),
    on(IssueToken.Done).update(Issuing, ({ event }) => ({ result: "Done · " + event.value.evidence })),
    on(IssueToken.Error).update(Issuing, ({ event }) =>
      "rejection" in event.error ? { result: "Error · " + event.error.rejection } : {},
    ),
  ])
}

export const chart = Statechart.make(Issuing)
export function store(calls: string[]) {
  const visible = new Set<string>()
  const staged = new Set<string>()
  const hooks = TokenEvidence.of({
    prepare: ({ material, path, grant }) =>
      Effect.sync(() => {
        calls.push("prepare")
        staged.add(JSON.stringify([grant.id, path]))
        return material.rawToken === "second" ? "evidence-2" : "evidence-1"
      }),
    abandon: ({ path, grant }) =>
      Effect.sync(() => {
        calls.push("abandon")
        staged.delete(JSON.stringify([grant.id, path]))
      }),
    settle: ({ _tag, commit, key, path, grant }) =>
      Effect.sync(() => {
        calls.push(_tag + " " + key)
        if (visible.has(commit.id)) return
        staged.delete(JSON.stringify([grant.id, path]))
        visible.add(commit.id)
      }),
  })
  return { hooks, visible, staged }
}
`,
  output02: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const PreparationFailed = Schema.TaggedStruct("PreparationFailed", {})

export const TokenEvidence = Resource.make("TokenEvidence", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ rawToken: Schema.String }),
  resource: Schema.Struct({ claims: Schema.Array(Schema.String) }),
  preparationError: PreparationFailed,
})
const EvidenceStore = TokenEvidence.as("EvidenceStore")
export const IssueToken = Activity.make("IssueToken", {
  success: Schema.Struct({ evidence: TokenEvidence.Output, audit: TokenEvidence.Output }),
  error: Schema.Struct({ rejection: TokenEvidence.Output, audit: TokenEvidence.Output }),
})
const rules = Rules.of<typeof Issuing>()

export class Issuing extends State.Atomic<Issuing>()("Issuing", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(EvidenceStore),
    invoke(IssueToken),
    on(IssueToken.Done).update(Issuing, ({ event }) => ({ result: "Done · " + event.value.evidence })),
    on(IssueToken.Error).update(Issuing, ({ event }) =>
      "rejection" in event.error ? { result: "Error · " + event.error.rejection } : {},
    ),
  ])
}

export const chart = Statechart.make(Issuing)
export function store(calls: string[]) {
  const visible = new Set<string>()
  const staged = new Set<string>()
  const hooks = TokenEvidence.of({
    prepare: ({ material, path, grant }) =>
      Effect.sync(() => {
        calls.push("prepare")
        staged.add(JSON.stringify([grant.id, path]))
        return material.rawToken === "second" ? "evidence-2" : "evidence-1"
      }),
    abandon: ({ path, grant }) =>
      Effect.sync(() => {
        calls.push("abandon")
        staged.delete(JSON.stringify([grant.id, path]))
      }),
    settle: ({ _tag, commit, key, path, grant }) =>
      Effect.sync(() => {
        calls.push(_tag + " " + key)
        if (visible.has(commit.id)) return
        staged.delete(JSON.stringify([grant.id, path]))
        visible.add(commit.id)
      }),
  })
  return { hooks, visible, staged }
}
`,
  output03: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const PreparationFailed = Schema.TaggedStruct("PreparationFailed", {})
export const Leave = Schema.TaggedStruct("Leave", {})
export const TokenEvidence = Resource.make("TokenEvidence", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ rawToken: Schema.String }),
  resource: Schema.Struct({ claims: Schema.Array(Schema.String) }),
  preparationError: PreparationFailed,
})
const EvidenceStore = TokenEvidence.as("EvidenceStore")
export const IssueToken = Activity.make("IssueToken", {
  success: Schema.Struct({ evidence: TokenEvidence.Output, audit: TokenEvidence.Output }),
  error: Schema.Struct({ rejection: TokenEvidence.Output, audit: TokenEvidence.Output }),
})
const rules = Rules.of<typeof Session>()
class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Issuing, Closed])
}
export class Issuing extends State.Atomic<Issuing>()("Issuing", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(EvidenceStore),
    invoke(IssueToken),
    on(IssueToken.Done).update(Issuing, ({ event }) => ({ result: "Done · " + event.value.evidence })),
    on(IssueToken.Error).update(Issuing, ({ event }) =>
      "rejection" in event.error ? { result: "Error · " + event.error.rejection } : {},
    ),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
export const chart = Statechart.make(Session, { accepts: [Leave] })
export function store(calls: string[]) {
  const visible = new Set<string>()
  const staged = new Set<string>()
  const hooks = TokenEvidence.of({
    prepare: ({ material, path, grant }) =>
      Effect.sync(() => {
        calls.push("prepare")
        staged.add(JSON.stringify([grant.id, path]))
        return material.rawToken === "second" ? "evidence-2" : "evidence-1"
      }),
    abandon: ({ path, grant }) =>
      Effect.sync(() => {
        calls.push("abandon")
        staged.delete(JSON.stringify([grant.id, path]))
      }),
    settle: ({ _tag, commit, key, path, grant }) =>
      Effect.sync(() => {
        calls.push(_tag + " " + key)
        if (visible.has(commit.id)) return
        staged.delete(JSON.stringify([grant.id, path]))
        visible.add(commit.id)
      }),
  })
  return { hooks, visible, staged }
}
`,
  overview01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String, bearer: Schema.String, handle: Schema.Unknown }),
})
export const PublishedCopy = Resource.make("PublishedCopy", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ text: Schema.String }),
  resource: Schema.String,
})
export const CopyDraft = Activity.make("CopyDraft", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Struct({ copy: PublishedCopy.Output }),
})
const rules = Rules.of<typeof Copier>()
export class Copier extends State.Atomic<Copier>()("Copier", { copy: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFile),
    provide(PublishedCopy),
    invoke(CopyDraft, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CopyDraft.Done).update(Copier, ({ event }) => ({ copy: event.value.copy })),
    on(CopyDraft.Error),
  ])
}
export const chart = Statechart.make(Copier)
export function openDraft(key: string) {
  return { text: "Draft for review", bearer: "sample-token", handle: { read: () => key } }
}
export function stage(draft: ReturnType<typeof openDraft>) {
  return { text: draft.text.trim() }
}
`,
  playback01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})

const rules = Rules.of<typeof MediaApp>()
class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Playback])
}
class Playback extends State.Compound<Playback>()("Playback") {
  static states = States.make(() => [Paused, Playing])
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
}
class Playing extends State.Atomic<Playing>()("Playing") {
  static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
}

export const chart = Statechart.make(MediaApp, { accepts: [Toggle] })
`,
  playback02: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})

export const Playback = Component.make(() => {
  const rules = Rules.of<typeof Playback>()
  class Playback extends State.Compound<Playback>()("Playback") {
    static states = States.make(() => [Paused, Playing])
  }
  class Paused extends State.Atomic<Paused>()("Paused") {
    static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
  }
  class Playing extends State.Atomic<Playing>()("Playing") {
    static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
  }
  return Playback
})

class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Player])
}
export class Player extends Playback.as<Player>()("Player") {}
export const chart = Statechart.make(MediaApp, { accepts: [Toggle] })
// The same rules can instead run behind a second mailbox.
class Transport extends State.Compound<Transport>()("Transport") {
  static states = States.make(() => [Track])
}
class Track extends Playback.as<Track>()("Track") {}
export const transport = Statechart.make(Transport, { accepts: [Toggle] })
const separate = Rules.of<typeof RemoteApp>()
class RemoteApp extends State.Atomic<RemoteApp>()("RemoteApp") {
  static rules = separate(this, ({ spawn, on }) => [
    spawn(transport),
    on(Toggle).send(transport.events.Toggle),
  ])
}
export const remote = Statechart.make(RemoteApp, { accepts: [Toggle] })
export default chart
`,
  playback03: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})
export const Reset = Schema.TaggedStruct("Reset", {})

export const Playback = Component.make(() => {
  const rules = Rules.of<typeof Playback>()
  class Playback extends State.Compound<Playback>()("Playback") {
    static states = States.make(() => [Paused, Playing])
    static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
  }
  class Paused extends State.Atomic<Paused>()("Paused") {}
  class Playing extends State.Atomic<Playing>()("Playing") {
    static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
  }
  return Playback
})
const host = Rules.of<typeof MediaApp>()
class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Player])
}
export class Player extends Playback.as<Player>()("Player") {
  static rules = host(this, ({ on }) => [on(Reset, Player.Paused)])
}
export const chart = Statechart.make(MediaApp, { accepts: [Toggle, Reset] })
export const playing = chart.at(Player.Playing).select()

export function duplicateToggle() {
  const test = Rules.of<typeof MediaApp>()
  class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
    static states = States.make(() => [Player])
  }
  class Player extends Playback.as<Player>()("Player") {
    static rules = test(this, ({ on }) => [on(Toggle, Player.Paused)])
  }
  Statechart.make(MediaApp, { accepts: [Toggle] })
}

export default chart
`,
  private01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
const DraftFiles = DraftFile.as("DraftFiles")
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
export const sentinel = "TOP-SECRET-SENTINEL-42"
const rules = Rules.of<typeof Counting>()
export class Counting extends State.Atomic<Counting>()("Counting", {
  unsafeText: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done),
    on(CountWords.Error),
  ])
}
export const chart = Statechart.make(Counting, {
  input: Schema.Boolean,
  init: ({ input }) => [new Counting(input ? { unsafeText: sentinel } : {})],
})
`,
  private02: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
const leaf = Rules.of<typeof OpenCounter>()
class OpenCounter extends State.Atomic<OpenCounter>()("OpenCounter") {
  static rules = leaf(this, ({ invoke, on }) => [
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done),
    on(CountWords.Error),
  ])
}
export const open = Statechart.make(OpenCounter)
const DraftFiles = DraftFile.as("DraftFiles")
const rules = Rules.of<typeof Counting>()
export class Counting extends State.Atomic<Counting>()("Counting", {
  words: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done).update(Counting, ({ event }) => ({ words: event.value })),
    on(CountWords.Error),
  ])
}
export const chart = Statechart.make(Counting)
export const requirements = [open.resourceRequirements, chart.resourceRequirements]

export default chart
`,
  private03: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
const DraftFiles = DraftFile.as("DraftFiles")
export const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})
const rules = Rules.of<typeof Counting>()
export class Counting extends State.Atomic<Counting>()("Counting", {
  words: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CountWords.Done).update(Counting, ({ event }) => ({ words: event.value })),
    on(CountWords.Error),
  ])
}
export const chart = Statechart.make(Counting)
export const sentinel = "TOP-SECRET-SENTINEL-42"
export const hooks = DraftFile.of({
  acquire: ({ key }) => Effect.succeed({ text: "Withhold " + key + " from publication " + sentinel }),
  release: (_request) => Effect.void,
  releaseGrant: (_request) => Effect.void,
})
export const provider = DraftFile.toLayer(hooks)
export function count(draft: { readonly text: string }) {
  return draft.text.trim().split(/\\s+/u).length
}
export const projection = chart.at(Counting).select()
`,
  propagate01: `import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

// A named alternative must be forwarded explicitly at every spawn.
const PoolSlot = Pool.slot("PoolSlot")
export const named = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 2 },
  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})
const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.String,
})

const maximumDepth = 2
export const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },
  resources: [Pool.Input],
})
const Descendants = Self.each("Descendants")
const rules = Rules.of<typeof WorkNode>()
class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
  static states = States.make(() => [Branch, Leaf])
}
class Branch extends State.Atomic<Branch>()("Branch") {
  static rules = rules(this, ({ spawn, always }) => [
    spawn(
      Descendants,
      Query.map(Self.depth, (depth) =>
        depth < maximumDepth
          ? Object.fromEntries(
              depth === 0
                ? [["relay", "public/relay"]]
                : [
                    ["left", "public/a"],
                    ["right", "public/b"],
                  ],
            )
          : {},
      ),
    ).attenuate(
      Pool,
      Query.map(Self.depth, (depth) => (depth === 0 ? "public" : "public/")),
    ),
    always(Leaf).when(Query.map(Self.depth, (depth) => depth === maximumDepth)),
  ])
}
class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      UsePool,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ),
    on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value })),
    on(UsePool.Error),
  ])
}
export const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
const host = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = host(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),

    spawn(worker, () => "root").attenuate(Pool, ""),
  ])
}
export const chart = Statechart.make(Owner)
export default chart
`,
  propagate02: `import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.String,
})
const PoolSlot = Pool.slot("PoolSlot")
const maximumDepth = 2
export const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },

  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})
const Descendants = Self.each("Descendants")
const rules = Rules.of<typeof WorkNode>()
class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
  static states = States.make(() => [Branch, Leaf])
}
class Branch extends State.Atomic<Branch>()("Branch") {
  static rules = rules(this, ({ spawn, always }) => [
    spawn(
      Descendants,
      Query.map(Self.depth, (depth) =>
        depth < maximumDepth
          ? Object.fromEntries(
              depth === 0
                ? [["relay", "public/relay"]]
                : [
                    ["left", "public/a"],
                    ["right", "public/b"],
                  ],
            )
          : {},
      ),
    )
      .bind(Self.PoolSlot, Self.PoolSlot)
      .attenuate(
        Self.PoolSlot,
        Query.map(Self.depth, (depth) => (depth === 0 ? "public" : "public/")),
      ),
    always(Leaf).when(Query.map(Self.depth, (depth) => depth === maximumDepth)),
  ])
}
class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      UsePool,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ).using(Self.PoolSlot),
    on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value })),
    on(UsePool.Error),
  ])
}
export const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
const host = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = host(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),

    spawn(worker, () => "root")
      .bind(worker.PoolSlot, Pool)
      .attenuate(worker.PoolSlot, ""),
  ])
}
export const chart = Statechart.make(Owner)
export default chart
`,
  propagate03: `import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})
export const Report = Resource.make("Report", { key: Schema.String, resource: Schema.String })
const host = Rules.of<typeof Owner>()
const PoolSlot = Pool.slot("PoolSlot")
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = host(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),
    provide(Report),
    spawn(worker, () => "root")
      .bind(worker.PoolSlot, Pool)
      .attenuate(worker.PoolSlot, ""),
  ])
}
const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Struct({ report: Report.Output }),
})
const maximumDepth = 2
export const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },
  resources: [Report.Output],
  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})
export const Descendants: ReturnType<typeof Self.each<"Descendants">> = Self.each("Descendants")
const rules = Rules.of<typeof WorkNode>()
class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
  static states = States.make(() => [Branch, Leaf])
}
class Branch extends State.Atomic<Branch>()("Branch") {
  static rules = rules(this, ({ spawn, always }) => [
    spawn(
      Descendants,
      Query.map(Self.depth, (depth) =>
        depth < maximumDepth
          ? Object.fromEntries(
              depth === 0
                ? [["relay", "public/relay"]]
                : [
                    ["left", "public/a"],
                    ["right", "public/b"],
                  ],
            )
          : {},
      ),
    )
      .bind(Self.PoolSlot, Self.PoolSlot)
      .attenuate(
        Self.PoolSlot,
        Query.map(Self.depth, (depth) => (depth === 0 ? "public" : "public/")),
      ),
    always(Leaf).when(Query.map(Self.depth, (depth) => depth === maximumDepth)),
  ])
}
class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      UsePool,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ).using(Self.PoolSlot),
    on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value.report })),
    on(UsePool.Error),
  ])
}
export const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
export const chart = Statechart.make(Owner)
export default chart
export const leases = Pool.of({
  acquire: ({ key }) => Effect.succeed(key),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
export function store(calls: string[]) {
  return Report.of({
    prepare: ({ material }) =>
      Effect.sync(() => {
        calls.push("prepare " + material)
        return "report/" + material
      }),
    abandon: ({ path }) =>
      Effect.sync(() => {
        calls.push("abandon " + path.join("."))
      }),
    settle: ({ key }) =>
      Effect.sync(() => {
        calls.push("settle " + key)
      }),
  })
}
`,
  provider01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })

// The Playground supplies a parent. Starting chart on its own leaves the requirement open.
const host = Rules.of<typeof Preview>()
class Preview extends State.Atomic<Preview>()("Preview") {
  static rules = host(this, ({ provide, spawn }) => [provide(ModelPool), spawn(chart)])
}
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const rules = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })

export const chart = Statechart.make(PromptWorker)
export const requirements = chart.resourceRequirements
export const preview = Statechart.make(Preview)
export default preview
`,
  provider02: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Suspend = Schema.TaggedStruct("Suspend", {})
export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const WorkerCompletion = ModelPool.slot("WorkerCompletion")
const leaf = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = leaf(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(WorkerCompletion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })
export const worker = Statechart.make(PromptWorker)
const ModelPools = ModelPool.as("ModelPools")
const Backup = ModelPool.as("Backup")
const rules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(ModelPools),
    provide(Backup),
    spawn(relay).bind(relay.Completion, ModelPools),
  ])
}
const Completion = ModelPool.slot("Completion")
const forward = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = forward(this, ({ spawn }) => [spawn(worker).bind(worker.WorkerCompletion, Completion)])
}
export const relay = Statechart.make(Relay)
export const chart = Statechart.make(Host)

// Compare implicit resolution before choosing an explicit slot.
export function implicit(count: 0 | 1 | 2): Pick<typeof chart, "resourceRequirements"> {
  const tree = Rules.of<typeof Service>()
  class Service extends State.Compound<Service>()("Service") {
    static states = States.make(() => [Working, Standby])
    static rules = tree(this, ({ provide, on }) =>
      count === 0
        ? [on(Suspend, Standby)]
        : count === 1
          ? [on(Suspend, Standby), provide(ModelPools)]
          : [on(Suspend, Standby), provide(ModelPools), provide(Backup)],
    )
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = tree(this, ({ invoke, on }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done),
      on(CompletePrompt.Error),
    ])
  }
  class Standby extends State.Atomic<Standby>()("Standby") {
    static rules = tree(this, ({ provide }) => [provide(ModelPool)])
  }
  return Statechart.make(Service, { accepts: [Suspend] })
}

export default chart
`,
  provider03: `import { Activity, Resource, Rules, State, Statechart, type StatechartEngine } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
export const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const Completion = ModelPool.slot("Completion")
const sandbox = Rules.of<typeof Sandbox>()
export class Sandbox extends State.Atomic<Sandbox>()("Sandbox", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = sandbox(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Sandbox, ({ event }) => ({ result: event.value })),
    on(CompletePrompt.Error).update(Sandbox, ({ event }) => ({ result: event.error.reason })),
  ])
}
const request = () => ({ model: ModelPool.acquire("small") })
export const sandboxChart = Statechart.make(Sandbox)
const ModelPools = ModelPool.as("ModelPools")
const local = Rules.of<typeof Application>()
class Application extends State.Atomic<Application>()("Application") {
  static rules = local(this, ({ provide, spawn }) => [
    provide(ModelPools),
    spawn(jobChart).bind(jobChart.Completion, ModelPools),
  ])
}
const job = Rules.of<typeof Job>()
export class Job extends State.Atomic<Job>()("Job", { result: Schema.optionalKey(Schema.String) }) {
  static rules = job(this, ({ invoke, on, spawn }) => [
    spawn(sandboxChart).bind(sandboxChart.Completion, Completion),
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Job, ({ event }) => ({ result: event.value })),
    on(CompletePrompt.Error).update(Job, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const jobChart = Statechart.make(Job)
export const chart = Statechart.make(Application)

const pool = Rules.of<typeof Pool>()
class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = pool(this, ({ provide }) => [provide(ModelPools)])
}
export const PoolChart = Statechart.make(Pool)
const Pools = PoolChart.resource(ModelPools)
export function permitted(consumerRoot: { chartName: string }, claimant: { chartName: string }) {
  return consumerRoot.chartName === "Job" && claimant.chartName !== "Sandbox"
}
const access = [
  Pools.authorize({ input: ({ consumerRoot, claimant }) => permitted(consumerRoot, claimant) }),
]
const slots = { Completion: Pools.instance(Statechart.id("pool")) }
export const provider = ModelPool.toLayer({
  acquire: () => Effect.succeed("ready"),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
export const bindings = {
  activities: { CompletePrompt: CompletePrompt.of(({ input }) => Effect.succeed(input.model)) },
}

type Registration = Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
export const registerPool: Registration = PoolChart.register(undefined, { access }).pipe(
  Effect.provide(provider),
)
export const registerJob: Registration = jobChart.register(bindings, { slots })

export default chart
`,
  restart01: `import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
const Jobs = Self.each("Jobs")
const rules = Rules.of<typeof JobRunner>()
export class JobRunner extends State.Compound<JobRunner>()("JobRunner") {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", {
  enabled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        return (yield* Self.depth) === 0 && (yield* Active).enabled ? ["alpha"] : []
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add).update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const chart = Self.make(JobRunner)
`,
  restart02: `import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
const Jobs = Self.each("Jobs")
const rules = Rules.of<typeof JobRunner>()
export class JobRunner extends State.Compound<JobRunner>()("JobRunner") {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", {
  enabled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        return (yield* Self.depth) === 0 && (yield* Active).enabled ? ["alpha"] : []
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add).update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const chart = Self.make(JobRunner)
export const active = chart.at(Active).select()
`,
  restart03: `import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
export const Jobs: ReturnType<typeof Self.each<"Jobs">> = Self.each("Jobs")
const rules = Rules.of<typeof JobRunner>()
export class JobRunner extends State.Compound<JobRunner>()("JobRunner") {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", {
  enabled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        return (yield* Self.depth) === 0 && (yield* Active).enabled ? ["alpha"] : []
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add).update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const chart = Self.make(JobRunner)
export const active = chart.at(Active).select()
export const policy = { retries: { Again: () => ({ times: 1 }) } }
`,
  scope01: `import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Classes: ResourceScheduling.Classes<"urgent" | "normal"> = Resource.ServiceClass.make([
  "urgent",
  "normal",
])
const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
const Request = Schema.Struct({ path: Schema.String, permits: Schema.Int, serviceClass: Classes.schema })
export const DocumentStore = Resource.make("DocumentStore", { key: Schema.String, resource: Schema.String })
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
const read = Rules.of<typeof Reader>()
export class Reader extends State.Atomic<Reader>()("Reader", {
  request: Request,
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = read(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { request } }) => ({
      document: DocumentStore.acquire(request.path, {
        permits: request.permits,
        serviceClass: request.serviceClass,
      }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ result: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const reader = Statechart.make(Reader, {
  input: Request,
  init: ({ input }) => [new Reader({ request: input })],
})
const rules = Rules.of<typeof Owner>()

class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DocumentStore, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(reader, () => handbook).attenuate(DocumentStore, { prefix: "acme/", max: 2, tier: "normal" }),
  ])
}
export const handbook = { path: "acme/public/handbook.md", permits: 1, serviceClass: "normal" } as const
export const chart = Statechart.make(Owner)

export default chart
`,
  scope02: `import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Classes: ResourceScheduling.Classes<"urgent" | "normal"> = Resource.ServiceClass.make([
  "urgent",
  "normal",
])
const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
const Request = Schema.Struct({ path: Schema.String, permits: Schema.Int, serviceClass: Classes.schema })
export const DocumentStore = Resource.make("DocumentStore", { key: Schema.String, resource: Schema.String })
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
const read = Rules.of<typeof Reader>()
export class Reader extends State.Atomic<Reader>()("Reader", {
  request: Request,
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = read(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { request } }) => ({
      document: DocumentStore.acquire(request.path, {
        permits: request.permits,
        serviceClass: request.serviceClass,
      }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ result: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const reader = Statechart.make(Reader, {
  input: Request,
  init: ({ input }) => [new Reader({ request: input })],
})
const relay = Rules.of<typeof Middle>()
class Middle extends State.Atomic<Middle>()("Middle", { scope: Limit }) {
  static rules = relay(this, ({ spawn }) => [
    spawn(reader, () => handbook).attenuate(DocumentStore, ({ state }) => state.scope),
  ])
}
export const handbook = { path: "acme/public/handbook.md", permits: 1, serviceClass: "normal" } as const
export const middle = Statechart.make(Middle, {
  input: Limit,
  init: ({ input }) => [new Middle({ scope: input })],
})
const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DocumentStore, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(middle, () => narrower).attenuate(DocumentStore, { prefix: "acme/", max: 2, tier: "normal" }),
  ])
}
export const narrower = { prefix: "acme/public/", max: 1, tier: "normal" } as const
export const chart = Statechart.make(Owner)

export default chart
`,
  scope03: `import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Classes: ResourceScheduling.Classes<"urgent" | "normal"> = Resource.ServiceClass.make([
  "urgent",
  "normal",
])
const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
const Request = Schema.Struct({ path: Schema.String, permits: Schema.Int, serviceClass: Classes.schema })
export const DocumentStore = Resource.make("DocumentStore", { key: Schema.String, resource: Schema.String })
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
export const handbook = { path: "acme/public/handbook.md", permits: 1, serviceClass: "normal" } as const
const read = Rules.of<typeof Reader>()
export class Reader extends State.Atomic<Reader>()("Reader", {
  request: Request,
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = read(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { request } }) => ({
      document: DocumentStore.acquire(request.path, {
        permits: request.permits,
        serviceClass: request.serviceClass,
      }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ result: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const reader = Statechart.make(Reader, {
  input: Request,
  init: ({ input }) => [new Reader({ request: input })],
})
export const narrower = { prefix: "acme/public/", max: 1, tier: "normal" } as const
const relay = Rules.of<typeof Middle>()
class Middle extends State.Atomic<Middle>()("Middle", { scope: Limit, request: Request }) {
  static rules = relay(this, ({ spawn }) => [
    spawn(reader, ({ state }) => state.request).attenuate(DocumentStore, ({ state }) => state.scope),
  ])
}
export const middle = Statechart.make(Middle, {
  input: Request,
  init: ({ input }) => [new Middle({ scope: narrower, request: input })],
})
const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner", { request: Request }) {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DocumentStore, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(middle, ({ state }) => state.request).attenuate(DocumentStore, {
      prefix: "acme/",
      max: 2,
      tier: "normal",
    }),
  ])
}
export const chart = Statechart.make(Owner, {
  input: Request,
  init: ({ input }) => [new Owner({ request: input })],
})

export default chart

export const simulation = Simulator.make(chart, { input: handbook })
`,
  tree01: `import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.String,
})
const PoolSlot = Pool.slot("PoolSlot")
export function build(
  maximumDepth: number,
  breadth: number,
  capacity: number,
  prefix: string,
): {
  chart: Statechart.AnyStatechart
  worker: Statechart.AnyStatechart
} {
  const Self = Statechart.contract({
    name: "WorkNode",
    input: Schema.String,
    output: Schema.Never,
    error: Schema.Never,
    recursive: { maximumDepth },

    slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
  })
  const Descendants = Self.each("Descendants")
  const rules = Rules.of<typeof WorkNode>()
  class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
    static states = States.make(() => [Branch, Leaf])
  }
  class Branch extends State.Atomic<Branch>()("Branch") {
    static rules = rules(this, ({ spawn, always }) => [
      spawn(
        Descendants,
        Query.map(Self.depth, (depth) =>
          depth < maximumDepth
            ? Object.fromEntries(
                Array.from({ length: breadth }, (_, i) => [String(i), i === 0 ? "public/a" : "private/b"]),
              )
            : {},
        ),
      )
        .bind(Self.PoolSlot, Self.PoolSlot)
        .attenuate(Self.PoolSlot, prefix),
      always(Leaf).when(Query.map(Self.depth, (depth) => depth === maximumDepth)),
    ])
  }
  class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(
        UsePool,
        Query.gen(function* () {
          return { lease: Pool.acquire((yield* WorkNode).key) }
        }),
      ).using(Self.PoolSlot),
      on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value })),
      on(UsePool.Error),
    ])
  }
  const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
  const host = Rules.of<typeof Owner>()
  class Owner extends State.Atomic<Owner>()("Owner") {
    static rules = host(this, ({ provide, spawn }) => [
      provide(Pool, { capacity: Resource.Capacity.make(capacity) }),

      spawn(worker, () => "root")
        .bind(worker.PoolSlot, Pool)
        .attenuate(worker.PoolSlot, ""),
    ])
  }
  return { chart: Statechart.make(Owner), worker }
}
export const { chart, worker } = build(1, 1, 1, "public/")
export default chart
`,
  voucher01: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Voucher = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
}).pipe(Resource.retain)

export const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int }),
})
const rules = Rules.of<typeof Redeeming>()

export class Redeeming extends State.Atomic<Redeeming>()("Redeeming", {
  credit: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Voucher),
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done).update(Redeeming, ({ event }) => ({ credit: event.value.credit })),
    on(Redeem.Error),
  ])
}

export const chart = Statechart.make(Redeeming)
export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const calls: string[] = []
  const hooks = Voucher.of({
    acquire: ({ key }) => Effect.succeed({ credit: credits.get(key)! }),
    release: (_request) =>
      Effect.sync(() => {
        calls.push("release")
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag === "Consume") {
          calls.push(commit.id)
          credits.delete(key)
        }
      }),
  })
  return { credits, calls, hooks }
}
`,
  voucher02: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Voucher = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
}).pipe(Resource.consumeOnSuccess)
export const Receipt = Resource.make("Receipt", { key: Schema.String, resource: Schema.String })
export const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int, receipt: Receipt.Output }),
})
const rules = Rules.of<typeof Redeeming>()

export class Redeeming extends State.Atomic<Redeeming>()("Redeeming", {
  credit: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Voucher),
    provide(Receipt),
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done).update(Redeeming, ({ event }) => ({ credit: event.value.credit })),
    on(Redeem.Error),
  ])
}

export const chart = Statechart.make(Redeeming)
export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const calls: string[] = []
  const hooks = Voucher.of({
    acquire: ({ key }) => Effect.succeed({ credit: credits.get(key)! }),
    release: (_request) =>
      Effect.sync(() => {
        calls.push("release")
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag === "Consume") {
          calls.push(commit.id)
          credits.delete(key)
        }
      }),
  })
  return { credits, calls, hooks }
}
`,
  voucher03: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const RedemptionFailed = Schema.TaggedStruct("RedemptionFailed", {})
export const Voucher = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
}).pipe(Resource.consumeOnSuccess)

export const Redeem = Activity.make("Redeem", {
  input: Schema.Struct({ voucher: Voucher.Input }),
  success: Schema.Struct({ credit: Schema.Int }),
  error: RedemptionFailed,
})
const rules = Rules.of<typeof Checkout>()
class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Redeeming, Cancelled])
}
export class Redeeming extends State.Atomic<Redeeming>()("Redeeming", {
  credit: Schema.optionalKey(Schema.Int),
  failure: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Voucher),
    invoke(Redeem, () => ({ voucher: Voucher.acquire("voucher-1") })),
    on(Redeem.Done).update(Redeeming, ({ event }) => ({ credit: event.value.credit })),
    on(Redeem.Error).update(Redeeming, ({ event }) => ({ failure: event.error._tag })),
    on(Cancel, Cancelled),
  ])
}
class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
export const chart = Statechart.make(Checkout, { accepts: [Cancel] })
export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const calls: string[] = []
  const hooks = Voucher.of({
    acquire: ({ key }) => Effect.succeed({ credit: credits.get(key)! }),
    release: (_request) =>
      Effect.sync(() => {
        calls.push("release")
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag === "Consume") {
          calls.push(commit.id)
          credits.delete(key)
        }
      }),
  })
  return { credits, calls, hooks }
}
`,
}
