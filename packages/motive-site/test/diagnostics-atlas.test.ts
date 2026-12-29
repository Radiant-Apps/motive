// @vitest-environment happy-dom
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Fault, StatechartEngine } from "@radiantops/motive"
import { analyzeChartSource } from "@radiantops/motive-lint"
import { StatechartMigration } from "@radiantops/motive-storage"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { diagnostics, filterDiagnostics } from "../src/demos/diagnosticsAtlas/catalog.js"
import { laws } from "../src/lessons/wave2f/laws.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { searchSite } from "../src/search/index.js"
import { getStaticRoutes } from "../src/server/render.js"

const path = "/docs/understand/laws"
const catalog = createSiteCatalog()

it("indexes every diagnostic and points each repair to a published lesson", () => {
  const routes = getStaticRoutes(catalog)
  const ids = new Set(diagnostics.map((item) => item.id))
  const { summary, full } = generateLlmsTxt(catalog)
  expect(ids.size).toBe(34)
  expect(laws.lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(laws.examples).toEqual([])
  for (const item of diagnostics) {
    expect(routes).toContain(item.docHref)
    const lesson = catalog.lessons.find((l) => "/docs/" + l.id === item.docHref)!
    const section = catalog.curriculum.find((section) => section.id === lesson.sectionId)!
    expect([lesson.title, section.title + ": " + lesson.title]).toContain(item.docTitle.replaceAll("`", ""))
    expect(laws.lesson.diagnostics).toContain(item.id)
    expect(searchSite(catalog, item.id).some(({ href }) => href.split("#")[0] === path)).toBe(true)
    expect(summary).toContain(item.id)
    expect(full).toContain(item.id)
    expect(JSON.stringify(item)).not.toMatch(/Transitions\.make|StatechartProxy|\u2014/u)
    expect(item.guarantee).toBeTruthy()
    expect(item.broken).not.toBe(item.fixed)
    for (const related of item.related ?? []) expect(ids.has(related)).toBe(true)
  }
  for (const term of ["TS2345", "PrimaryKey", "park", "slot", "history", "256", "query option"]) {
    const found = filterDiagnostics(diagnostics, term, "all")
    expect(found.length).toBeGreaterThan(0)
    expect(found.length).toBeLessThan(ids.size)
  }
}, 30000)

it("adopts the server-rendered atlas and keeps search, keyboard, filters and related links in sync", async () => {
  const props = { catalog, initialRoute: Option.getOrThrow(SiteRoute.parse(path)) }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  const host = document.createElement("div")
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  const article = host.querySelector('[data-page-layout="reference"] .ms-lesson-article')!
  expect(article.textContent).not.toMatch(/Transitions\.make|StatechartProxy|\u2014|OrderChart/u)
  const atlas = article.querySelector('[data-explorable="diagnostics-atlas"]')!
  const input = atlas.querySelector<HTMLInputElement>('input[type="search"]')!
  const selected = () => atlas.querySelector<HTMLElement>("[data-diagnostic]")?.dataset.diagnostic
  const stage = (name: string) => atlas.querySelector<HTMLButtonElement>(`[data-stage="${name}"]`)!
  const button = (label: string) =>
    [...atlas.querySelectorAll("button")].find((b) => b.textContent === label)!
  const search = (value: string) => {
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const count = () => atlas.querySelectorAll('[role="option"]').length
  const counts = () => [...atlas.querySelectorAll("[data-stage] span")].map((el) => el.textContent)
  expect(counts()).toEqual(["(34)", "(12)", "(8)", "(11)", "(3)"])
  expect(count()).toBe(34)
  expect(selected()).toBe("StrictReadMustBeProvablyActive")
  expect(atlas.querySelectorAll(".ms-code-frame")).toHaveLength(2)
  expect(article.querySelector(".ms-eyebrow, #atlas > h2")).toBeNull()
  expect(article.querySelector("#stages p strong")?.textContent).toBe("Fault vs. Refused:")
  const highlights = (variant: string) =>
    [...atlas.querySelectorAll(`[data-example="${variant}"] [data-highlight]`)].map((line) =>
      Number(line.getAttribute("data-line")),
    )
  expect(highlights("broken")).toEqual([2, 4])
  expect(highlights("fixed")).toEqual([2, 4, 5, 6, 7, 8])
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  expect(host.contains(input)).toBe(true)
  for (const [name, size] of [
    ["typescript", 12],
    ["runtime", 11],
    ["lint", 3],
    ["assembly", 8],
  ] as const) {
    stage(name).click()
    await expect.poll(count).toBe(size)
    expect(stage(name).getAttribute("aria-pressed")).toBe("true")
  }
  const list = atlas.querySelector('[role="listbox"]')!
  list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  await expect.poll(selected).toBe("ListenerCannotBeActive")
  list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }))
  await expect.poll(selected).toBe("ListenerAlwaysPreempted")
  stage("all").click()
  await expect.poll(count).toBe(34)
  search("UpdateTargetMustRemainActive")
  await expect.poll(selected).toBe("UpdateTargetMustRemainActive")
  expect(highlights("broken")).toEqual([4])
  expect(highlights("fixed")).toEqual([4])
  search("receiptExpired")
  await expect.poll(selected).toBe("ReceiptExpired")
  expect(counts()).toEqual(["(1)", "(0)", "(0)", "(1)", "(0)"])
  expect(stage("typescript").disabled).toBe(true)
  button("Conflict").click()
  await expect.poll(selected).toBe("Conflict")
  expect(input.value).toBe("")
  expect(count()).toBe(34)
  search("TS2345")
  await expect.poll(selected).toBe("StateMountsAtMostOnce")
  expect(counts()).toEqual(["(6)", "(5)", "(1)", "(0)", "(0)"])
  expect([...atlas.querySelectorAll('[role="option"] .da-stage')].map((el) => el.textContent)).toEqual([
    "TypeScript",
    "TypeScript",
    "TypeScript",
    "TypeScript",
    "TypeScript",
    "Assembly",
  ])
  stage("assembly").click()
  await expect.poll(selected).toBe("ContractOutputMustMatchClosure")
  expect(counts()).toEqual(["(6)", "(5)", "(1)", "(0)", "(0)"])
  expect(atlas.querySelector(".da-detail a code")?.textContent).toBe("Statechart.contract")
  button("Reset").click()
  await expect.poll(count).toBe(34)
  search("unknown diagnostic")
  await expect.poll(count).toBe(0)
  expect(counts()).toEqual(["(0)", "(0)", "(0)", "(0)", "(0)"])
  button("Clear search and filters").click()
  await expect.poll(count).toBe(34)
  expect(input.value).toBe("")
  expect(atlas.querySelector('[role="status"]')?.textContent).toBe("Showing 34 of 34 diagnostics")
})

// Only the surrounding declarations live here. Both sides of each example
// come from the same catalog strings used by the copy buttons.
const imports = `import { Activity, Component, Guard, HistoryDefault, Query, Resource, Rules, State, Statechart, States, Timer, StatechartEngine, type MigrationDeclaration } from "@radiantops/motive"
import { Effect, Option, PrimaryKey, Schedule, Schema } from "effect"`
const assign = `const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })`
const pool = `const Pool = Resource.make("Pool", {key: Schema.String, resource: Schema.String})
const Fast = Pool.as("Fast")`
const ticket = `const rules = Rules.of<typeof Ticket>()`
const atomic = (name: string, fields = "") =>
  `class ${name} extends State.Atomic<${name}>()("${name}"${fields ? ", {" + fields + "}" : ""}) {}`
const compound = (
  name: string,
  children: string,
) => `class ${name} extends State.Compound<${name}>()("${name}") {
  static states = States.make(() => [${children}])
}`
const assigned = atomic("Assigned", "assignee: Schema.String")
function program(item: (typeof diagnostics)[number], variant: "broken" | "fixed") {
  const { id } = item
  const code = item[variant]
  switch (id) {
    case "StrictReadMustBeProvablyActive":
      return `
${compound("Ticket", "Working, Paused")}
${compound("Working", "Open, Assigned")}
${atomic("Open")}
${assigned}
${atomic("Paused", "reason: Schema.String")}
const TicketChart = Statechart.make(Ticket)
${code}`
    case "MissingSelf":
      return code
    case "StateMountsAtMostOnce":
      return `
${compound("Desk", "Reviewing")}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial])
}
${compound("Legal", "LegalWaiting")}
${code.replace("class EditorialWaiting", compound("Editorial", "EditorialWaiting") + "\nclass EditorialWaiting")}
Statechart.make(Desk)`
    case "EnteredStatesNeedProducers":
      return `
${assign}
${ticket}
${compound("Ticket", "Working")}
${compound("Working", "Unassigned, Assigned")}
${code}
${assigned}`
    case "WorkOutcomeNeedsHandler":
      return `
const Charge = Activity.make("Charge", {input: Schema.Struct({amount:Schema.Number}), success:Schema.Void, error:Schema.Struct({reason:Schema.String})})
const rules = Rules.of<typeof Payment>()
${compound("Payment", "Idle, Charging, Paid, Declined")}
${atomic("Idle")}
${code}
${atomic("Paid")}
${atomic("Declined", "reason:Schema.String")}
Statechart.make(Payment)`
    case "StateCompletionNeedsHandler":
      return `
${ticket}
${compound("Ticket", "Working, Archived")}
${code}
${atomic("InProgress")}
class Finished extends State.Done<Finished>()("Finished") {}
${atomic("Archived")}
Statechart.make(Ticket)`
    case "AcceptedEventMustBelongToChart":
    case "InitiallyEnteredStatesNeedSeeds":
      return `
${assign}
const Cancel = Schema.TaggedStruct("Cancel", {})
${ticket}
class Ticket extends State.Atomic<Ticket>()("Ticket"${id === "InitiallyEnteredStatesNeedSeeds" ? ", { ticketId: Schema.NonEmptyString }" : ""}) {
  static rules = rules(this, ({on}) => [on(Assign)])
}
${code}`
    case "MatchMustBeExhaustive":
      return `
const Charge = Activity.make("Charge", { success:Schema.Void, error:Schema.Union([
  Schema.TaggedStruct("CardDeclined",{}), Schema.TaggedStruct("BankDeclined",{}),
]) })
const rules = Rules.of<typeof Payment>()
${compound("Payment", "Charging, RetryCard, ManualReview")}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({invoke,on}) => [invoke(Charge),on(Charge.Done),${code}])
}
${atomic("RetryCard")}
${atomic("ManualReview")}`
    case "TransitionPropsTargetMustBeEntered":
      return `
${assign}
const rules = Rules.of<typeof Assigned>()
${code}`
    case "ActiveGuardIsVacuous":
      return `
const Escalate = Schema.TaggedStruct("Escalate", {})
${ticket}
${compound("Ticket", "Working")}
${compound("Working", "Assigned, Urgent")}
${code}
${atomic("Urgent")}`
    case "ChildResourceSlotMustBeBound":
      return `
${pool}
const Worker = Statechart.contract({ name:"Worker", output:Schema.Void, error:Schema.Never, slots:[{slot:Pool.slot("Pool"),resources:[Pool.Input]}] })
const rules = Rules.of<typeof Host>()
${compound("Host", "Running, Finished")}
${code}
${atomic("Finished")}`
    case "ListenerAlwaysPreempted":
      return `
const Tick = Timer.relative("Tick")
const rules = Rules.of<typeof Clock>()
${code}
Statechart.make(Clock)`
    case "ListenerCannotBeActive":
      return `
const Pause = Schema.TaggedStruct("Pause", {})
const Reminder = Timer.relative("Reminder")
${ticket}
${compound("Ticket", "Working, Paused, Escalated")}
${code}
${atomic("Escalated")}
Statechart.make(Ticket, { accepts:[Pause] })`
    case "ShallowHistoryRequiresDefault":
      return `
${compound("Ticket", "Working")}
${compound("Working", "Unassigned, Dispatch, LastWorking")}
${atomic("Unassigned")}
${compound("Dispatch", "Assigned")}
${assigned}
${code}
Statechart.make(Ticket)`
    case "HostArmMustNotShadowDefinitionArm":
      return `
const Review = Component.make(({namespace}) => {
  const events = namespace(Schema.Union([Schema.TaggedStruct("Approve", {})]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Atomic<Review>()("Review") {
    static rules = rules(this,({on}) => [on(events.Approve)])
  }
  return Review
})
const isExecutiveOverride = () => false
const rules = Rules.of<typeof Desk>()
${compound("Desk", "Reviewing, OverrideDone")}
${compound("Reviewing", "Legal")}
${code}
${atomic("OverrideDone")}
Statechart.make(Desk, {accepts:[Legal.events.Approve]})`
    case "RaisedEventNeedsListener":
      return `
const Verified = Schema.TaggedStruct("Verified", {})
${ticket}
${compound("Ticket", "Checking, Ready")}
${code}
${atomic("Ready")}
Statechart.make(Ticket)`
    case "AmbiguousResourceProvider":
      return `
${pool}
const Slow = Pool.as("Slow")
const Fetch = Activity.make("Fetch", {input:Schema.Struct({item:Pool.Input}),success:Schema.Void})
const makeClaim = () => ({item:Pool.acquire("one")})
const rules = Rules.of<typeof Checkout>()
${code}
${atomic("Done")}
${atomic("Failed")}
Statechart.make(Checkout)`
    case "ResourceProviderDisciplineRequired":
      return `
const BasePool = Resource.make("Pool", {key: Schema.String, resource: Schema.String})
const Pool = BasePool.classify(Resource.ServiceClass.make(["Urgent", "Routine"]))
const rules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = rules(this,({provide}) => [${code}])
}
Statechart.make(Host)`
    case "ContractOutputMustMatchClosure":
      return code.replace("export const PlannerChart", atomic("Planner") + "\nexport const PlannerChart")
    case "ListenerMustHaveSource":
      return `
${assign}
const Resolve = Schema.TaggedStruct("Resolve", {})
${ticket}
${compound("Ticket", "Unassigned, Assigned")}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({on}) => [on(Assign, Assigned)])
}
class Assigned extends State.Atomic<Assigned>()("Assigned") {
  static rules = rules(this, ({on}) => [on(Resolve)])
}
${code}`
    case "ShadowedHandler":
      return `
${assign}
const makeAssignee = ({event}:{event:typeof Assign.Type}) => ({assignee:event.assignee})
const isVip = () => true
${ticket}
${compound("Ticket", "Unassigned, Assigned, Escalated")}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
${code}
}
${assigned}
${atomic("Escalated")}
Statechart.make(Ticket, {accepts:[Assign]})`
    case "UnconditionalSelfLoop":
    case "MicrostepLimitExceeded": {
      const cycle = id === "MicrostepLimitExceeded"
      const root = cycle ? "Cycle" : "Polling"
      const chart = cycle ? "Relay" : "Poller"
      return `
const Step = Schema.TaggedStruct("Step", {})
const rules = Rules.of<typeof ${root}>()
${cycle ? compound("Cycle", "Ping, Pong") : ""}
${code}
${variant === "broken" ? `const ${chart} = Statechart.make(${root})` : ""}
export const run = Effect.gen(function*(){
  yield* ${chart}.register()
  const client = (yield* ${chart}.client)(Statechart.id("one"))
  yield* client.start()
  ${
    variant === "fixed"
      ? `const answer = yield* client.send.Step()
  return { answer: answer._tag, seq: (yield* client.snapshot).seq }`
      : ""
  }
})`
    }
    case "UpdateTargetMustRemainActive": {
      const [review, stock] = code.split("// Stock")
      return `
const Rush = Schema.TaggedStruct("Rush", {})
const reserved = Schema.Number.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order",{reserved}) {
  static states = States.make(() => [Checks, Shipped])
}
class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Reviewing, Stock])
}
class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({on}) => [${review}])
}
class Stock extends State.Atomic<Stock>()("Stock",{reserved}) {
  static rules = rules(this, ({on}) => [${stock}])
}
${atomic("Shipped")}
const chart = Statechart.make(Order,{accepts:[Rush]})
export const run = Effect.gen(function*(){
  yield* chart.register()
  const order = (yield* chart.client)(Statechart.id("one"))
  yield* order.start()
  const answer = yield* Effect.result(order.send.Rush())
  return { answer, seq:(yield* order.snapshot).seq }
})`
    }
    case "MalformedEvent":
    case "EventTagMustBelongToChartAlphabet":
    case "InstanceParked":
      return `
${assign}
const Resolve = Schema.TaggedStruct("Resolve",{summary:Schema.NonEmptyString})
${ticket}
class Ticket extends State.Atomic<Ticket>()("Ticket") {
  static rules = rules(this, ({on}) => [on(Assign), on(Resolve)])
}
const TicketChart = Statechart.make(Ticket,{accepts:[Assign,Resolve]})
declare const error: StatechartEngine.InstanceParked
export const run = Effect.gen(function*(){
  yield* TicketChart.register()
  const engine = yield* StatechartEngine.StatechartEngine
  const id = Statechart.id("one")
  const ticket = (yield* TicketChart.client)(id)
  yield* ticket.start()
  ${code}
})`
    case "Conflict":
    case "ReceiptExpired":
    case "CheckpointIncompatible":
      return `
class PostMessage extends Schema.TaggedClass<PostMessage>()("PostMessage", {
  editId:Schema.String,body:Schema.String,
}) {
  [PrimaryKey.symbol](){return this.editId}
}
const rules = Rules.of<typeof Chat>()
class Chat extends State.Atomic<Chat>()("Chat") {
  static rules = rules(this, ({on}) => [on(PostMessage)])
}
const chart = Statechart.make(Chat,{accepts:[PostMessage]})
export const run = Effect.gen(function*(){
  yield* chart.register()
  const chat = (yield* chart.client)(Statechart.id("one"))
  yield* chat.start()
  const original = {editId:"edit-7",body:"First draft"}
  ${code}
})`
    case "ResourceRequirementsNotClosed":
      return `
${pool}
const owner = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner"){
  static rules = owner(this,({provide})=>[provide(Fast)])
}
const PoolChart = Statechart.make(Owner)
const poolInstanceId = Statechart.id("pool")
const slot = Pool.slot("Pool")
const Fetch = Activity.make("Fetch", {input:Schema.Struct({item:Pool.Input}),success:Schema.Void})
const rules = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker"){
  static rules = rules(this,({invoke,on})=>[
    invoke(Fetch,()=>({item:Pool.acquire("one")})).using(slot),on(Fetch.Done),on(Fetch.Error)
  ])
}
const WorkerChart = Statechart.make(Worker)
const handlers = {activities:{Fetch:Fetch.of(()=>Effect.void)}}
export const run = Effect.gen(function*(){
  const start = Effect.gen(function*(){
    const worker = (yield* WorkerChart.client)(Statechart.id("one"))
    yield* worker.start()
  })
  ${code}
  yield* start.pipe(Effect.provide(Live))
})`
    case "KeyTooLong":
      return `
const Workers = Activity.make("Worker",{ input:Schema.Struct({prompt:Schema.String}), success:Schema.Never }).each("Workers")
const rules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host", {rawPrompt:Schema.String,promptId:Schema.String}){
  static rules = rules(this,({invoke})=>[${code}])
}
const chart = Statechart.make(Host,{
  input:Schema.Struct({rawPrompt:Schema.String,promptId:Schema.String}),
  init:({input})=>[new Host(input)]
})
export const run = Effect.gen(function*(){
  yield* chart.register({activities:{Worker:()=>Effect.never}})
  const host = (yield* chart.client)(Statechart.id("one"))
  yield* host.start({rawPrompt:"x".repeat(4000),promptId:"prompt"})
})`
    case "MigrationParkedInstance":
      return `
import { StatechartMigration } from "@radiantops/motive-storage"
${atomic("Decision")}
const chart = Statechart.make(Decision)
declare const declaration: MigrationDeclaration<typeof chart, typeof chart, typeof Schema.Never, never>
const rootId = Statechart.id("one")
const child = StatechartMigration.noChildren
export const run = Effect.gen(function*(){
  ${code}
})`
    default:
      throw new Error(id)
  }
}

function directory() {
  const dir = mkdtempSync(join(import.meta.dirname, "../.atlas-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

it("prints the advertised compiler diagnostic for each failing example and accepts the repairs", () => {
  const dir = directory()
  for (const item of diagnostics) {
    if (item.surface.startsWith("TS") || item.stage === "runtime")
      writeFileSync(join(dir, item.id + ".broken.ts"), imports + "\n" + program(item, "broken"))
    writeFileSync(join(dir, item.id + ".fixed.ts"), imports + "\n" + program(item, "fixed"))
  }
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: "../../../tsconfig.base.json",
      compilerOptions: { skipLibCheck: true, noEmit: true },
      include: ["*.ts"],
    }),
  )
  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc"),
      "-p",
      ".",
      "--pretty",
      "false",
      "--noErrorTruncation",
    ],
    { cwd: dir, encoding: "utf8", timeout: 60000 },
  )
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  const errors = output.trim().split(/\n(?=\S.*\(\d+,\d+\): error TS)/u)
  const items = diagnostics.filter(({ surface }) => surface.startsWith("TS"))
  expect(items).toHaveLength(14)
  expect(errors.map((line) => line.split("(")[0]!).sort()).toEqual(
    items.map(({ id }) => id + ".broken.ts").sort(),
  )
  for (const item of items) {
    const error = errors.find((line) => line.startsWith(item.id + ".broken.ts("))
    const [code] = item.surface.split(" / ")
    const [signature] = item.signature.split("\n")
    expect(error).toContain("error " + code + ":")
    // TypeScript prints the default Detail argument even when the signature omits it.
    expect(error?.replaceAll(", never>", ">")).toContain(signature!.replace(/^TS\d+: /u, ""))
  }
}, 70000)

it("passes motive-lint on all 34 repaired programs", () => {
  const dir = directory()
  const files = diagnostics.map((item) => {
    const file = join(dir, item.id + ".fixed.ts")
    writeFileSync(file, imports + "\n" + program(item, "fixed"))
    return file
  })
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../../motive-lint/dist/cli.js"), ...files],
    { cwd: dir, encoding: "utf8", timeout: 15000 },
  )
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" })
  expect(result.stdout).toContain("chart style: 34 source files checked")
}, 20000)

it("assembles every repair and observes the exact Violation from every type-erased broken graph", () => {
  const dir = directory()
  const items = diagnostics.filter(({ stage }) => stage === "assembly")
  for (const item of items) {
    for (const variant of ["broken", "fixed"] as const)
      writeFileSync(join(dir, item.id + "." + variant + ".ts"), imports + "\n" + program(item, variant))
  }
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { Violation } from "@radiantops/motive"
    const failures = []
    for(const id of ${JSON.stringify(items.map(({ id }) => id))}){
      try { await import("./"+id+".broken.ts") }
      catch(error){
        if(!(error instanceof Violation))throw error
        failures.push({id,tag:error._tag,message:error.message,context:error.context})
      }
      await import("./"+id+".fixed.ts")
    }
    console.log(JSON.stringify(failures))
  `,
    ],
    { cwd: dir, encoding: "utf8", timeout: 15000 },
  )
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" })
  const failures = JSON.parse(result.stdout) as Array<{
    id: string
    tag: string
    message: string
    context?: Array<{ _tag: string; path: string; detail: string }>
  }>
  expect(failures.map(({ id }) => id)).toEqual(items.map(({ id }) => id))
  for (const [index, { id, tag, message, context }] of failures.entries()) {
    expect(tag).toBe(id)
    const signature = items[index]!.signature.split("\n").at(-1)!
    const finding = context?.[0]
    const rendered = finding
      ? `Violation { _tag: "${finding._tag}", context: [{ path: "${finding.path}", detail: "${finding.detail}" }] }`
      : message
    expect(signature.replace(/^Violation: /u, "")).toBe(rendered)
  }
}, 20000)

it("matches the opt-in analyzer on each lint example", () => {
  for (const item of diagnostics.filter(({ stage }) => stage === "lint")) {
    const { id, signature } = item
    const analyze = (variant: "broken" | "fixed") =>
      analyzeChartSource("chart.ts", imports + "\n" + program(item, variant), {
        unsourcedListeners: id === "ListenerMustHaveSource",
        shadowedHandlers: id === "ShadowedHandler",
        unconditionalSelfLoops: id === "UnconditionalSelfLoop",
      })
    expect(analyze("broken")).toMatchObject([{ rule: id, message: signature }])
    expect(analyze("fixed")).toEqual([])
  }
})

it("uses the engine and migration error schemas for the runtime signatures", () => {
  for (const { id, stage, signature, surface } of diagnostics) {
    if (stage !== "runtime" || surface === "StepDefect") continue
    const schema =
      id === "MigrationParkedInstance"
        ? StatechartMigration.MigrationParkedInstance
        : Fault.members.find((s) => Schema.is(s.fields._tag)(id))!
    expect(Schema.is(schema.fields._tag)(id)).toBe(true)
    const names = Object.keys(schema.fields).filter((name) => name !== "_tag")
    const rendered = signature
      .slice(id.length + 3, -2)
      .split(", ")
      .map((field) => field.split(/[?:]/u)[0])
    expect(rendered).toEqual(names)
  }
  const signature = (id: string) => diagnostics.find((entry) => entry.id === id)!.signature
  for (const kind of StatechartEngine.KeyTooLong.fields.kind.literals)
    expect(signature("KeyTooLong")).toContain(JSON.stringify(kind))
  for (const phase of StatechartEngine.CheckpointIncompatible.fields.phase.literals)
    expect(signature("CheckpointIncompatible")).toContain(JSON.stringify(phase))
  for (const id of ["UpdateTargetMustRemainActive", "MicrostepLimitExceeded"])
    expect(signature(id)).toBe('StepDefect { phase: "Decision", law: "' + id + '" }')
})

it("reproduces decision rollbacks and admission faults with the memory engine", () => {
  const dir = directory()
  const cases = [
    "UpdateTargetMustRemainActive",
    "MicrostepLimitExceeded",
    "UnconditionalSelfLoop",
    "MalformedEvent",
    "EventTagMustBelongToChartAlphabet",
    "Conflict",
    "KeyTooLong",
    "ResourceRequirementsNotClosed",
  ]
  for (const id of cases) {
    const item = diagnostics.find((entry) => entry.id === id)!
    for (const variant of ["broken", "fixed"] as const)
      writeFileSync(join(dir, id + "." + variant + ".ts"), imports + "\n" + program(item, variant))
  }
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict"
    import { StatechartEngine } from "@radiantops/motive"
    import { Effect } from "effect"
    for(const id of ${JSON.stringify(cases)}){
      for(const variant of ["broken","fixed"]){
        const { run } = await import("./"+id+"."+variant+".ts")
        const broken = variant === "broken"
        const order = id === "UpdateTargetMustRemainActive"
        const result = await Effect.runPromise(
          (broken && !order ? Effect.flip(run) : run).pipe(Effect.provide(StatechartEngine.layerMemory))
        )
        if(order)assert.equal(result.seq,broken ? 1 : 2)
        const loop = id === "MicrostepLimitExceeded" || id === "UnconditionalSelfLoop"
        if(loop && !broken)assert.deepEqual(result,{ answer:"Handled", seq:2 })
        if(!broken)continue
        const fault = order ? result.answer.failure : result
        if(order || loop){
          assert.equal(fault._tag,"StepDefect")
          assert.equal(fault.phase,"Decision")
          assert.equal(fault.law,loop ? "MicrostepLimitExceeded" : id)
        }else assert.equal(fault._tag,id)
      }
    }
  `,
    ],
    { cwd: dir, encoding: "utf8", timeout: 15000 },
  )
  if (result.error) throw result.error
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" })
}, 20000)
