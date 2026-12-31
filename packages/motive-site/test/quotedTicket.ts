import { readFileSync } from "node:fs"
import { join } from "node:path"

const demos = join(import.meta.dirname, "../src/demos")

// These pages quote parts of the chart that their plates run. Put each quoted
// declaration back in that file, so every rule and read is checked in place.
export function quoted(demo: string, excerpt: string) {
  const source = readFileSync(join(demos, demo), "utf8")
  const declarations = (code: string) =>
    code
      .split(/^(?=(?:export )?(?:const|class) )/mu)
      .map((text) => [/^(?:export )?(?:const|class) (\w+)/u.exec(text)?.[1] ?? "imports", text] as const)
  const file = new Map(declarations(source))
  for (const [name, text] of declarations(excerpt)) file.set(name, text.trimEnd() + "\n")
  return [...file.values()].join("")
}

// Core Concepts and the comparison quote the same Ticket chart.
export const quotesTicket = (lesson: string, filename = "") =>
  lesson === "understand/concepts" ||
  (lesson === "understand/honest-comparison" && filename !== "ticket-reducer.ts")

export function quotedTicket(excerpt: string) {
  // A module that only reads the chart is checked beside it, as it is printed.
  if (excerpt.startsWith("import "))
    return `import { Assigned, Ticket, TicketChart } from ${JSON.stringify(join(demos, "concepts/ticket.js"))}\n${excerpt}`
  return `import { View } from "@radiantops/motive"
const BannerSchema = Schema.Struct({ id: Schema.String, who: Schema.String })
${quoted("concepts/ticket.ts", excerpt)}`
}

export const quotedCall = (
  excerpt: string,
) => `import { Snapshot, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
${quoted("getting-started/call.ts", excerpt)}`
