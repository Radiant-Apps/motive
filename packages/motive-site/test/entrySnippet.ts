import { readFileSync } from "node:fs"

export function entrySource(name: "ticket" | "job" | "probe") {
  return readFileSync(new URL("../src/demos/entry/" + name + ".ts", import.meta.url), "utf8")
}

export function entrySnippet(filename: string | undefined, code: string) {
  // Compile the displayed classes in the same context as the two labs.
  if (filename === "entry-minimal.ts") {
    const ticket = entrySource("ticket")
    return (
      ticket.slice(0, ticket.indexOf("export class Working")) +
      code +
      ticket.slice(ticket.indexOf("\nexport class Unassigned"))
    )
  }
  if (filename === "entry-timing.ts") {
    const job = entrySource("job")
    return (
      job.slice(0, job.indexOf("export class Job")) +
      code +
      job.slice(job.indexOf("\nexport const JobChart"))
    )
  }
  // Supply a child that accepts Configure and a parent with both producer fields.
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
