import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson, demonstration, excerpt } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as defaults from "./charts/facets.js"
import * as seeded from "./charts/packingList.js"
import { sources } from "./sources.js"

function ownership({ list, collecting }: ReturnType<typeof defaults.facets>) {
  return [
    readout("snapshot.at(PackingList)", list._tag),
    readout("PackingList.orderId", Option.getOrThrow(list).orderId, "active"),
    readout("snapshot.at(Collecting)", collecting._tag),
    readout(
      "Collecting.items",
      Option.isSome(collecting) ? JSON.stringify(collecting.value.items) : "None",
    ),
  ]
}

const finish = action("FinishPacking")
const initial = demonstration(
  defaults.PackingListChart,
  experiment(
    () => Effect.runSync(Simulator.make(defaults.PackingListChart)),
    (run) => evidence(run, [finish], ownership(defaults.facets(run.snapshot))),
    (run) => Result.getOrThrow(run.send(defaults.FinishPacking.make({}))),
  ),
)

const second = { orderId: "order-456", initialItems: ["cup", "saucer", "wrap"] }
const presets = [seeded.order, second].map(({ orderId }) => action(orderId, "Start " + orderId, "preset"))
function start(input: typeof seeded.order) {
  return { input, run: Effect.runSync(Simulator.make(seeded.PackingListChart, { input })) }
}
const withInput = experiment(
  () => start(seeded.order),
  ({ run, input }) =>
    evidence(
      run,
      [...presets, finish],
      [
        ...ownership({
          list: run.snapshot.at(seeded.PackingList),
          collecting: run.snapshot.at(seeded.Collecting),
        }),
        readout("Start input", JSON.stringify(input)),
      ],
    ),
  (state, id) =>
    id === finish.id
      ? { ...state, run: Result.getOrThrow(state.run.send(seeded.FinishPacking.make({}))) }
      : start(id === second.orderId ? second : seeded.order),
)

export const dataAndFacets = defineLesson({
  id: "data-and-queries/data-and-facets",
  title: "Data & Facets",
  examplePrefix: "data-and-facets",
  deck: "Attach each field to the narrowest state where it is valid, and seed startup fields with init.",
  summary:
    "Keep orderId on the root while items live only on Collecting, then seed two distinct orders at startup.",
  keywords: ["PackingList", "Collecting", "Ready", "initialization", "owner", "seed", "FinishPacking"],
  symbols: ["Schema.withConstructorDefault", "snapshot.at", "Statechart.make", "init"],
  diagnostics: ["InitiallyEnteredStatesNeedSeeds", "SeedMustBeInitiallyEntered"],
  beats: [
    {
      ...initial,
      source: excerpt(sources.facets, "import", "export const finish"),
      focus: ["orderId: Schema.String", "items: Schema.Array", "snapshot.at(PackingList)"],
      title: "Inspect state-scoped fields",
      body: "Each active state holds its own typed data (called a facet). Here constructor defaults give `PackingList` an `orderId` and `Collecting` two items. Read each with `snapshot.at`.",
    },
    {
      ...initial,
      source: sources.facets,
      focus: ["start.send(FinishPacking", "on(FinishPacking, Ready)"],
      title: "Leave Collecting to clear items",
      body: "Send `FinishPacking`. `PackingList` stays active with its `orderId`, while `Ready` replaces `Collecting` and clears `items`. An absent checklist is distinct from an empty array.",
    },
    {
      ...demonstration(seeded.PackingListChart, withInput),
      presets,
      source: excerpt(sources.packingList, "import", "export const collecting"),
      focus: ["init: ({ input })", "new Collecting", "Simulator.make"],
      title: "Seed startup states from input",
      body: "Supply an `input` schema and an `init` function to populate the initially active states. Switch to `order-456` to start a fresh run with three items.",
      note: "Each preset starts a fresh run. `Start input` displays the original startup payload even after `Collecting` exits.",
    },
  ],
  proseSections: [
    {
      id: "state-owns-the-lifetime",
      heading: "Choosing where a field belongs",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Put each field on the narrowest state that stays active for its entire useful lifetime. Storing `items` on the root would let code read a stale checklist in `Ready`; scoping it to `Collecting` makes `snapshot.at(Collecting)` return `None` as soon as packing finishes.",
        },
      ],
    },
    {
      id: "initialization-covers-the-active-path",
      heading: "Cover the initial configuration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Supply an input schema when using `init`. Its callback receives the decoded input and the instance ID. Return a fixed tuple with a seed for each active state that needs data. A duplicate seed, a foreign state or an inactive sibling such as `Ready` fails the check.",
        },
        {
          _tag: "Paragraph",
          text: "Add `customerId` to the root and `warehouse` to `Collecting`. Extend the input and seed both fields. Now remove the child seed. `InitiallyEnteredStatesNeedSeeds` identifies the gap before a box ever reaches the line.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Finish packing without losing the order ID.",
      expected: "Collecting is absent and the root still has order-123.",
      check: (s) =>
        s.activePaths.includes("Ready") &&
        valueOf(s, "snapshot.at(Collecting)") === "None" &&
        valueOf(s, "PackingList.orderId") === "order-123",
    },
    {
      beatId: "beat-3",
      prompt: "Start order-456 and find the three items on its child.",
      expected: "The new root and checklist appear together at #1.",
      check: (s) =>
        s.seq === 1 &&
        valueOf(s, "PackingList.orderId") === second.orderId &&
        valueOf(s, "Collecting.items") === JSON.stringify(second.initialItems),
    },
  ],
})
