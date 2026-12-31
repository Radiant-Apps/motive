import { parallelStates } from "../src/lessons/wave2a/parallel-states.js"
import { declarations } from "./quotedOrder.js"

// Parallel States prints one release gate, then quotes parts of it, some with changes. Put each quoted
// declaration back in the printed program, with the states and commands that the page only names, so it
// is checked in its place.
const printed = new Map(
  parallelStates.lesson.proseSections.flatMap(({ blocks }) =>
    blocks.flatMap((block) =>
      block._tag === "Code" && block.filename ? [[block.filename, block.code] as const] : [],
    ),
  ),
)
export function printedGate(filename: string) {
  const code = printed.get(filename)
  if (!code) throw new Error("Missing " + filename)
  return code
}
/** What the conflict excerpt names and leaves out. */
const conflict = `export class Release extends State.Compound<Release>()("Release", {
  version: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Gate, Held])
}
class Security extends State.Compound<Security>()("Security") {
  static states = States.make(() => [ScanPending, ScanFrozen, ScanPaused])
}
class ScanFrozen extends State.Atomic<ScanFrozen>()("ScanFrozen") {}
class ScanPaused extends State.Atomic<ScanPaused>()("ScanPaused") {}
class Compliance extends State.Compound<Compliance>()("Compliance") {
  static states = States.make(() => [AuditPending, AuditFrozen])
}
class AuditFrozen extends State.Atomic<AuditFrozen>()("AuditFrozen") {}
class Held extends State.Atomic<Held>()("Held") {}
export const ReleaseChart = Statechart.make(Release, {
  input: Schema.Struct({ version: Schema.NonEmptyString }),
  accepts: [Freeze, Pause],
  init: ({ input }) => [new Release({ version: input.version })],
})
`

/** The whole program that an excerpt belongs to. One that makes its own chart already is a program. */
export function quotedGate(excerpt: string) {
  const parts = excerpt.includes("Statechart.make(")
    ? [excerpt]
    : [
        printedGate("release-gate.ts"),
        ...(excerpt === printedGate("dispatch-conflict.ts") ? [conflict] : []),
        excerpt,
      ]
  const imports = new Map<string, Set<string>>()
  const file = new Map<string, string>()
  for (const code of parts) {
    const body = code.replace(/^import \{ (.*) \} from "(.*)"\n/gmu, (_, names: string, module: string) => {
      const known = imports.get(module) ?? new Set<string>()
      for (const name of names.split(", ")) known.add(name)
      imports.set(module, known)
      return ""
    })
    const added: [string, string][] = []
    for (const [name, text] of declarations(body)) {
      if (name === "imports") continue
      if (file.has(name)) file.set(name, text.trimEnd() + "\n")
      else added.push([name, text.trimEnd() + "\n"])
    }
    // A class may need a new constant as it is declared. Anything else reads the finished chart.
    const entries = [...file]
    const at = body.includes("class ")
      ? entries.findIndex(([name]) => name === "rules") + 1
      : entries.length
    entries.splice(at, 0, ...added)
    file.clear()
    for (const [name, text] of entries) file.set(name, text)
  }
  return (
    [...imports]
      .map(([module, names]) => `import { ${[...names].join(", ")} } from "${module}"\n`)
      .join("") + [...file.values()].join("")
  )
}
