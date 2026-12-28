import { eventName } from "@radiantops/motive/driver"
import type { PlaygroundExample, SiteCatalog } from "../contracts.js"
import { exhibits } from "../scenarios/exhibits.js"

const call = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}

class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}

class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted)])
}

class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })
`

const keypad = `import { Guard, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Enter = Schema.TaggedStruct("Enter", { code: Schema.String })
const Lock = Schema.TaggedStruct("Lock", {})

const Cooldown = Timer.relative("Cooldown")
const rules = Rules.of<typeof Keypad>()

class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked, LockedOut])
  static rules = rules(this, ({ on }) => [
    on(Lock, Locked, () => ({ attempts: 0 })).when(Guard.active(Unlocked)),
  ])
}

class Locked extends State.Atomic<Locked>()("Locked", { attempts: Schema.Int }) {
  static rules = rules(this, ({ on }) => [
    on(Enter, Unlocked).when(({ event }) => event.code === "1234"),
    on(Enter, LockedOut).when(({ state }) => state.attempts === 2),
    on(Enter).update(Locked, ({ state }) => ({ attempts: state.attempts + 1 })),
  ])
}

class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

class LockedOut extends State.Atomic<LockedOut>()("LockedOut") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Cooldown),
    on(Cooldown.Done, Locked, () => ({ attempts: 0 })),
  ])
}

export const KeypadChart = Statechart.make(Keypad, {
  accepts: [Enter, Lock],
  input: Schema.Void,
  init: () => [new Locked({ attempts: 0 })],
})

export const simulation = Simulator.make(KeypadChart, { input: undefined, timers: { Cooldown: "1 second" } })
`

const checkout = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Submit = Schema.TaggedStruct("Submit", { amount: Schema.Int })
const Revise = Schema.TaggedStruct("Revise", { amount: Schema.Int })
const Confirm = Schema.TaggedStruct("Confirm", {})

const rules = Rules.of<typeof Checkout>()

class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Draft, Reviewing, Confirmed, Declined])
}

class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Reviewing, ({ event }) => ({ amount: event.amount }))
      .when(({ event }) => event.amount > 0),
  ])
}

class Reviewing extends State.Atomic<Reviewing>()("Reviewing", { amount: Schema.Int }) {
  static rules = rules(this, ({ on }) => [
    on(Revise, Reviewing, ({ event }) => ({ amount: event.amount }))
      .when(({ event }) => event.amount > 0)
      .reenter(),
    on(Confirm, Confirmed, ({ state }) => ({ amount: state.amount }))
      .when(({ state }) => state.amount <= 500),
    on(Confirm, Declined),
  ])
}

class Confirmed extends State.Done<Confirmed>()(
  "Confirmed", Schema.Struct({ amount: Schema.Int }),
) {}
class Declined extends State.Done<Declined>()("Declined") {}

export const CheckoutChart = Statechart.make(Checkout, {
  accepts: [Submit, Revise, Confirm],
})
`

const strictRead = `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const SignIn = Schema.TaggedStruct("SignIn", { name: Schema.NonEmptyString })
const SignOut = Schema.TaggedStruct("SignOut", {})

const rules = Rules.of<typeof Session>()

class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Guest, Member])
}

class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = rules(this, ({ on }) => [
    on(SignIn, Member, ({ event }) => ({ name: event.name })),
  ])
}

class Member extends State.Atomic<Member>()("Member", { name: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on }) => [on(SignOut, Guest)])
}

export const SessionChart = Statechart.make(Session, { accepts: [SignIn, SignOut] })

// Session stays active while Guest and Member take turns.
export const visitor = SessionChart.at(Session).select(Query.option(Member))

// Uncomment to see StrictReadMustBeProvablyActive.
// SessionChart.at(Session).select(Query.gen(function* () { return yield* Member }))
`

const stuckOrder = `import { Activity, Guard, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"

const Charge = Activity.make("Charge", {
  success: Schema.Void,
  error: Schema.Literal("Declined"),
})
const Reserve = Activity.make("Reserve", {
  success: Schema.Void,
  error: Schema.Literal("SoldOut"),
})
const Refund = Activity.make("Refund", { success: Schema.Void })
const rules = Rules.of<typeof Order>()

class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Fulfilling, Refunding, Shipped, Cancelled])
}
class Fulfilling extends State.Parallel<Fulfilling>()("Fulfilling") {
  static states = States.make(() => [Payment, Stock])
  static rules = rules(this, ({ always }) => [
    always(Shipped).when(Guard.and(Guard.active(Paid), Guard.active(Reserved))),
    // What if the card is charged and the item is sold out? Uncomment this, then run it again.
    // always(Refunding).when(Guard.and(Guard.active(Paid), Guard.active(SoldOut))),
  ])
}
class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done, Paid),
    on(Charge.Error, Cancelled),
  ])
}
class Paid extends State.Atomic<Paid>()("Paid") {}
class Stock extends State.Compound<Stock>()("Stock") {
  static states = States.make(() => [Reserving, Reserved, SoldOut])
}
class Reserving extends State.Atomic<Reserving>()("Reserving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Reserve),
    on(Reserve.Done, Reserved),
    on(Reserve.Error, SoldOut),
  ])
}
class Reserved extends State.Atomic<Reserved>()("Reserved") {}
class SoldOut extends State.Atomic<SoldOut>()("SoldOut") {}
class Refunding extends State.Atomic<Refunding>()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Refund), on(Refund.Done, Cancelled)])
}
class Shipped extends State.Done<Shipped>()("Shipped") {}
class Cancelled extends State.Done<Cancelled>()("Cancelled") {}

export const OrderChart = Statechart.make(Order)

// List every way each Activity can end. No handler runs.
const model = {
  activities: {
    Charge: [Exit.void, Exit.fail("Declined")],
    Reserve: [Exit.void, Exit.fail("SoldOut")],
    Refund: [Exit.void],
  },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof OrderChart>

export const check = ModelCheck.explore(OrderChart, model)
`

export const sqliteHostSetup = `# In an ESM project with Node 24.12 or later
pnpm add @radiantops/motive-alchemy@0.1.0 @radiantops/motive@0.1.0 @radiantops/motive-rpc@0.1.0 \\
  effect@4.2.1 @effect/platform-node@4.2.1 @effect/sql-pg@4.2.1 @effect/sql-sqlite-node@4.2.1
node server.ts

# In another terminal
curl -f http://127.0.0.1:3000/readyz`

const host = `/*
${sqliteHostSetup}
*/
import * as Alchemy from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import { Effect } from "effect"
${call}
// The durable host recovers the same call on every start.
export const app = Alchemy.make({
  name: "voice-call",
  registrations: CallChart.toLayer(),
  rpc: [],
  beforeServe: Effect.gen(function* () {
    const call = (yield* CallChart.client)(Statechart.id("standup-call"))
    yield* call.start()
  }),
})

await Effect.runPromise(Node.run(app, {
  host: "127.0.0.1",
  port: 3000,
  storage: { kind: "sqlite", sqlitePath: "./call.sqlite" },
}))
`

export interface SectionExample extends PlaygroundExample {
  readonly section: string
}

export const builtInPlaygroundExamples = [
  {
    id: "call",
    lessonId: "start/getting-started",
    title: "Voice Call",
    filename: "call.ts",
    mode: "browser",
    sourceCode: call,
    summary:
      "Send Connect, then Mute. HangUp works from either Live or Muted because Connected handles it.",
  },
  {
    id: "checkout",
    lessonId: "start/crash-course",
    title: "Checkout (simplified)",
    filename: "checkout.ts",
    mode: "browser",
    sourceCode: checkout,
    summary: "Submit a positive amount, then revise it before confirming to test the $500 limit.",
  },
  {
    id: "keypad-guard",
    lessonId: "events-and-transitions/guards",
    title: "Keypad guards",
    filename: "keypad.ts",
    mode: "browser",
    sourceCode: keypad,
    summary: "Enter 1234 to unlock, or try three wrong codes and advance the cooldown clock.",
  },
  {
    id: "ticket",
    lessonId: "data-and-queries/query-option",
    title: "Ticket history",
    filename: "ticket.ts",
    mode: "browser",
    sourceCode: exhibits.ticket,
    summary: "Assign a ticket, pause it, then resume to recover the same assignee.",
  },
  {
    id: "strict-read",
    lessonId: "data-and-queries/query-option",
    title: "Optional reads",
    filename: "session.ts",
    mode: "browser",
    sourceCode: strictRead,
    summary: "Sign in to create a Member. Uncomment the last line to test a strict read.",
  },
  {
    id: "stuck-order",
    lessonId: "run-and-observe/model-checking",
    title: "Stuck order",
    filename: "stuck-order.ts",
    mode: "browser",
    sourceCode: stuckOrder,
    summary:
      "Check found an order that is paid for and never ships. Step through it, uncomment the line in Fulfilling, and run it again.",
  },
  {
    id: "alchemy-host",
    lessonId: "deployment/overview",
    title: "Durable Alchemy host",
    filename: "server.ts",
    mode: "host",
    sourceCode: host,
    summary:
      "Inspect how Alchemy recovers a voice call from SQLite. Edit and typecheck the Node program, then download it.",
  },
] as const satisfies readonly PlaygroundExample[]

// Compile host imports in a separate virtual directory per editor. The files
// come from the same published exhibits as the standalone compiler proofs.
export function playgroundSiblings(
  catalog: SiteCatalog,
  example: PlaygroundExample,
): Readonly<Record<string, string>> {
  if (example.mode !== "host" || example.lessonId !== "deployment/overview" || !example.beatId) return {}
  const lesson = catalog.getLesson(example.lessonId)
  const available = new Map<string, string>([["deskChart.ts", exhibits.desk]])
  for (const section of lesson?.proseSections ?? []) {
    for (const block of section.blocks) {
      if (block._tag !== "Code" || block.language !== "ts" || !block.filename) continue
      const name = block.filename === "alchemy-server.ts" ? "server.ts" : block.filename
      available.set(name, block.code)
    }
  }
  const files = new Map<string, string>()
  function include(text: string) {
    for (const [, ref] of text.matchAll(/from "\.\/([\w.-]+)"/gu)) {
      const name = ref!.replace(/\.js$/u, ".d.ts")
      if (name === example.filename || files.has(name)) continue
      const code = available.get(name)
      if (!code) throw new Error("Missing host project file " + name)
      files.set(name, code)
      include(code)
    }
  }
  include(example.sourceCode)
  return Object.fromEntries(files)
}

// Keep the Playground instructions specific to the actions available in the
// virtual host. The simulator does not run provider hooks.
const guides: Readonly<Record<string, string>> = {
  "emit-01": "Send Approve with an order ID and inspect Approved in the diagram.",
  "emit-02":
    "Send Approve with an order ID. Check that Approved is active and find ReceiptRequested in the source.",
  "ports-03":
    'Resolve Deposit and Balance with different receipt strings, such as "deposit-1" and "balance-2". Watch each activity leave the list.',
  "timers-and-arm-01": "Send BeginWaiting, then Expire. Find both commands in the trace.",
  "timers-and-arm-02":
    "Send BeginWaiting and advance 800 ms twice. Waiting handles Done without leaving. Advance again to see that the timer stays spent.",
  "timers-and-arm-03":
    "Send BeginWaiting, advance 800 ms and send Complete. Advance 1000 ms to check that Completed stays active. Restart, send BeginWaiting and advance 1600 ms to reach Expired.",
  "timer-inputs-01": "Send BeginWaiting and advance 1600 ms to reach the deadline.",
  "timer-inputs-02":
    "Send BeginWaiting with 1200 ms, then ChangeDelay with 2400 ms. Check the remaining time before and after RestartDeadline.",
  "timer-done-01":
    "Send BeginWaiting and advance 1300 ms. Check that the step number changes while Waiting stays active.",
  "timer-done-02": "Send BeginWaiting and advance 1300 ms. Check that Expired is active.",
  "named-timer-occurrences-01": "Send BeginWaiting and advance 1400 ms to fire Deadline.",
  "named-timer-occurrences-02":
    "Send BeginWaiting with reminderMs set to 800 and expirationMs to 1900. Advance 800 ms, check which timer remains and advance to the next deadline.",
  "restart-and-cancel-01":
    "Send BeginWaiting, advance 600 ms and send RestartDeadline. Advance 1600 ms to reach the new deadline at 2200 ms.",
  "restart-and-cancel-02":
    "Send BeginWaiting, then CancelDeadline. Advance 1600 ms and check that Waiting stays active. Send RestartDeadline to arm it again.",
  "virtual-time-01": "Advance 4000 ms. Compare the time left on both timers, then advance another 1000 ms.",
  "virtual-time-02": "Fire RightDeadline now. Compare the active states in Left and Right.",
  "virtual-time-03": "Send RestartRight and fire the current RightDeadline. Compare the two regions.",
  "on-01":
    "Inspect Locked. Find the UnlockDoor listener on Unlocked and check which events are available now.",
  "event-schemas-01":
    "Send Refresh and inspect the new step. Compare the accepted events with the schemas in the source.",
  "event-schemas-02": "Send ChangeMessage with spaces around the text. Inspect the message on Board.",
  "targetless-on-01": "Send StartStream and check which state listens for Heartbeat in the source.",
  "targetless-on-02":
    "Send StartStream and two Heartbeat events. Check the step number and the Keepalive timer.",
  "activity-done-01": "Resolve ReviewOrder with an approval code and inspect Accepted.",
  "activity-done-02":
    "Resolve ReviewOrder with an approval code and compare it with the value on Accepted.",
  "activity-error-01":
    "Reject ReviewOrder and inspect NeedsReview. Restart and try resolving the activity instead.",
  "activity-error-02": "Reject ReviewOrder with a reason and compare it with the reason on NeedsReview.",
  "macrostep-02": "Send Drain and look for MicrostepLimitExceeded. Check that Ready stays active.",
  "state-topology-and-history-01": "Send Pause, then Deep. Check which state the editor restores.",
  "model-checking-01":
    "Read the witness in Check, then load it to step through the two outcomes that strand the order.",
  "model-checking-02":
    "Check has passed. Resolve Charge and reject Reserve yourself to watch the order move to Refunding.",
  "model-checking-03":
    "Load the witness from Check. Give Cancel a second rule that refunds a paid order, then run it again.",
  "model-checking-04":
    "Load the witness from Check, then reject Refund again and again. The state never changes.",
  "model-checking-05":
    "Compare the two results in Check. Change maxDepth from 2 to 5 to let the short search finish too.",
  "activity-and-child-outcomes-02":
    "Send Replace, then resolve or reject the current FetchRecord. Compare the two active regions.",
  "repeated-placements-and-occurrence-identity-03":
    "Fire Left.Waiting.Pulse now. Check that Right.Waiting.Pulse is still running.",
  "nested-routing-01": "Send Assign with an assignee and inspect the Ticket state.",
  "recipes-01": 'Send Select with ["b", "c"] as the keys. Inspect the remaining watchers.',
  "testing-simulation-and-conformance-01":
    "Advance 1000 ms to expire the lookup. Restart and resolve Lookup first to compare the two outcomes.",
  "deep-history-02":
    "Send Resume, BeginEditing and RenameDraft. Send Pause and Resume to inspect the restored draft and timer.",
  "keys-and-incarnation-identity-03":
    "Send SetOpen with false, then true. Check when Watchers[guide] reappears.",
}
// Host beats have a source editor and file export, but no lesson controls.
const hostGuides: Readonly<Record<string, string>> = {
  "call-12":
    "Trace the voice call from registration to NodeRuntime.runMain. Change the instance ID and typecheck the program.",
  "deployment-01":
    "Inspect the separate member and operator policies in server.ts. Download the desk chart alongside the server.",
  "deployment-02":
    "Inspect how the Docker host connects the review desk to PostgreSQL. Edit the replica count and typecheck the stack.",
  "deployment-03":
    "Trace how externalVault delegates to a private adapter. Download the vault module and its adapter declaration.",
  "engines-02":
    "Inspect how a Cluster runner publishes a document and handles IndexRequested. Edit the SQLite filename and typecheck the host.",
  "engines-03":
    "Compare the SharedWorker entry point with the tab client, see how the Web Lock coordinates IndexedDB access, and typecheck or download the worker files.",
  "committed-inspection-and-provenance-01":
    "Inspect the read-only SQL query for a Fulfillment checkpoint. Edit the target ID and typecheck the reader.",
  "committed-inspection-and-provenance-02":
    "Trace the SQL outbox cursor through seq and actionIndex. Remove the second field to see why TypeScript requires both.",
  "incidents-and-parking-01":
    "Download the program to see how a failed Check Activity parks the order. Find the incident ID in listParked for a later redriveParked request.",
  "incidents-and-parking-02":
    "Inspect how the host looks up an incident and a prior request separately. Edit the request ID and typecheck the lookup.",
  "incidents-and-parking-03":
    "Copy the redriveOutbox call that retries exhausted Pick and Label notifications while the order stays parked. Follow redriveParked to the Check result.",
  "build-a-machine-02":
    "Inspect the scoped memory engine that starts ticket-42. Edit the ticket ID and typecheck the startup code.",
  "views-and-rpc-02":
    "Compare the Board View over WebSocket, streaming HTTP and unary HTTP. Copy the endpoint definitions and their access policies.",
}

export function playgroundSummary(item: PlaygroundExample): string {
  if (item.mode === "host") {
    if (!item.beatId) return item.summary
    const guide = hostGuides[item.id]
    if (!guide) throw new Error("Missing host Playground guide for " + item.id)
    return guide
  }
  const guide = guides[item.id]
  if (guide) return guide
  if (item.id.startsWith("member-outcomes-and-aggregate-barriers-"))
    return "Send FinishRegion with the key us-east. Resolve the corresponding child and inspect the remaining regions."
  if (item.id.startsWith("expiration-and-acknowledgement-"))
    return "Resolve Issue with a code and advance 100 ms. Check the step trace for the expiration."
  if (/^checkout-\d+$/u.test(item.id))
    return "Send SubmitOrder with a positive total, then resolve the payment or reject it with a reason."
  if (/^account-\d+$/u.test(item.id))
    return "Prepare v2 at 10:12 UTC or later. The review stays due at 10:30. Advance the clock to reach the deadline, or fire it early."
  if (/^approval-\d+$/u.test(item.id))
    return "Send Approve to inspect the proposed state. Open the lesson to compare recovery before and after commit."
  if (item.id === "review-01")
    return "Checking has no mounted work. Open the next example to invoke a review."
  if (item.id === "review-02")
    return "Resolve ReviewOrder with an approval code, or send Cancel to stop the review."
  if (item.id === "draft-03")
    return "Resolve Publish with a document key, or reject it with a reason. Publication confirms automatically."
  if (item.id.startsWith("draft-"))
    return "Resolve or reject ReadDraft, or send Cancel while the read is running."
  if (!item.beatId || !item.chart) return item.summary
  if (item.id.startsWith("call-") && item.chart.accepts.length)
    return "Send Connect and inspect the active states. Compare the available events with the rules in the source."
  if (item.id.startsWith("chart-and-instance-"))
    return "Send UnlockDoor and compare the active states at steps 1 and 2."
  const first = item.chart.accepts[0]
  if (first && item.chart.name === "PackingList")
    return (
      "Inspect the items on Collecting, then send " +
      eventName(first) +
      " and compare the facets in the Workbench inspector."
    )
  if (/^(?:match|keypad)-/u.test(item.id))
    return "Send EnterCode with 0000. Restart and try 1234. Compare the two paths."
  if (/^(?:internal-descendant-transitions|reenter)-/u.test(item.id))
    return "Send SaveDraft and then SelectProfile. Check the draft on Workspace and inspect the exits in Diff."
  if (first)
    return "Send " + eventName(first) + " and use Diff to see what changed in " + item.chart.name + "."
  return "Inspect the initial state and its work in the Workbench inspector. Edit the chart and run it again to compare snapshots."
}

export function resolvePlaygroundExamples(catalog: SiteCatalog): readonly SectionExample[] {
  const sections = new Map(catalog.curriculum.map((section) => [section.id, section.title]))
  const groups = new Map<string, SectionExample[]>()
  for (const item of catalog.playgroundExamples) {
    const lesson = item.lessonId ? catalog.getLesson(item.lessonId) : undefined
    const section = lesson ? (sections.get(lesson.sectionId) ?? lesson.title) : "Core Examples"
    const group = groups.get(section) ?? []
    group.push({ ...item, summary: playgroundSummary(item), section })
    groups.set(section, group)
  }
  return [...groups.values()].flat()
}
