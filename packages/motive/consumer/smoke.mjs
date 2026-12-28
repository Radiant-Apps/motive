import assert from "node:assert/strict"
import { createRequire } from "node:module"
import {
  Selection,
  Simulator,
  Component,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  View,
} from "@radiantops/motive"
import { infer as inferChart } from "@radiantops/motive/experimental"
import { ByList } from "@radiantops/motive-proof-cases/Boundaries"
import { compile, Kernel } from "@radiantops/motive/driver"
import { Cause, Result, Effect, Option, Schema, SchemaIssue } from "effect"
import {
  account,
  Account,
  banner,
  desk,
  Editorial,
  EditorialWaiting,
  ExecutorChart,
  LastReview,
  Legal,
  LegalWaiting,
  operator,
  PlannerChart,
  reader,
  SendChart,
  TicketChart,
  twoWaitings,
  write,
} from "@radiantops/motive-proof-cases"
import {
  Assigned,
  Assign,
  Pause,
  Resolve,
  guardedBanner,
  paired,
  message,
  summary,
  activeWork,
} from "@radiantops/motive-proof-cases/Ticket"
import { Review } from "@radiantops/motive-proof-cases/Desk"
import { both } from "@radiantops/motive-proof-cases/TwoWaitings"
import { Profile, deep, mandatory, leaf, seeded } from "@radiantops/motive-proof-cases/Laws"
import { route } from "@radiantops/motive-proof-cases/AccountRouter"
import {
  DecodeRevision,
  EncodeRevision,
  Revision,
  Submission,
  WriteInput,
  EditTree,
  Submit,
  staged,
  Write,
  failure,
} from "@radiantops/motive-proof-cases/Send"
import { recursiveNames, Planner, Plan } from "@radiantops/motive-proof-cases/PlannerExecutor"
import {
  byList,
  inferred,
  promised,
  forgotten,
  closed,
  Verified,
} from "@radiantops/motive-proof-cases/Boundaries"

const b = await import("./" + process.argv[2] + "/index.js")
await import("./" + process.argv[2] + "/resources.js")
const { submit } = await import("./" + process.argv[2] + "/guide.js")
const { reply: accepted, end: submitted } = await Effect.runPromise(submit)
assert.equal(accepted.outcome, "Handled")
assert.equal(submitted.value, "Sam")
const { roundTrip } = await import("./" + process.argv[2] + "/runtime.js")
assert.deepEqual(await Effect.runPromise(roundTrip), {
  author: "Sam",
  paused: true,
  resumed: "Sam",
  projected: { id: "42", who: "Sam" },
  seq: 2,
  result: "Done",
})
assert.deepEqual(inferChart(ByList).accepts, [])
const require = createRequire(import.meta.url)
assert.equal(require("@radiantops/motive").State, State)
await assert.rejects(import("@radiantops/motive/dist/State.js"), {
  code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
})
const tags = (xs) => xs.map((x) => x._tag)
const get = (selection, frame) => Option.getOrThrow(Selection.option(selection, frame))
const boot = (chart, input) => Kernel.boot(compile(chart), input).snapshot
const first = { editId: "A", submission: "thread/A" }
const next = { editId: "B", submission: "thread/B" }
const projected = Resource.ProducerSchemaOf(EditTree)
const branch = { text: Submission.acquire("t/1"), revision: 1, children: [] }
assert.equal(projected.make({ ...branch, children: [branch] }).children[0].text.key, "t/1")
assert.throws(
  () => projected.make({ ...branch, children: [{ ...branch, text: { text: "private" } }] }),
  /Schema validation failed/,
)
for (const project of [Resource.ProducerSchemaOf, Resource.DurableSchemaOf, Resource.HandlerSchemaOf]) {
  const schema = project(WriteInput)
  assert.equal(typeof schema.make, "function")
  assert(Schema.isSchema(schema))
}
const refused = Resource.Unavailable(Submission)
const busy = {
  resource: "Submission",
  key: first.submission,
  permits: 1,
  path: ["edits", 0, "text"],
  reason: "Busy",
}
assert.equal(refused.make(busy)._tag, "ResourceUnavailable")
assert.throws(() => refused.make({ ...busy, permits: 0 }))
assert.throws(() => refused.make({ ...busy, path: ["edits", -1] }))
assert.throws(() => refused.make({ ...busy, reason: "Timeout" }))
const why = Cause.fail({ _tag: "Conflict", at: 7 })
const open = Effect.runSync(
  Simulator.make(SendChart, {
    input: { thread: "thread", head: 7 },
    timers: { Deadline: ({ input }) => input.milliseconds },
    keyIdentity: (_resource, key) => JSON.stringify(String(key)),
  }),
)
const queue = [first, next].reduce(
  (sim, edit) => Result.getOrThrow(sim.send(Submit.make(staged(edit, edit.editId)))),
  open,
)
const blocked = get(failure, Result.getOrThrow(queue.reject(Write, why)).snapshot)
assert.equal(blocked.pending.editId, "A")
assert.equal(blocked.queue[1].editId, "B")
assert.deepEqual(blocked.reason.cause, why)
const born = boot(TicketChart, { ticketId: "42" })
assert.deepEqual(tags(born.states), ["Ticket", "Working", "Unassigned"])
assert.equal(get(b.phase, born).substate._tag, "Unassigned")
assert(Option.isNone(banner.evaluate(born)))
const assigned = Kernel.step(born.program, born, {
  _tag: "Event",
  event: Assign.make({ assignee: "Sam" }),
}).snapshot
assert.equal("read" in Query, false)
assert.throws(() => banner.evaluate(assigned.states), /SnapshotRequired/)
assert(TicketChart.at(Assigned).isPresent(assigned))
assert.equal(banner(assigned).who, "Sam")
assert.deepEqual(get(banner, assigned), { id: "42", who: "Sam" })
assert.deepEqual(get(b.ticket, assigned), get(banner, assigned))
assert(Option.isNone(guardedBanner.evaluate(born)))
assert.deepEqual(get(guardedBanner, assigned), { id: "42", who: "Sam" })
assert.deepEqual(get(paired, assigned), ["42", "Sam"])
assert.equal(get(message, assigned), "42 assigned to Sam")
assert.equal(get(summary, assigned), get(message, assigned))
assert.equal(get(activeWork, born)._tag, "Unassigned")
assert(Option.isNone(get(b.optionalReason, assigned)))
assert.throws(() => new Assigned({ assignee: "" }))
assert.throws(() => Resolve.make({ assignee: "Sam", summary: "" }))
assert.throws(() => Pause.make({ reason: "" }))
assert.deepEqual(Effect.runSync(reader.project("banner", born)), { _tag: "None" })
assert.deepEqual(Effect.runSync(operator.project("banner", assigned)), {
  _tag: "Some",
  value: { id: "42", who: "Sam" },
})
const nullable = reader.withView("nullable", TicketChart.at(Assigned).select(Query.of(null)), {
  schema: Schema.Null,
  error: Schema.Never,
})
assert.deepEqual(Effect.runSync(nullable.project("nullable", born)), { _tag: "None" })
assert.deepEqual(Effect.runSync(nullable.project("nullable", assigned)), { _tag: "Some", value: null })
assert.equal(reader.send.length, 0)
assert.equal(operator.send.length, 1)
assert.throws(() => reader.withSend(Verified), /ViewSendMustBePublic/)
assert.throws(
  () => View.make(desk).withView("stolen", banner, reader.views.banner),
  /SelectionMustBelongToViewChart/,
)
assert.deepEqual(
  [byList, inferred, promised, forgotten, closed].map((c) => c.accepts.length),
  [2, 2, 2, 1, 0],
)

const waiters = get(both, boot(twoWaitings))
assert(waiters[0] instanceof LegalWaiting && waiters[1] instanceof EditorialWaiting)
for (const w of waiters) assert.deepEqual(Schema.encodeSync(w.constructor)(w), { _tag: "Waiting" })
assert.notEqual(Legal.Waiting, Editorial.Waiting)
assert.equal(desk.paths.get(Legal.Waiting), "Reviewing.Legal.Waiting")
assert.equal(desk.paths.get(Editorial.Waiting), "Reviewing.Editorial.Waiting")
assert.equal(LastReview.default.target(), Legal.Waiting)
assert.deepEqual(
  desk.accepts.slice(0, 2).map((e) => e.prefix),
  ["Legal/", "Editorial/"],
)
const reviewing = boot(desk)
assert.deepEqual(tags(reviewing.states), ["Desk", "Reviewing", "Legal", "Waiting", "Editorial", "Waiting"])
assert(get(b.left, reviewing) instanceof Legal.Waiting)
assert(get(b.right, reviewing) instanceof Editorial.Waiting)
assert(!("Unresolved" in Account.Content))
const start = boot(account, { accountId: "one", limit: 10 })
assert.equal(get(route, start)._tag, "Unresolved")
assert.equal(start.states[0].helpOpen, false)
assert.deepEqual(account.extensions.Content.Router.paths, ["/settings", "/profile"])
const decoded = Schema.decodeUnknownSync(Account)({
  _tag: "Account",
  accountId: "one",
  limit: "10",
  helpOpen: true,
})
assert(decoded instanceof Account)
assert.equal(decoded.label(), "one/10")
assert.equal(Schema.encodeSync(Account)(decoded).limit, "10")
const profile = { name: "Sam", mutable: "x", age: 17 }
assert.equal(new Profile(profile).enabled, true)
assert.throws(
  () => new Profile({ ...profile, age: -1 }),
  (e) => SchemaIssue.makeFormatterDefault()(e.cause).includes("NegativeAge"),
)
const People = Component.make(() => Profile)
class Person extends People.as()("Person") {}
assert.equal(new Person(profile).display(), "Sam")
assert.throws(
  () => new Person({ ...profile, age: -1 }),
  (e) => SchemaIssue.makeFormatterDefault()(e.cause).includes("NegativeAge"),
)
assert.equal(get(mandatory, boot(deep)), "Depth16")
assert.equal(get(leaf, boot(deep)), "Depth0")
assert.deepEqual(tags(seeded.initialize("board")), [
  "BoardAtBirth",
  "Dashboard",
  "Left",
  "Idle",
  "Right",
  "Only",
])

assert.deepEqual(tags(SendChart.initialize({ thread: "t", head: 8 })), ["Send", "Ready"])
assert.deepEqual(Submission.acquire("t/1"), {
  _tag: "ResourceClaim",
  resource: "Submission",
  key: "t/1",
  permits: 1,
})
assert.throws(() => Submission.acquire("t/1", { permits: 0 }), /PositivePermitsRequired/)
const delivered = []
const result = Effect.runSync(
  write({
    input: { editId: "A", text: { text: "hello" }, base: 8 },
    send: (event) =>
      Effect.sync(() => {
        delivered.push(["in", event._tag, event.editId])
      }),
    emit: (event) =>
      Effect.sync(() => {
        delivered.push(["out", event._tag, event.editId])
      }),
    idempotencyKey: "append-A",
  }),
)
assert.deepEqual(result, { head: { append: "hello", base: 8 } })
assert.deepEqual(delivered, [
  ["in", "Progress", "A"],
  ["out", "Appending", "A"],
])
assert.equal(
  Effect.runSync(
    Schema.decodeUnknownEffect(Revision)("v8").pipe(
      Effect.provideService(DecodeRevision, (s) => Number(s.slice(1))),
    ),
  ),
  8,
)
assert.equal(
  Effect.runSync(
    Schema.encodeEffect(Revision)(9).pipe(Effect.provideService(EncodeRevision, (n) => "v" + n)),
  ),
  "v9",
)
assert.deepEqual(recursiveNames, ["Planner", "Executor"])
assert.deepEqual(tags(PlannerChart.initialize()), ["Planner", "Decide"])
assert.deepEqual(tags(ExecutorChart.initialize()), ["Executor", "Perform"])
assert.throws(() => Planner.make(Plan), /ContractMayCloseOnce/)
const member = { output: Schema.Never, error: Schema.Never }
assert.throws(
  () =>
    Statechart.contract({ recursive: { maximumDepth: 2 }, members: { One: member } }, ({ One }) => {
      class OneRoot extends State.Atomic()("One") {}
      return { One: { ...One.make(OneRoot) } }
    }),
  /ContractGroupMustCloseOwnMember/,
)

// JavaScript can bypass static evidence, including with indistinguishable constructors.
class Impostor extends State.Atomic()("Assigned", { assignee: Schema.NonEmptyString }) {}
assert.throws(() => TicketChart.at(Impostor), /ReferenceMustBelongToChart/)
assert.throws(
  () => TicketChart.at(Assigned).select(Query.option(Impostor)).evaluate(assigned),
  /ReferenceMustBelongToChart/,
)
assert.throws(
  () =>
    TicketChart.select(
      Query.gen(function* () {
        return yield* Assigned
      }),
    ).evaluate(born),
  /SnapshotStrictReadRequiresActiveState/,
)
class Unrelated extends State.Atomic()("Unrelated") {
  static rules = Rules.of()(this, ({ on }) => [on(Pause, Impostor, () => ({ assignee: "x" }))])
}
class ForeignTarget extends State.Compound()("ForeignTarget") {
  static states = States.make(() => [Unrelated, Real])
}
class Shared extends State.Atomic()("Shared") {}
class Left extends State.Compound()("Left") {
  static states = States.make(() => [Shared])
}
class Right extends State.Compound()("Right") {
  static states = States.make(() => [Shared])
}
class Both extends State.Parallel()("Both") {
  static states = States.make(() => [Left, Right])
}
assert.throws(() => Statechart.make(Both), /StateMountsAtMostOnce.*Left.Shared.*Right.Shared/)
class Duplicate extends State.Compound()("Duplicate") {
  static states = States.make(() => [Assigned, Impostor])
}
assert.throws(() => Statechart.make(Duplicate), /SiblingTagsMustBeDistinct/)
class Real extends State.Atomic()("Assigned", { assignee: Schema.NonEmptyString }) {}
assert.throws(() => Statechart.make(ForeignTarget), /ReferenceMustBelongToChart/)
assert.throws(
  () => Statechart.make(Real, { init: () => [new Real({ assignee: "x" })] }),
  /InitRequiresInput/,
)
const forged = Statechart.make(Real, { input: Schema.Void, init: () => [new Impostor({ assignee: "x" })] })
assert.throws(() => forged.initialize(), /ReferenceMustBelongToChart/)
class CrossPin extends State.Compound()("CrossPin") {
  static states = States.make(() => [Parallel])
}
class Parallel extends State.Parallel()("Reviewers") {
  static states = States.make(() => [Legal, Editorial])
  static rules = Rules.of()(this, ({ on }) => [
    on(State.done(this), ({ match }) =>
      match.when([[Legal, Editorial.Approved]], (then) => then()).orElse(),
    ),
  ])
}
assert.throws(() => Statechart.make(CrossPin), /OutcomeMustBelongToRegion/)
class Host extends Review.as()("Host") {
  static rules = Rules.of()(this, ({ on }) => [on(this.events.Inspect)])
}
assert.throws(() => Statechart.make(Host), /HostArmMustNotShadowDefinitionArm/)
console.log(
  "Packed consumer, schemas, placements, projections, handler, contracts and bypass controls passed",
)
