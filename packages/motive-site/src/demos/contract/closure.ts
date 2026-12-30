import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { event } from "@radiantops/motive/experimental"
import { Effect, Result, Schema } from "effect"
import { probeClosure } from "../../lessons/wave2d/recursion.js"
import { AuditInput, AuditReport, StartAudit } from "./dependencyAudit.js"

function makeAuditContract() {
  return Statechart.contract({
    name: "DependencyAudit",
    input: AuditInput,
    output: AuditReport,
    error: Schema.Never,
    accepts: [StartAudit],
    recursive: { maximumDepth: 3 },
  })
}

const rules = Rules.of<typeof DependencyAudit>()
class DependencyAudit extends State.Compound<DependencyAudit>()("DependencyAudit", AuditInput) {
  static states = States.make(() => [Queued, Complete])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on }) => [
    on(
      StartAudit,
      Complete,
      Query.gen(function* () {
        return { leafPackage: (yield* DependencyAudit).packageName, lineage: yield* Query.ancestry }
      }),
    ),
  ])
}
class Complete extends State.Done<Complete>()("Complete", AuditReport) {}

function wrongName() {
  const rules = Rules.of<typeof PackageScan>()
  class PackageScan extends State.Compound<PackageScan>()("PackageScan", AuditInput) {
    static states = States.make(() => [Queued, Complete])
  }
  class Queued extends State.Atomic<Queued>()("Queued") {
    static rules = rules(this, ({ on }) => [on(StartAudit)])
  }
  return PackageScan
}
function wrongOutput() {
  const rules = Rules.of<typeof DependencyAudit>()
  class DependencyAudit extends State.Compound<DependencyAudit>()("DependencyAudit", AuditInput) {
    static states = States.make(() => [Queued, Complete])
  }
  class Queued extends State.Atomic<Queued>()("Queued") {
    static rules = rules(this, ({ on }) => [on(StartAudit)])
  }
  class Complete extends State.Done<Complete>()("Complete", Schema.String) {}
  return DependencyAudit
}
function extraEvent() {
  const CancelAudit = event(Schema.TaggedStruct("CancelAudit", {}))
  const rules = Rules.of<typeof DependencyAudit>()
  class DependencyAudit extends State.Compound<DependencyAudit>()("DependencyAudit", AuditInput) {
    static states = States.make(() => [Queued, Complete])
  }
  class Queued extends State.Atomic<Queued>()("Queued") {
    static rules = rules(this, ({ on }) => [on(StartAudit), on(CancelAudit)])
  }
  return DependencyAudit
}

const failures = { name: wrongName(), output: wrongOutput(), event: extraEvent() }
const input = { packageName: "api-gateway" }
function close(handle: ReturnType<typeof makeAuditContract>) {
  return handle.make(DependencyAudit, { init: ({ input }) => [new DependencyAudit(input)] })
}

export class ClosureRunner {
  readonly handle = makeAuditContract()
  readonly sites = [
    this.handle,
    this.handle.as("DirectDep"),
    this.handle.batch("PeerBatch"),
    this.handle.each("SubAudits"),
  ]
  chart?: ReturnType<typeof close>
  report?: typeof AuditReport.Type
  attempts: { number: number; target: string; result: string; sealed: boolean }[] = []
  private count = 0
  tryClose(id: "name" | "output" | "event" | "valid") {
    const root = id === "valid" ? DependencyAudit : failures[id]
    let result: string
    if (id === "valid" && !this.chart) {
      this.chart = close(this.handle)
      result = "Closed"
    } else {
      result = probeClosure(this.handle, root, {
        init: ({ input }: { input: typeof AuditInput.Type }) => [new root(input)],
      })
    }
    const target = id === "output" ? "Schema.String" : id === "event" ? "CancelAudit" : new root(input)._tag
    this.attempts = [
      ...this.attempts.slice(-4),
      { number: ++this.count, target, result, sealed: !!this.chart },
    ]
  }
  send() {
    if (!this.chart) return
    const run = Effect.runSync(Simulator.make(this.chart, { input, name: "audit-1" }))
    const done = Result.getOrThrow(run.send(StartAudit.make({})))
    this.report = Schema.decodeUnknownSync(AuditReport)(done.snapshot.value)
  }
}
