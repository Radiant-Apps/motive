import { Simulator, Statechart, StatechartEngine, Violation, type Snapshot } from "@radiantops/motive"
import { Effect, Layer, Option, Result, Schema } from "effect"
import * as atomic from "../../lessons/wave2a/charts/reportAtomic.js"
import * as terminal from "../../lessons/wave2a/charts/reportTerminal.js"
import * as archive from "../../lessons/wave2a/charts/reportNested.js"
import * as keep from "../../lessons/wave2a/charts/reportAlternate.js"
import * as cascade from "../../lessons/wave2a/charts/reportCascade.js"
import * as omitted from "../../lessons/wave2a/charts/reportOmitted.js"

const programs = {
  atomic: { ...atomic, register: atomic.ReportChart.register() },
  terminal: { ...terminal, register: terminal.ReportChart.register() },
  archive: { ...archive, register: archive.ReportChart.register() },
  keep: { ...keep, register: keep.ReportChart.register() },
  cascade: { ...cascade, register: cascade.ReportChart.register() },
}
export type Mode = keyof typeof programs

const diagnostic = Schema.TaggedStruct("StateCompletionNeedsHandler", {
  path: Schema.String,
  detail: Schema.String,
})

export function missingHandler() {
  try {
    omitted.assemble()
  } catch (error) {
    // Statechart.make runs issues() before returning a chart. Its Violation
    // carries those findings, so no invalid chart ever reaches a simulator.
    if (error instanceof Violation && Array.isArray(error.context))
      return Schema.decodeUnknownSync(diagnostic)(error.context[0])
    throw error
  }
  throw new Error("Publishing assembled without a completion handler")
}

function output(mode: Mode, snapshot: Snapshot.Frame) {
  switch (mode) {
    case "atomic":
      return undefined
    case "terminal":
      return Option.getOrUndefined(snapshot.at(terminal.Completed))?.value
    case "keep":
      return Option.getOrUndefined(snapshot.at(keep.Completed))?.value
    case "archive":
      return Option.getOrUndefined(snapshot.at(archive.Archived))?.summary
    case "cascade":
      return Option.getOrUndefined(snapshot.at(cascade.Archived))?.value
  }
}

function microscope(step: NonNullable<Simulator.TraceEntry["step"]>) {
  const { program, configuration } = step.snapshot
  const path = (id: number) => program.nodes[id]!.path || program.chart.name
  return step.trace?.map(({ trigger, entries, exits }) => {
    const [kind, node, channel] = trigger.split(":")
    return {
      trigger:
        kind === "e" ? trigger.slice(2) : kind === "s" ? path(Number(node)) + "." + channel : trigger,
      exits: exits.map(path),
      entries: entries.map(path).map((name) => ({ name, retained: configuration.includes(name) })),
    }
  })
}

function start(mode: Mode) {
  return Effect.gen(function* () {
    const { ReportChart: chart, Finish, register } = programs[mode]
    // The examples all have the same name and ID. Give each its own engine.
    const context = yield* Layer.build(StatechartEngine.layerMemory)
    const client = yield* Effect.gen(function* () {
      yield* register
      return (yield* chart.client)(Statechart.id("report-q4"))
    }).pipe(Effect.provideContext(context))
    yield* client.start()
    let sim = yield* Simulator.make(chart)
    const initial = sim.snapshot.seq
    let entry: Simulator.TraceEntry | undefined
    let steps: ReturnType<typeof microscope>
    const send = Effect.fnUntraced(function* () {
      const next = Result.getOrThrow(sim.send(Finish.make({})))
      entry = next.trace.at(-1)
      // Hold the committed branch so repeated probes don't accumulate
      // uncommitted trace rows or displace the microsteps being inspected.
      if (entry?.step?.committed) {
        sim = next
        steps = microscope(entry.step)
      }
      const reply = yield* Effect.result(client.send.Finish())
      if (Result.isSuccess(reply)) return { outcome: reply.success.outcome }
      const failure = reply.failure
      if (failure._tag !== "InstanceEnded") return yield* failure
      return { outcome: failure._tag, failure }
    })
    let sends = 0
    let last: Effect.Success<ReturnType<typeof send>> | undefined
    return Effect.fnUntraced(function* (finish: boolean) {
      if (finish) {
        last = yield* send()
        sends++
      }
      const { snapshot } = sim
      return {
        mode,
        sends,
        initial,
        seq: snapshot.seq,
        status: snapshot._tag,
        configuration: snapshot.configuration,
        value: snapshot._tag === "Done" ? snapshot.value : undefined,
        leaf: output(mode, snapshot),
        steps,
        entry,
        last,
      }
    })
  })
}

// Advance the alternatives in lockstep. Switching the view never adds a send
// or loses the evidence of the first commit when a later send is refused.
export function openReports(modes: readonly Mode[]) {
  return Effect.gen(function* () {
    const runs = yield* Effect.forEach(modes, start)
    return (finish: boolean) => Effect.forEach(runs, (run) => run(finish))
  })
}
export type Report = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof openReports>>>>[number]
