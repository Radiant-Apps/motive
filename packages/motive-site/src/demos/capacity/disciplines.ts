import {
  Activity,
  Resource,
  type ResourceLedger,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const Resize = Schema.TaggedStruct("Resize", { capacity: Resource.Capacity })
const RenderClass = Resource.ServiceClass.make(["interactive", "background"])
const RenderPool = Resource.make("RenderPool", {
  key: Schema.String,
  resource: Schema.String,
}).classify(RenderClass)
const Render = Activity.make("Render", {
  input: Schema.Struct({ slot: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Transcode = Render.as("Transcode")
const Export = Render.as("Export")
const Preview = Render.as("Preview")
const Scrub = Render.as("Scrub")
const Playback = Render.as("Playback")
const policies = [
  Resource.Discipline.fifo,
  Resource.Discipline.strictPriority,
  Resource.Discipline.boundedPriority({ maximumOvertakes: 1 }),
  Resource.Discipline.weightedFair({ weights: { interactive: 3, background: 1 } }),
] as const

function job(key: string, serviceClass: typeof RenderClass.schema.Type) {
  return () => ({ slot: RenderPool.acquire(key, { permits: 2, serviceClass }) })
}

export interface Book {
  readonly group: ResourceLedger.Group
  readonly requests: readonly (ResourceLedger.Projection["requests"][number] & {
    readonly key: string
    readonly serviceClass: string
    readonly arrival: number
  })[]
  readonly held: number
  readonly history: readonly string[]
}

const studio = Effect.fnUntraced(function* (discipline: (typeof policies)[number]) {
  const rules = Rules.of<typeof RenderStudio>()
  class RenderStudio extends State.Atomic<RenderStudio>()("RenderStudio", { capacity: Resource.Capacity }) {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(RenderPool, { capacity: ({ state }) => state.capacity, discipline }),
      invoke(Transcode, job("transcode-01", "background")),
      invoke(Export, job("export-4k", "background")),
      invoke(Preview, job("preview-cut", "interactive")),
      invoke(Scrub, job("scrub-grade", "interactive")),
      invoke(Playback, job("playback-qc", "interactive")),
      on([Transcode.Done, Export.Done, Preview.Done, Scrub.Done, Playback.Done]),
      on([Transcode.Error, Export.Error, Preview.Error, Scrub.Error, Playback.Error]),
      on(Resize).update(RenderStudio, ({ event }) => ({ capacity: event.capacity })),
    ])
  }
  const chart = Statechart.make(RenderStudio, {
    accepts: [Resize],
    input: Resource.Capacity,
    init: ({ input }) => [new RenderStudio({ capacity: input })],
  })
  const ledger = chart.resource(RenderPool).ledger
  let run = yield* Simulator.make(chart, { input: 2 })
  // The ledger's order can change on grant. Keep the original order for the arrival badges.
  const initial = Option.getOrThrow(Selection.option(ledger, run.snapshot))
  const arrivals = new Map(initial.requests.map(({ key, order }) => [key, order]))
  const history = new Set<string>()
  return (action: string): Book => {
    if (action === "transcode" || action === "preview")
      run = Result.getOrThrow(run.resolve(action === "transcode" ? Transcode : Preview, undefined))
    const capacity = resizeTo(action)
    if (capacity !== undefined) run = Result.getOrThrow(run.send(Resize.make({ capacity })))
    const { group, requests: live } = Option.getOrThrow(Selection.option(ledger, run.snapshot))
    const requests = live
      .map((row) => ({ ...row, arrival: arrivals.get(row.key)! }))
      .sort((a, b) => Number(a.status === "Waiting") - Number(b.status === "Waiting") || a.order - b.order)
    let held = 0
    for (const request of requests) {
      if (request.status === "Granted") {
        held += request.permits
        history.add(request.key)
      }
    }
    return { group, requests, held, history: [...history] }
  }
})

export function resizeTo(action: string) {
  switch (action) {
    case "pause":
      return 0
    case "shrink":
      return 2
    case "grow":
      return 4
  }
}

export const openComparison = Effect.gen(function* () {
  const studios = yield* Effect.forEach(policies, studio)
  return (action: string) => {
    const books = studios.map((step) => step(action))
    const capacity = books[0]!.group.capacity
    const granted = (key: string) =>
      books.every(({ requests }) => requests.some((row) => row.key === key && row.status === "Granted"))
    const weighted = books[3]!.requests
    return {
      books,
      capacity,
      tieWon: weighted.some((row) => row.key === "export-4k" && row.status === "Granted"),
      transcode: granted("transcode-01"),
      preview: granted("preview-cut"),
    }
  }
})
