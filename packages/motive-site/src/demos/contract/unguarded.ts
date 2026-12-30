import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { AuditInput, AuditReport, directDependency, StartAudit } from "./dependencyAudit.js"

export const Self = Statechart.contract({
  name: "DependencyAudit",
  input: AuditInput,
  output: AuditReport,
  error: Schema.Never,
  accepts: [StartAudit],
  recursive: { maximumDepth: 3 },
})
const SubAudits = Self.each("SubAudits")
export const nextDependencies = Query.gen(function* () {
  const next = directDependency[(yield* DependencyAudit).packageName]
  return next ? { [next]: { packageName: next } } : {}
})

const rules = Rules.of<typeof DependencyAudit>()
export class DependencyAudit extends State.Compound<DependencyAudit>()("DependencyAudit", AuditInput) {
  static states = States.make(() => [Queued, Auditing, Complete])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on, always }) => [
    on(StartAudit, Auditing),
    always(Auditing).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Auditing extends State.Atomic<Auditing>()("Auditing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(SubAudits, nextDependencies),
    on(SubAudits.MemberDone, Complete, ({ event }) => event.value),
    // Keep the refused member mounted for inspection.
    on(SubAudits.MemberDefect),
  ])
}
class Complete extends State.Done<Complete>()("Complete", AuditReport) {}
export const DependencyAuditChart = Self.make(DependencyAudit, {
  init: ({ input }) => [new DependencyAudit(input)],
})
