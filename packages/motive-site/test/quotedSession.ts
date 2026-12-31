import { readFileSync } from "node:fs"
import { join } from "node:path"
import { declarations } from "./quotedOrder.js"

// Compound States prints its whole chart once, then parts that change it. Put each part back in the
// chart that the plate runs, so the parts are checked and run in the place the page describes.
const source = readFileSync(join(import.meta.dirname, "../src/demos/compound-states/session.ts"), "utf8")
const chart = new Map(declarations(source))
const rules = (name: string) => chart.get(name)!.slice(chart.get(name)!.indexOf("  static rules"))

function changed(excerpt: string, accepts = "") {
  const { SessionChart, ...rest } = Object.fromEntries(chart)
  for (const [name, text] of declarations(excerpt)) rest[name] = text.trimEnd() + "\n"
  return Object.values(rest).join("") + SessionChart!.replace("Reconnect],", `Reconnect${accepts}],`)
}

export const quotedSession = new Map([
  // The excerpt shows only how Online starts. Its rules stay as they were.
  [
    "deep-initial.ts",
    (code: string) =>
      changed(code.replace(/\}\n\nclass Channel/u, () => `${rules("Online").trimEnd()}\n\nclass Channel`)),
  ],
  [
    "entry-pairs.ts",
    (code: string) => {
      const [event = "", rule = ""] = code.split(/^(?=on\()/mu)
      const offline = chart.get("Offline")!.replace("=> [\n", () => `=> [\n${rule},\n`)
      return changed(event + offline, ", ReconnectStream")
    },
  ],
  ["bubbling-and-domain.ts", (code: string) => changed(code, ", Renew, ForceDrain")],
])
