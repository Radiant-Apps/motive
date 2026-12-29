import { Simulator } from "@radiantops/motive"
import { Option } from "effect"
import { readout, switches, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import { SwitchChart } from "./charts/switch.js"
import { Assigned, Assign, TicketChart } from "./charts/host.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

const ticket = simulation(
  Simulator.make(TicketChart, { name: "ticket-42" }),
  commands("Assign"),
  (run) => run.send(Assign.make({ assignee: "Sam" })),
  ({ snapshot }) => [
    readout("Instance", snapshot.instanceId),
    readout("Assignee", Option.getOrUndefined(snapshot.at(Assigned))?.assignee ?? "unassigned"),
  ],
)

export const gallery = defineLesson({
  id: "recipes/build-a-machine",
  title: "Example Gallery",
  examplePrefix: "build-a-machine",
  deck: "Browse Motive examples by runtime footprint, from an in-memory Switch to multi-tab SharedWorker and SQLite server starters.",
  summary:
    "Start with an in-memory Switch or Ticket machine, then pick the guide or standalone starter that matches your runtime.",
  keywords: ["gallery", "starter", "SharedWorker", "Alchemy"],
  symbols: ["StatechartEngine.layerMemory", "Statechart.make", "chart.toLayer"],
  diagnostics: [],
  beats: [
    {
      source: sources.switch,
      focus: ["on(Toggle, On)"],
      title: "In-memory Switch",
      body: "Click `Toggle` twice to cycle `Off → On → Off` and watch the sequence number increment on each commit.",
      ...demonstration(SwitchChart, switches(SwitchChart)),
    },
    {
      source: sources.host,
      focus: ["const beforeServe"],
      title: "Node and SQLite Ticket starter",
      body: "Click `Assign` to preview `ticket-42` locally. The standalone `ticket-alchemy` starter adds SQLite persistence, token auth, and WebSocket `View` delivery.",
      ...demonstration(TicketChart, ticket),
      mode: "host",
    },
  ],
  proseSections: [
    {
      id: "scale",
      heading: "Examples by runtime footprint",
      blocks: [
        {
          _tag: "Table",
          headers: ["Footprint", "Example", "What it demonstrates"],
          rows: [
            [
              "Single decision",
              "Ticket in [Core Concepts](/docs/understand/core-concepts), Bikeshed in [Introduction](/docs/understand/introduction), or Order in [Atomic Publication](/docs/understand/macrosteps-and-atomic-publication)",
              "Targetless `.update()`, state transitions, and atomic fold rollback.",
            ],
            [
              "Single instance",
              "Ticket in [Typestate Queries](/docs/data-and-queries/query-option) and the [Playground](/playground?example=ticket)",
              "Pausing and restoring an assignee with `DeepHistory`.",
            ],
            [
              "Parallel & crash recovery",
              "Review Desk in [Deployment](/docs/deployment/overview) and Order in [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
              "Repeated Component placements, outbox deduplication, and crash recovery.",
            ],
            [
              "Schema upgrades",
              "Live upgrades in [Migrations](/docs/versioning-and-migrations/migrations)",
              "Fenced leaf-first upgrades that preserve active deadlines.",
            ],
            [
              "Multi-tab browser",
              "[starters/browser-workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench)",
              "Resident `SharedWorker` + IndexedDB with isolated simulation forks.",
            ],
            [
              "Multi-client server",
              "[starters/ticket-alchemy](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy)",
              "Node host with `ticket.sqlite` and authorized WebSocket `View` clients.",
            ],
          ],
        },
      ],
    },
    {
      id: "run",
      heading: "Running the standalone starters",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Copy a starter outside the monorepo and run `pnpm install`, `pnpm run typecheck`, and `pnpm run lint`. For `browser-workbench`, run `pnpm run build` and `pnpm start`, then open two tabs to compare a simulation fork against the live head.",
        },
        {
          _tag: "Paragraph",
          text: "For `ticket-alchemy`, configure distinct member and inspector tokens as shown in its README, run `pnpm start`, and invoke `pnpm run client Sam` and `pnpm run client Lee` in separate shells to see both clients converge on `Lee`. Keep inspector tokens off client machines.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Click `Assign` on `ticket-42`.",
      expected: "`Instance` is `ticket-42` and `Assignee` is `Sam` at `#2`.",
      check: (s) =>
        s.seq === 2 && valueOf(s, "Instance") === "ticket-42" && valueOf(s, "Assignee") === "Sam",
    },
  ],
})
