const imports: Readonly<Record<string, string>> = {
  "birth.ts": `import { Statechart } from "@radiantops/motive"
import { Effect } from "effect"
import { RolloutChart } from "./rollout.js"
`,
}

// birth.ts omits imports already shown in instances.ts; prepending them lets
// all three quoted snippets compile side by side against the quoted rollout.ts.
export function quotedRollout(lesson: { readonly id: string }, filename: string, code: string) {
  return lesson.id === "understand/introduction" ? (imports[filename] ?? "") + code : code
}
