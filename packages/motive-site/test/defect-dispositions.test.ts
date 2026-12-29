// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  Activity,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
  issues,
} from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Deferred, Effect, Exit, Layer, Logger, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import { defectDispositionsExplorable } from "../src/demos/DefectDispositionsExplorable.js"
import * as runner from "../src/demos/defectDispositions/runner.js"
import { defectDispositions } from "../src/lessons/supervision/defectDispositions.js"

const { chartFor, openRelease, policies, triggers } = runner

it("keeps the four Release charts and both copyable examples clean", () => {
  for (const policy of policies) expect(issues(chartFor(policy))).toEqual([])
  for (const file of [
    "defectDispositions/runner.ts",
    "defectDispositions/styles.ts",
    "DefectDispositionsExplorable.ts",
  ]) {
    const path = join(import.meta.dirname, "../src/demos", file)
    const text = readFileSync(path, "utf8")
    expect(text).not.toContain("node:")
    expect(analyzeChartStyleSource(path, text)).toEqual([])
  }
  const blocks = defectDispositions.lesson.proseSections.flatMap(({ blocks }) => blocks)
  expect(JSON.stringify(blocks)).not.toMatch(/\*\*|\u2014|\[[^\u005b\]]*`[^\u005b\]]*\]\(/u)
  const snippets = blocks.filter((block) => block._tag === "Code")
  expect(snippets.map(({ filename }) => filename)).toEqual(["coverage-and-peers.ts", "exact-vs-scope.ts"])
  // docs-compile.test.ts consumes both snippets with TypeScript 6 and 7.
  for (const { filename, code } of snippets) {
    expect(analyzeChartStyleSource(filename!, code)).toEqual([])
    expect(code.split("\n").filter((line) => line.length > 82)).toEqual([])
  }
})

it.each([
  ["index", "Parked"],
  ["escalate", "Escalated"],
] as const)("never reports Handled while %s awaits the engine", async (trigger, status) => {
  const gate = Deferred.makeUnsafe<void>()
  const spy = vi
    .spyOn(runner, "openRelease")
    .mockImplementation((policy) =>
      Effect.map(
        openRelease(policy),
        (read) => (key) => (key ? Effect.andThen(Deferred.await(gate), read(key)) : read()),
      ),
    )
  const app = Html.component({ name: "ReleaseTest", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => defectDispositionsExplorable.render(h, "release"),
  })
  const host = document.createElement("div")
  const scope = await Effect.runPromise(Scope.make())
  onTestFinished(async () => {
    spy.mockRestore()
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const page = await Effect.runPromise(HtmlServer.renderToHtml(app, {}))
  host.innerHTML = page.html
  document.body.append(host)
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(app, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  const click = (key: string) =>
    host.querySelector<HTMLButtonElement>('[data-command="' + key + '"]')!.click()
  const busy = () => host.querySelector(".dd-panel")?.getAttribute("aria-busy")
  const result = () => host.querySelector('[role="status"]')?.textContent
  await expect.poll(busy).toBe("false")
  click("unhandled")
  await expect
    .poll(() => host.querySelector('[aria-pressed="true"]')?.getAttribute("data-command"))
    .toBe("unhandled")
  await expect.poll(busy).toBe("false")
  expect(result()).toContain("Running · Publishing")
  click(trigger)
  await expect.poll(busy).toBe("true")
  expect(result()).not.toContain("Handled")
  expect(host.querySelector("[data-active]")).toBeNull()
  await Effect.runPromise(Deferred.succeed(gate, undefined))
  await expect.poll(busy).toBe("false")
  expect(result()).toContain(status)
  expect(host.querySelector("[data-active]")?.getAttribute("data-command")).toBe(trigger)
})

const destinations = {
  exact: ["Halted", "ScopeFallback"],
  guarded: ["IndexOffline", "IndexOffline"],
  parallel: ["Active", "IndexOffline"],
  unhandled: ["Halted"],
}

for (const policy of policies) {
  it.each(triggers.filter((key) => policy !== "unhandled" || key !== "index"))(
    policy + " runs %s on a fresh memory engine",
    async (trigger) => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const read = yield* openRelease(policy)
          expect(yield* read()).toMatchObject({
            snapshot: "Running",
            seq: 1,
            publish: "Running",
            index: "Running",
            parked: [],
          })
          const result = yield* read(trigger)
          const stay = policy === "parallel" && trigger === "publish"
          expect(result).toMatchObject({
            snapshot: trigger === "escalate" ? "Escalated" : "Running",
            seq: 2,
            timeline: [1, 2],
            parked: [],
            publish: trigger === "index" ? "Cancelled" : "Settled",
            index: trigger === "index" ? "Settled" : stay ? "Running" : "Cancelled",
            exactHits: stay ? 1 : 0,
            scopeHits: policy === "parallel" && trigger === "index" ? 1 : 0,
            path:
              trigger === "fail"
                ? "Blocked"
                : trigger === "escalate"
                  ? policy === "parallel"
                    ? "Active"
                    : "Publishing"
                  : destinations[policy][trigger === "publish" ? 0 : 1],
          })
        }).pipe(
          Effect.provide(Layer.fresh(Engine.layerMemory)),
          Effect.provideService(Logger.CurrentLoggers, new Set()),
          Effect.timeout("3 seconds"),
        ),
      )
    },
  )
}

it("parks the unhandled Index defect and fences stale operator decisions", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const read = yield* openRelease("unhandled")
      const result = yield* read("index")
      expect(result).toMatchObject({
        snapshot: "InstanceParked",
        path: "Publishing",
        seq: 1,
        timeline: [1],
        publish: "Interrupted on park",
        index: "Settled",
        parked: [
          {
            target: { chartName: "Release", instanceId: "rel-1" },
            origin: "Activity",
            seq: 1,
            cause: [{ kind: "Die", index: 0 }],
            duties: [{ kind: "Outcome" }],
          },
        ],
      })
      const incident = result.parked[0]!
      expect(result.incidentId).toBe(incident.incidentId)
      expect(incident.incidentId).toMatch(/^incident-/u)
      const ops = yield* Engine.StatechartOps
      const stale = yield* Effect.flip(
        ops.interruptParked({ target: incident.target, expectedIncidentId: "stale" }),
      )
      expect(stale).toMatchObject({ _tag: "ParkIncidentConflict", current: incident.incidentId })
    }).pipe(
      Effect.provide(Layer.fresh(Engine.layerMemory)),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
      Effect.timeout("3 seconds"),
    ),
  )
})

const Beat = Timer.relative("Beat")
const Watch = Activity.make("Watch", { success: Schema.Never })

it("rejects a missing total listener for work or a nested state", () => {
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = Rules.of<typeof Waiting>()(this, ({ arm, on }) => [
      arm(Beat),
      on(Beat.Done).when(() => true),
    ])
  }
  // @ts-expect-error A guard cannot prove total coverage.
  expect(() => Statechart.make(Waiting)).toThrow(/WorkOutcomeNeedsHandler/u)
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Checking])
  }
  class Checking extends State.Compound<Checking>()("Checking") {
    static states = States.make(() => [Approved])
  }
  class Approved extends State.Done<Approved>()("Approved") {}
  // @ts-expect-error Checking needs a completion handler.
  expect(() => Statechart.make(Review)).toThrow(/StateCompletionNeedsHandler/u)
})

it("rejects empty scopes, duplicate defect listeners and escalation without a cause", () => {
  class Cooldown extends State.Atomic<Cooldown>()("Cooldown") {
    static rules = Rules.of<typeof Cooldown>()(this, ({ arm, on }) => [
      arm(Beat),
      on(Beat.Done),
      on(State.defect(Cooldown)),
    ])
  }
  expect(() => Statechart.make(Cooldown)).toThrow(/DefectScopeNeedsProducer/u)
  class Duplicate extends State.Atomic<Duplicate>()("Duplicate") {
    static rules = Rules.of<typeof Duplicate>()(this, ({ invoke, on }) => [
      invoke(Watch),
      on(Watch.Defect),
      on(Watch.Defect),
    ])
  }
  expect(() => Statechart.make(Duplicate)).toThrow(/DuplicateDefectListener/u)
  class Expiring extends State.Atomic<Expiring>()("Expiring") {
    static rules = Rules.of<typeof Expiring>()(this, ({ arm, on }) => [
      arm(Beat),
      // @ts-expect-error Timer.Done cannot supply a cause.
      on(Beat.Done).escalate(),
    ])
  }
  expect(() => Statechart.make(Expiring)).toThrow(/EscalationRequiresCause/u)
})

it("rejects a dead ancestor fallback and an exclusive sibling listener", () => {
  const rules = Rules.of<typeof Release>()
  class Release extends State.Compound<Release>()("Release") {
    static states = States.make(() => [Publishing, Blocked])
    static rules = rules(this, ({ on }) => [on(Watch.Defect)])
  }
  class Publishing extends State.Atomic<Publishing>()("Publishing") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Watch), on(Watch.Defect)])
  }
  class Blocked extends State.Atomic<Blocked>()("Blocked") {
    static rules = rules(this, ({ on }) => [on(Watch.Defect)])
  }
  expect(() => Statechart.make(Release)).toThrow(
    expect.objectContaining({
      context: expect.arrayContaining([
        expect.objectContaining({ _tag: "ListenerCannotBeActive", path: "Blocked" }),
        expect.objectContaining({ _tag: "ListenerAlwaysPreempted", path: "" }),
      ]),
    }),
  )
})
