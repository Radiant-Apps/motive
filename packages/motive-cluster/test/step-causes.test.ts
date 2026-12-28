import { readFileSync } from "node:fs"
import { expect, it } from "@effect/vitest"
import { Layer, Option } from "effect"
import { Statechart } from "@radiantops/motive"
import type { Declaration, Engine } from "@radiantops/motive/driver"
import { StatechartMigration, type StatechartStorage } from "@radiantops/motive-storage/internal"
import * as ReadModel from "../../motive-ui/src/ReadModel.js"
import { database } from "../../motive-storage/test/backend.js"
import {
  causeOf,
  type Host,
  inspect,
  migrationCauses,
  type Move,
  stepCauses,
  untraced,
} from "../../motive-ui/test/step-causes.js"
import { layerSingle } from "../src/index.js"
import * as Charts from "./stored-format/charts.js"
import * as Handover from "./stored-format/handover.js"
import { harbour, house, papers, ship, siren } from "./stored-format/rules.js"

const host = ((charts, { name, trace }) => {
  const prefix = `causes_${name}_${trace ? "t" : "u"}`
  return Layer.provideMerge(charts, layerSingle({ clusterPrefix: prefix + "_c", trace })).pipe(
    Layer.provideMerge(database({ prefix })),
  )
}) satisfies Host<unknown, StatechartStorage | StatechartMigration.MigrationParticipant>
stepCauses(host, { work: true })
const migrate = (request: Move) => StatechartMigration.migrate(request)
migrationCauses(host, migrate, { work: true })

const declared = (file: object): readonly Declaration[] =>
  Object.values(file).filter(Statechart.isStatechart)
const rules: readonly Declaration[] = [harbour, house, papers, ship, siren]
const charts = [...declared(Charts), ...declared(Handover), ...rules]
const models = new Map(charts.map((chart) => [chart.name, ReadModel.projectStatechart(chart)]))
type Timelines = Readonly<Record<string, readonly (Engine.Row & { readonly event: { _tag: string } })[]>>

type Causes = readonly [saved: ReadModel.StepCause, untraced: ReadModel.StepCause]
const both = (cause: ReadModel.StepCause): Causes => [cause, cause]
const migration = (migrationId: string) => both({ _tag: "Migration", migrationId })
const result = (_tag: "InvokeDone" | "InvokeError", invokeId: string): Causes => [
  { _tag, invokeId },
  // The Activity has ended, so the step no longer confirms its place.
  { _tag: "Engine", event: "Outcome" },
]
/** The cause of every recorded step that is not a command, as it was saved and
 * without its trace. */
const engines: Readonly<Record<string, Causes>> = {
  "Crew Migrate": migration("crew-2"),
  "Race Migrate": migration("race-2"),
  "Runner Migrate": migration("runner-2"),
  "Worker Migrate": migration("worker-2"),
  "Driver Outcome": result("InvokeDone", "Driving.Trip"),
  "Fuse Outcome": result("InvokeError", "Burn"),
  "House Outcome": result("InvokeDone", "Upstairs.Front.Press"),
  "Order Outcome": result("InvokeDone", "Open.Payment.Charging.Charge"),
  "Shelf Outcome": result("InvokeDone", "Looking.Look"),
  "Worker Outcome": result("InvokeDone", "Working.Labour"),
  "House ActivityEmit": both({ _tag: "Engine", event: "ActivityEmit", site: "Upstairs.Front.Press" }),
  "Upload WaitRetry": both({ _tag: "Engine", event: "WaitRetry", site: "Sending.Send" }),
  "Race ChildRetry": both({ _tag: "Engine", event: "ChildRetry" }),
  "Race Retry": both({ _tag: "Engine", event: "Retry" }),
  "Inbox ChildEmit": [
    { _tag: "ChildResult", site: "Caller", result: "Emit" },
    { _tag: "Engine", event: "ChildEmit" },
  ],
  "Press Publish": both({ _tag: "Resource", event: "Publish", site: "Print" }),
  "Shelf Publish": both({ _tag: "Resource", event: "Publish", site: "Making.Make" }),
  "Shelf Published": [
    { _tag: "Resource", event: "Published", site: "Making.Make" },
    { _tag: "Resource", event: "Published" },
  ],
  "Shelf Expire": both({ _tag: "Resource", event: "Expire" }),
  "Parcel Cancel": both({ _tag: "Interrupt", cancelled: true }),
  "Tool Cancel": both({ _tag: "Interrupt", cancelled: true }),
  "Tally Interrupt": both({ _tag: "Interrupt", cancelled: false }),
}
const retries = {
  "Race ChildRetry": { _tag: "Child", statePath: "Started", invokeId: "Runner" },
  "Upload WaitRetry": { _tag: "Activity", statePath: "Sending", invokeId: "Send" },
}
for (const kind of ["sqlite", "postgres"])
  it(`every step of the recorded ${kind} database has its cause, also without its trace`, () => {
    const recorded: Record<"timelines" | "handover" | "rules", Timelines> = JSON.parse(
      readFileSync(new URL(`./stored-format/${kind}.json`, import.meta.url), "utf8"),
    )
    const seen = new Set<string>()
    const retried: Record<string, unknown> = {}
    for (const [name, rows] of Object.entries({
      ...recorded.timelines,
      ...recorded.handover,
      ...recorded.rules,
    })) {
      const at = name.indexOf("/")
      const target = { chartName: name.slice(0, at), instanceId: name.slice(at + 1) }
      const model = models.get(target.chartName)!
      for (const saved of rows) {
        const row = ReadModel.inspectStepRow(target, saved)
        const step = `${target.chartName} ${saved.event._tag}`
        const command = both({ _tag: "External", tag: saved.event._tag })
        expect([step, causeOf(model, row), causeOf(model, untraced(row))]).toEqual([
          step,
          ...(engines[step] ?? command),
        ])
        seen.add(step)
        const { retry } = inspect(model, row).selected
        if (Option.isSome(retry)) retried[step] = retry.value.identity
      }
    }
    expect(Object.keys(engines).filter((step) => !seen.has(step))).toEqual([])
    expect(retried).toEqual(retries)
  })
