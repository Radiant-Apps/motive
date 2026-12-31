import { modelChecking } from "../src/lessons/modelChecking.js"

/** A program printed on the Model Checking page. */
export function printed(filename: string) {
  for (const { blocks } of modelChecking.lesson.proseSections)
    for (const block of blocks) if (block._tag === "Code" && block.filename === filename) return block.code
  throw new Error("Missing " + filename)
}

// The page's regression test names the reader's own charts. Give it the Escrow printed above it on the
// page, once as printed and once as its comment describes the bug, with no way out of Frozen.
export function quotedReplay(code: string) {
  const escrow = printed("escrow-check.ts").split("\nconst report = ")[0]!
  const start = escrow.indexOf("const rules = ")
  const end = escrow.indexOf("\nconst events = ")
  const chart = escrow.slice(start, end).replaceAll("export ", "")
  const exit = /class Frozen [^\n]*\{\n[\s\S]*?\n\}/u
  if (start < 0 || end < start || !exit.test(chart)) throw new Error("The printed Escrow has changed")
  const stuck = chart.replace(exit, 'class Frozen extends State.Atomic<Frozen>()("Frozen") {}')
  const imports = [
    ['import { Effect, Result } from "effect"', 'import { Result } from "effect"'],
    [
      'import { ModelCheck, Snapshot } from "@radiantops/motive"',
      'import { Snapshot } from "@radiantops/motive"',
    ],
  ] as const
  for (const [line, rest] of imports) {
    if (!code.includes(line)) throw new Error("Missing " + line)
    code = code.replace(line, rest)
  }
  return `${escrow}
const FixedEscrowChart = EscrowChart
const BuggyEscrowChart = (() => {
${stuck}
  return EscrowChart
})()
${code}`
}
