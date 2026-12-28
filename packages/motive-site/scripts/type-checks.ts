import { resolve } from "node:path"
import type { TypeCheck } from "../src/data/typeChecks.js"
import ts from "typescript-ts6"

const site = resolve(import.meta.dirname, "..")

/** Compile one file that exists only in memory, as strictly as a new project would. */
export function diagnose(name: string, text: string) {
  const file = resolve(site, "dist", name)
  const options = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: [],
  }
  const disk = ts.createCompilerHost(options)
  const host: ts.CompilerHost = {
    ...disk,
    fileExists: (path: string) => path === file || disk.fileExists(path),
    readFile: (path: string) => (path === file ? text : disk.readFile(path)),
    getSourceFile: (path: string, ...rest) =>
      path === file
        ? ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true)
        : disk.getSourceFile(path, ...rest),
  }
  const program = ts.createProgram([file], options, host)
  const found = ts.getPreEmitDiagnostics(program).map((item) => ({
    code: "TS" + item.code,
    start: item.start ?? 0,
    length: item.length ?? 0,
    message: ts.flattenDiagnosticMessageText(item.messageText, "\n"),
  }))
  const source = program.getSourceFile(file)
  if (!source) throw new Error("Missing source " + file)
  return { found, program, source }
}

/** The rest of the call. Each passage on the homepage fills one of the three holes in it. */
function callProgram({ read, enter, finish }: Record<string, string>) {
  if (!read || !enter || !finish) throw new Error("Incomplete call example")
  const [query, select] = read.split("\n\n")
  if (!select) throw new Error("Missing selection")
  const [work, make] = finish.split("\n\n")
  return `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const CallEvent = Schema.TaggedUnion({ Connect: { room: Schema.String }, Mute: {}, Unmute: {} })
const { Connect, Mute, Unmute } = CallEvent.cases
const Dropped = Schema.TaggedStruct("Dropped", {})
const Audio = Activity.make("Audio", { success: Schema.Void, error: Dropped })
const rules = Rules.of<typeof Call>()

class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected, Ended])
}
${enter}
class Connected extends State.Compound<Connected>()("Connected", {
  room: Schema.String,
  bitrate: Schema.Int,
}) {
  static states = States.make(() => [Live, Muted])
  ${work}
}
class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted)])
}
class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live)])
}
class Ended extends State.Atomic<Ended>()("Ended") {}

const CallChart = ${make}
${query}
export const shown = ${select}
${select.includes("at(Live)") ? "export const shownMuted = " + select.replace("at(Live)", "at(Muted)") : ""}
`
}

/** Compile the call with none of the mistakes, then with each one alone. */
export function checkTypeChecks(checks: Readonly<Record<string, TypeCheck>>) {
  const fixed = Object.fromEntries(Object.entries(checks).map(([id, check]) => [id, check.fixed]))
  const sound = diagnose("call.ts", callProgram(fixed))
  const mistakes = Object.entries(checks).map(([id, { broken, code, law }]) => {
    const marked = callProgram({ ...fixed, [id]: broken })
    const start = marked.indexOf("«")
    const length = marked.indexOf("»") - 1 - start
    const { found } = diagnose("call.ts", marked.replace(/[«»]/gu, ""))
    return { id, start, length, code, law, found }
  })
  const wrong = mistakes.filter(
    ({ start, length, code, law, found: [first, ...rest] }) =>
      rest.length > 0 ||
      first?.code !== code ||
      first.start !== start ||
      first.length !== length ||
      !first.message.endsWith(`type '${law}'.`),
  )
  if (sound.found.length || wrong.length)
    throw new Error("The homepage misquotes TypeScript: " + JSON.stringify([sound.found, wrong], null, 2))
  return { sound, mistakes }
}
