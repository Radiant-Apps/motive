import { Statechart, StatechartEngine } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Exit, Layer, Logger, Result, Scope } from "effect"
import type { CallLine, LessonBeatRuntime, LessonBeatSnapshot, LessonLogEntry } from "../contracts.js"
import { CallChart } from "./charts/call08.js"
import { CallLive, program } from "./charts/callProgram.js"
import { action, readout } from "./runtime.js"

const live = CallLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
const commands = ["Connect", "Mute", "Unmute", "HangUp"] as const
const ids = ["standup-call", "support-call"] as const
type LineId = (typeof ids)[number]

function openDesk() {
  const scope = Scope.makeUnsafe()
  const close = () => Effect.runSync(Scope.close(scope, Exit.void))
  const logs: LessonLogEntry[] = []
  const logger = Logger.make<unknown, void>(({ date, fiber, logLevel, message }) => {
    logs.push({
      timestamp: date.toISOString(),
      level: logLevel.toUpperCase(),
      fiberId: fiber.id,
      message: Array.isArray(message) ? message : [message],
    })
    if (logs.length > 100) logs.shift()
  })
  const context = Effect.runSync(Layer.buildWithScope(Layer.merge(live, Logger.layer([logger])), scope))
  const makeCall = Effect.runSync(Effect.provide(CallChart.client, context))
  const model = ReadModel.projectStatechart(CallChart)
  function line(id: LineId) {
    const client = makeCall(Statechart.id(id))
    let state: CallLine = { id, seq: null, configuration: [], outcome: "Unborn", trace: [] }
    const refresh = Effect.fnUntraced(function* (command?: string) {
      const event = commands.find((tag) => tag === command)
      const ack =
        command === "start" ? yield* client.start() : event ? yield* client.send[event]() : undefined
      const read = yield* Effect.result(client.snapshot)
      if (Result.isFailure(read)) {
        yield* Effect.logWarning(id, command, read.failure._tag)
        return { ...state, outcome: read.failure._tag }
      }
      const { seq, configuration, _tag } = read.success
      if (command) yield* Effect.log(id, command, ack?.outcome ?? _tag, { seq, configuration })
      const { entries } = yield* client.timeline({ fromSeq: Math.max(1, seq - 19), limit: 20 })
      // The default memory engine retains committed configurations without
      // microsteps. Compare adjacent rows, never guess a winning rule.
      let previous: readonly string[] | undefined
      const trace = entries.map((row) => {
        const step = Result.getOrThrow(
          ReadModel.projectSelectedMacrostep(
            ReadModel.inspectStepRow({ chartName: CallChart.name, instanceId: id }, row),
            model,
          ),
        )
        const before = previous ?? (row.seq === 1 ? [] : step.configuration)
        previous = step.configuration
        return {
          seq: row.seq,
          trigger: step.event.event._tag,
          outcome: row.seq === 1 ? ("Step" as const) : ("Handled" as const),
          activePaths: step.configuration,
          enteredPaths: step.configuration.filter((path) => !before.includes(path)),
          exitedPaths: before.filter((path) => !step.configuration.includes(path)).reverse(),
          summary: id,
        }
      })
      return { id, seq, configuration, outcome: ack?.outcome ?? _tag, trace }
    })
    return {
      get state() {
        return state
      },
      apply(command?: string) {
        state = Effect.runSync(Effect.provide(refresh(command), context))
      },
    }
  }
  const lines = { "standup-call": line("standup-call"), "support-call": line("support-call") }
  return {
    close,
    lines,
    logs,
    run() {
      Effect.runSync(Effect.provide(program, context))
      for (const id of ids) lines[id].apply()
    },
  }
}

// One scope per mounted lesson. A program run starts from clean addresses,
// then leaves both handles attached to the very engine that executed it.
export function switchboard(): LessonBeatRuntime {
  let desk = openDesk()
  let focus: LineId = ids[0]
  function project(): LessonBeatSnapshot {
    const lines = ids.map((id) => desk.lines[id].state)
    const { seq, trace, configuration, outcome } = desk.lines[focus].state
    return {
      switchboard: { chart: CallChart.name, lines, focus },
      seq: seq ?? 0,
      trace,
      activePaths: configuration,
      logs: desk.logs.slice(),
      actions: [
        action("run", "Run program", "preset"),
        ...lines.flatMap(({ id, seq }) => [
          action(id, id, "preset"),
          action(id + ".start", "start()", "preset"),
          action(id + ".snapshot", "snapshot", "preset"),
          ...commands.map((tag) => action(id + "." + tag, tag, "send", seq !== null)),
        ]),
      ],
      readouts: [
        readout("Instance", focus),
        readout("seq", seq ?? "none"),
        readout("Outcome", outcome),
        readout("snapshot.configuration", seq === null ? "Unborn" : JSON.stringify(configuration)),
      ],
    }
  }
  let current = project()
  function reset() {
    desk.close()
    desk = openDesk()
    focus = ids[0]
    current = project()
    return current
  }
  return {
    snapshot: () => current,
    reset,
    dispose: () => desk.close(),
    dispatch(id) {
      if (id === "run") {
        reset()
        desk.run()
      } else {
        const target = ids.find((name) => name === id || id.startsWith(name + "."))
        if (!target || !current.actions.some((a) => a.id === id && a.enabled)) return current
        focus = target
        if (id !== target) desk.lines[target].apply(id.slice(target.length + 1))
      }
      current = project()
      return current
    },
  }
}
