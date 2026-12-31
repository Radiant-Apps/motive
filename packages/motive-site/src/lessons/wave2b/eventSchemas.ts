import type { Statechart } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as first from "./charts/eventSchemas01.js"
import * as second from "./charts/eventSchemas02.js"
import { sources } from "./sources.js"
import { start, type Run } from "./trials.js"

const Ping = Schema.TaggedStruct("Ping", {})
const refresh = { Refresh: { _tag: "Refresh" }, Reload: { _tag: "Reload" }, Ping: { _tag: "Ping" } }
const change = {
  trim: { _tag: "ChangeMessage", message: "  Platform 4  " },
  empty: { _tag: "ChangeMessage", message: "" },
  number: { _tag: "ChangeMessage", message: 42 },
  Ping: { _tag: "Ping" },
}
interface Attempt {
  run: Run
  input?: string
  decoded?: string
  error?: string
  response?: string
}
function board(
  chart: Statechart.AnyStatechart,
  source: string,
  inputs: Record<string, unknown>,
  ...focus: string[]
) {
  const labels: Record<string, string> = {
    trim: "Padded text",
    empty: 'Empty string ""',
    number: "Number 42",
  }
  const presets = Object.keys(inputs).map((id) => action(id, labels[id] ?? id, "preset"))
  const createRuntime = experiment(
    (): Attempt => ({ run: start(chart) }),
    ({ run, input, decoded, error, response }) =>
      evidence(run, presets, [
        readout("Decoded", decoded ?? "None"),
        readout("Schema error", error ?? "None", error ? "error" : "neutral"),
        readout("Declared accepts", run.snapshot.program.manifest.accepts.join(", ")),
        readout("Response", response ?? "No send"),
        ...(chart === second.BoardChart
          ? [readout("Board.message", Option.getOrThrow(run.snapshot.at(second.Board)).message)]
          : []),
        readout("Input", input ?? "Choose an input"),
      ]),
    ({ run }, id) => {
      const raw = inputs[id]
      const input = JSON.stringify(raw)
      const schema =
        id === "Ping" ? Ping : chart === first.BoardChart ? first.Refresh : second.ChangeMessage
      const result = Effect.runSync(Effect.result(Schema.decodeUnknownEffect(schema)(raw)))
      if (Result.isFailure(result)) return { run, input, error: result.failure.message }
      const decoded = JSON.stringify(result.success)
      const sent = run.send(result.success)
      if (Result.isFailure(sent)) return { run, input, decoded, response: sent.failure.message }
      return { run: sent.success, input, decoded, response: sent.success.trace.at(-1)!.step!.outcome }
    },
  )
  return { chart, source, focus, presets, createRuntime }
}

export const eventSchemas = defineLesson({
  id: "events-and-transitions/event-schemas",
  title: "Event Schemas",
  examplePrefix: "event-schemas",
  deck: "Separate schema decoding from chart event admission so malformed payloads fail before reaching a state rule.",
  summary:
    "Test three incoming payloads against BoardChart to compare schema errors, undeclared tags, and handled commands.",
  keywords: ["Refresh", "ChangeMessage", "decode", "boundary", "payload", "accepts"],
  symbols: ["Schema.TaggedStruct", "Schema.decodeUnknownEffect", "Schema.Trim", "Schema.isNonEmpty"],
  diagnostics: ["EventTagMustBelongToChartAlphabet"],
  beats: [
    {
      ...board(
        first.BoardChart,
        sources.eventSchemas01,
        refresh,
        'TaggedStruct("Refresh"',
        "on(Refresh)",
        "accepts: Refresh",
      ),
      title: "Compare three incoming tags",
      body: "Send `Refresh`, then try `Reload` against the same schema (only `Refresh` decodes). `Ping` has its own valid schema here, yet `BoardChart` rejects it because `Ping` is not listed in `accepts`.",
      note: "A schema error fails before delivery; an undeclared tag fails at chart admission. Only an accepted, valid event reaches an active rule.",
    },
    {
      ...board(second.BoardChart, sources.eventSchemas02, change, "Schema.Trim", "message: event.message"),
      title: "Receive transformed schema values",
      body: 'Send the padded text (`"  Platform 4  "`). The schema trims whitespace before checking non-emptiness, so `Board.message` receives `"Platform 4"`. Try the empty string and `42` to see decoding fail first.',
    },
  ],
  proseSections: [
    {
      id: "decoded-values",
      heading: "Tag rules and decoded payloads",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep `_tag` stable across clients and stored messages. Ordinary event tags are string literals without `/`. Unqualified tags and namespace heads cannot start with any of these 13 prefixes. They are `motive.`, `done.`, `error.`, `defect.`, `retrying.`, `memberadded.`, `memberremoved.`, `memberdone.`, `membererror.`, `memberdefect.`, `empty.`, `settled.`, and `emit.`. `Schema.TaggedStruct` supplies `_tag` automatically in `.make()`, while raw JSON must include it.",
        },
        {
          _tag: "Paragraph",
          text: "Decode untrusted input with `Schema.decodeUnknownEffect` (or `decodeUnknownOption`) before sending. Rules always read the decoded `Type`, after transforms like `Schema.Trim` or defaults have run.",
        },
        {
          _tag: "Paragraph",
          text: "Put the announcement on the event and the current text on the board. Keep the service that drives a physical sign in the runtime.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Post the padded announcement, then try a number.",
      expected: "The board still reads Platform 4. The number produces a schema error and no second send.",
      check: (s) =>
        valueOf(s, "Board.message") === "Platform 4" &&
        valueOf(s, "Input") === JSON.stringify(change.number) &&
        valueOf(s, "Schema error") !== "None" &&
        s.seq === 2,
    },
  ],
})
