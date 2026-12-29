import {
  type Address,
  type Frame,
  ModelCheck,
  Namespace,
  Selection,
  Simulator,
  type Statechart,
} from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { DateTime, Effect, Exit, Result, Schema } from "effect"
import { CallChart } from "../../lessons/charts/call08.js"
import * as broken from "../../lessons/charts/order01.js"
import * as refunded from "../../lessons/charts/order02.js"
import { WORKBENCH_SCENARIOS as scenarios } from "../../workbench/models.js"
import * as browser from "./browserTicket.js"
import * as server from "./serverTicket.js"
import { CheckoutChart } from "./checkout.js"

const minute = 60_000
const assign = { tag: "Assign", fields: { assignee: "Sam" }, label: 'Assign("Sam")' }
const pause = { tag: "Pause", fields: { reason: "waiting" }, label: 'Pause("waiting")' }
const resolve = { tag: "Resolve", fields: { summary: "fixed" }, label: 'Resolve("fixed")' }
const resume = { tag: "Resume" }
const advance = { tag: "Advance", label: "Advance 15m" }
const text = "Ship the revised brief."

interface Command {
  readonly tag: string
  readonly fields?: Readonly<Record<string, string | number>>
  readonly label?: string
}
interface Simulation {
  readonly chart: Statechart.AnyStatechart
  readonly input?: Readonly<Record<string, string>> | undefined
  readonly timers?: Readonly<Record<string, number>>
  readonly commands: readonly Command[]
}

const simulations: Readonly<Record<string, Simulation>> = {
  call: { chart: CallChart, commands: ["Connect", "Mute", "Unmute", "HangUp"].map((tag) => ({ tag })) },
  checkout: {
    chart: CheckoutChart,
    commands: [
      { tag: "Submit", fields: { amount: 250 }, label: "Submit($250)" },
      { tag: "Revise", fields: { amount: 600 }, label: "Revise($600)" },
      { tag: "Revise", fields: { amount: 400 }, label: "Revise($400)" },
      { tag: "Confirm" },
    ],
  },
  ticket: { ...scenarios.ticket, commands: [assign, pause, resume, resolve] },
  incident: {
    ...scenarios.incident,
    commands: [assign, pause, advance, resume, resolve, { tag: "Sample" }],
  },
  desk: {
    ...scenarios.desk,
    commands: [{ tag: "Legal/Approve" }, { tag: "Editorial/Approve" }, pause, resume],
  },
  send: {
    ...scenarios.send,
    commands: [
      { tag: "EditDraft", fields: { text } },
      { tag: "Submit", fields: { text, key: "draft-A" }, label: 'Submit("draft-A")' },
      { tag: "DropReply" },
      { tag: "Retry" },
      { tag: "Confirm", fields: { key: "draft-A" } },
    ],
  },
  "browser-workbench": {
    chart: browser.TicketChart,
    input: { ticketId: "42" },
    timers: browser.timers,
    commands: [assign, pause, advance, resume, resolve],
  },
  "ticket-alchemy": {
    chart: server.TicketChart,
    input: { ticketId: server.ticketId },
    commands: [
      assign,
      { ...assign, fields: { assignee: "Lee" }, label: 'Assign("Lee")' },
      pause,
      resume,
      resolve,
    ],
  },
}

function explore(refund: boolean): {
  status: string
  states: number
  transitions: number
  verdict: string
  trace: string | undefined
  snapshot: Frame | undefined
} {
  const report = refund
    ? Effect.runSync(ModelCheck.explore(refunded.OrderChart, refunded.model))
    : Effect.runSync(ModelCheck.explore(broken.OrderChart, broken.model))
  const witness = report.violations.find((v) => v.kind === "Deadlock")
  const leaves = witness?.snapshot.active
    .map((index) => witness.snapshot.program.nodes[index]!)
    .filter((node) => node.children.length === 0)
    .map((node) => node.path.slice(node.path.indexOf(".") + 1))
  const trace = witness?.trace.map((step) => {
    if (step.op !== "activity") return ModelCheck.formatStep(step)
    if (Exit.isSuccess(step.exit)) return step.site + ".Done"
    const reason = step.exit.cause.reasons[0]
    return reason?._tag === "Fail"
      ? step.site + ".Error(" + JSON.stringify(reason.error) + ")"
      : ModelCheck.formatStep(step)
  })
  return {
    status: report.status,
    states: report.states,
    transitions: report.transitions,
    verdict: witness
      ? "Deadlock found: " + leaves!.join(" + ")
      : report.status === "Passed"
        ? "Passed: 0 deadlocks"
        : report.status,
    trace: trace?.join(" → "),
    snapshot: witness?.snapshot,
  }
}

interface Preview {
  readonly id: string
  readonly run: Simulator.Simulator
  readonly refund: boolean
  readonly report?: ReturnType<typeof explore>
}

function hasInput(
  chart: Statechart.AnyStatechart,
): chart is Statechart.AnyStatechart & { readonly input: Schema.Constraint } {
  return chart.input !== undefined
}

export function start(id: string, refund = false): Preview {
  if (id === "stuck-order")
    return {
      id,
      refund,
      run: Effect.runSync(Simulator.make(refund ? refunded.OrderChart : broken.OrderChart)),
    }
  const { chart, input, timers = {} } = simulations[id]!
  const run = hasInput(chart)
    ? Effect.runSync(Simulator.make(chart, { input, timers }))
    : Effect.runSync(Simulator.make(chart, { timers }))
  return { id, run, refund }
}

export function actions({ id, run: { snapshot } }: Preview) {
  return (simulations[id]?.commands ?? []).map((command) => ({
    command,
    label: command.label ?? command.tag,
    enabled:
      snapshot._tag === "Running" &&
      (command.tag === "Advance"
        ? snapshot.timers.length > 0
        : snapshot.active.some((i) => snapshot.program.nodes[i]!.dispatch["e:" + command.tag]?.length)),
  }))
}

export function step(preview: Preview, action: string): Preview {
  const { id, run, refund } = preview
  if (action === "Reset") return start(id)
  if (id === "stuck-order") {
    if (action === "Refund") return start(id, !refund)
    if (action === "Run") return { ...preview, report: explore(refund) }
    return preview
  }
  const selected = actions(preview).find((a) => a.label === action && a.enabled)
  if (!selected) return preview
  const { tag, fields } = selected.command
  if (tag === "Advance") return { ...preview, run: Result.getOrThrow(run.advance(15 * minute)) }
  // Use the chart's schema even for a preset. Desk's two Approve commands
  // carry the same payload but target distinct component placements.
  const event = run.snapshot.program.chart.accepts.find((e) => eventName(e) === tag)!
  const address: Address = "prefix" in event ? event : { schema: event, prefix: "", language: "explicit" }
  const codec = Schema.make<Schema.Codec<{ readonly _tag: string }>>(address.schema.ast)
  const value = Schema.decodeUnknownSync(codec, { onExcessProperty: "error" })({
    ...fields,
    _tag: tag.split("/").at(-1),
  })
  return { ...preview, run: Result.getOrThrow(run.send(Namespace.prepare(address, value))) }
}

function history(frame: Frame) {
  return (
    Object.values(frame.history)
      .flatMap((data) => Object.keys(data).map((key) => frame.program.nodes[Number(key)]!.tag))
      .join(" · ") || "Empty"
  )
}

export function readings({ id, run: { snapshot, now } }: Preview) {
  const values: Record<string, string> = {}
  if (id === "ticket" || id === "ticket-alchemy") {
    const banner =
      id === "ticket" ? scenarios.ticket.readBanner(snapshot) : Selection.option(server.banner, snapshot)
    values.banner =
      banner._tag === "Some"
        ? `Option.some({ id: "${banner.value.id}", who: "${banner.value.who}" })`
        : "Option.none()"
    if (id === "ticket-alchemy") {
      const status = Selection.option(server.status, snapshot)
      values.status = status._tag === "Some" ? status.value : "Option.none()"
    }
  }
  if (id === "ticket" || id === "browser-workbench") values.LastWorking = history(snapshot)
  if (id === "desk") values.LastReview = history(snapshot)
  const current = snapshot.states.at(-1)
  const data = snapshot._tag === "Done" ? snapshot.value : current
  if (data && typeof data === "object") {
    for (const [name, value] of Object.entries(data)) {
      if (["amount", "key", "attempt", "reason", "samples"].includes(name))
        values[name] = name === "amount" ? "$" + value : JSON.stringify(value)
    }
  }
  if (id === "incident") {
    const monitoring = snapshot.states.find((state) => "samples" in state)
    if (monitoring) values.samples = String(monitoring.samples)
  }
  const timer = snapshot.timers[0]
  if (timer?.deadline !== undefined) {
    const time = DateTime.toEpochMillis(now)
    values[snapshot.program.mounts[timer.mount]!.tag] =
      `Armed · ${(timer.deadline - time) / minute}m left · due at +${timer.deadline / minute}m`
  } else if (id === "send") values.RetryDeadline = "Not armed"
  return values
}
