// The reference shows just the parent's rules. Compile those exact lines with
// a child that accepts Configure and a parent with both producer fields.
export function entrySnippet(filename: string | undefined, code: string) {
  if (filename !== "entry-send.ts") return code
  return `import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const Configure = Schema.TaggedStruct("Configure", { priority: Schema.Int })
class Worker extends State.Atomic<Worker>()("Worker", { jobId: Schema.String }) {
  static rules = Rules.of<typeof Worker>()(this, ({ on }) => [on(Configure)])
}
const WorkerChart = Statechart.make(Worker, {
  input: Schema.Struct({ jobId: Schema.String }),
  init: ({ input }) => [new Worker(input)],
  accepts: [Configure],
})
const rules = Rules.of<typeof Parent>()
class Parent extends State.Atomic<Parent>()("Parent", { jobId: Schema.String, priority: Schema.Int }) {
  ${code}
}
export const ParentChart = Statechart.make(Parent, {
  input: Schema.Struct({ jobId: Schema.String, priority: Schema.Int }),
  init: ({ input }) => [new Parent(input)],
})`
}
