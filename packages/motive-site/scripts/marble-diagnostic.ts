import { diagnose } from "./type-checks.ts"

const imports = `import { State, States } from "@radiantops/motive"
import { Gate, GateA, GateB, Rocker } from "./marbleMachine.js"
`
const shown = `class Spare extends Gate.as<Spare>()("GateA") {}
class Machine extends State.Parallel<Machine>()("Machine") {
  static states = States.make(() =>
    [GateA, GateB, Spare, Rocker])
}`

/** Compile a machine with two tiles tagged GateA, and keep what TypeScript says. */
export function duplicateTagDiagnostic() {
  const { found } = diagnose("machine/duplicateTag.ts", imports + shown)
  const [item] = found
  const message = item?.message.split("\n")[0]
  if (
    found.length !== 1 ||
    item?.code !== "TS2322" ||
    !message?.includes('Problem<"SiblingTagsMustBeDistinct", "GateA">')
  )
    throw new Error("Unexpected duplicate tag diagnostics: " + JSON.stringify(found, null, 2))
  return {
    source: shown,
    code: item.code,
    start: item.start - imports.length,
    length: item.length,
    message,
  }
}
