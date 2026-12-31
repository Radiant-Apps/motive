import { readFileSync } from "node:fs"
import { join } from "node:path"

// Core Concepts quotes parts of the chart that its plate runs. Put each quoted
// declaration back in that file, so every rule and read is checked in place.
export function quotedTicket(excerpt: string) {
  const source = readFileSync(join(import.meta.dirname, "../src/demos/concepts/ticket.ts"), "utf8")
  const declarations = (code: string) =>
    code
      .split(/^(?=(?:export )?(?:const|class) )/mu)
      .map((text) => [/^(?:export )?(?:const|class) (\w+)/u.exec(text)?.[1] ?? "imports", text] as const)
  const file = new Map(declarations(source))
  for (const [name, text] of declarations(excerpt)) file.set(name, text.trimEnd() + "\n")
  return `import { View } from "@radiantops/motive"
const BannerSchema = Schema.Struct({ id: Schema.String, who: Schema.String })
${[...file.values()].join("")}`
}
