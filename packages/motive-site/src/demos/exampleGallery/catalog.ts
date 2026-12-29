import { WORKBENCH_SCENARIOS as scenarios } from "../../workbench/models.js"

export const filters = {
  all: "All",
  simulator: "Browser Simulator",
  workbench: "SharedWorker + IndexedDB",
  starter: "Standalone Starters",
}

type Group = Exclude<keyof typeof filters, "all">
export type Example = {
  readonly id: string
  readonly title: string
  readonly proof: string
  readonly group: Group
  readonly tier: "simulator" | "browser-durable" | "node-host"
  readonly runtime: string
  readonly execution: string
  readonly links: Readonly<Record<string, string>>
  readonly starter?: {
    readonly files: readonly string[]
    readonly packages: Readonly<Record<string, string>>
    readonly targets?: readonly string[]
    readonly commands: string
    readonly preview: string
  }
}

const simulator = {
  group: "simulator",
  tier: "simulator",
  runtime: "Browser Simulator",
  execution: "Runs here with Simulator.make (in-memory, virtual clock).",
} as const
const workbench = {
  group: "workbench",
  tier: "browser-durable",
  runtime: "Workbench · SharedWorker + IndexedDB",
  execution:
    "Live SharedWorker + IndexedDB runs in /workbench. Interactive buttons below drive an in-memory Simulator preview of the exact same chart.",
} as const
const github = "https://github.com/Radiant-Apps/motive/tree/main/starters/"
const motive = "0.1.3"
const effect = "4.2.1"
const deployment = "/docs/deployment/overview"

export const examples: readonly Example[] = [
  {
    ...simulator,
    id: "ticket",
    title: "Ticket with DeepHistory",
    proof: scenarios.ticket.summary,
    links: {
      Playground: "/playground?example=ticket",
      Workbench: "/workbench?scenario=ticket",
      "Typestate Queries": "/docs/data-and-queries/query-option",
    },
  },
  {
    id: "browser-workbench",
    group: "starter",
    tier: "browser-durable",
    title: "Browser Workbench Starter",
    proof: "Pause keeps the review deadline.",
    runtime: "Starter · Vite + IndexedDB",
    execution:
      "Standalone Vite 8 + SharedWorker + strict IndexedDB app. Does not mount a SharedWorker in this panel; preview below runs src/ticket.ts in an in-memory Simulator only.",
    starter: {
      files: ["src/ticket.ts", "src/worker.ts", "src/app.ts"],
      packages: {
        "@radiantops/motive": motive,
        "@radiantops/motive-browser": motive,
        "@radiantops/motive-workbench": motive,
        "@radiantops/motive-layout-elkjs": motive,
        "@radiantops/motive-ui": motive,
        effect,
        vite: "8.4.2",
      },
      commands: "pnpm install && pnpm run build && pnpm start",
      preview: "Chart-only Simulator preview (src/ticket.ts, no IndexedDB)",
    },
    links: {
      "GitHub Starter": github + "browser-workbench",
      Workbench: "/workbench?scenario=ticket",
      "Browser Engine Host": "/playground?example=engines-03",
    },
  },
  {
    id: "ticket-alchemy",
    group: "starter",
    tier: "node-host",
    title: "Ticket Alchemy Starter",
    proof: "Reassign to Lee and compare both Views.",
    runtime: "Starter · Node + SQLite + Alchemy",
    execution:
      "Standalone Node 24.12+ server with ticket.sqlite, bearer auth, WebSocket RPC, and Alchemy targets. Does not run Node or SQLite in this browser tab; preview below runs src/ticket.ts and its View projections in an in-memory Simulator only.",
    starter: {
      files: [
        "src/ticket.ts",
        "src/server.ts",
        "src/policy.ts",
        "src/client.ts",
        "src/cli.ts",
        "src/desk.ts",
        "src/desk.live.ts",
        "alchemy.run.ts",
      ],
      packages: {
        "@radiantops/motive": motive,
        "@radiantops/motive-alchemy": motive,
        "@radiantops/motive-rpc": motive,
        effect,
        "@effect/platform-node": effect,
        "@effect/sql-sqlite-node": effect,
        "@effect/sql-pg": effect,
        alchemy: "2.0.0-beta.88",
      },
      targets: ["local", "docker", "aws", "fly"],
      commands: `pnpm install
export TICKET_TOKEN="$(openssl rand -hex 32)"
export INSPECT_TOKEN="$(openssl rand -hex 32)"
pnpm start

# Terminal 2: pass the same TICKET_TOKEN
pnpm run client Sam`,
      preview: "Chart-only Simulator preview (src/ticket.ts Views, no SQLite or RPC)",
    },
    links: {
      "GitHub Starter": github + "ticket-alchemy",
      "Alchemy Host": "/playground?example=alchemy-host",
      Deployment: deployment,
    },
  },
  {
    ...simulator,
    id: "stuck-order",
    title: "Stuck Order (ModelCheck)",
    proof: "Charge succeeds and Reserve fails. Can the order finish?",
    execution: "Runs here with ModelCheck.explore (in-memory, virtual clock).",
    links: {
      Playground: "/playground?example=stuck-order",
      "Model Checking": "/docs/run-and-observe/model-checking",
    },
  },
  {
    ...simulator,
    id: "call",
    title: "Voice Call",
    proof: "Connected handles HangUp for both Live and Muted.",
    links: { Playground: "/playground?example=call", "Getting Started": "/docs/start/getting-started" },
  },
  {
    ...simulator,
    id: "checkout",
    title: "Checkout",
    proof: "Revise the amount to cross the $500 limit.",
    links: { Playground: "/playground?example=checkout", "Crash Course": "/docs/start/crash-course" },
  },
  {
    ...workbench,
    id: "incident",
    title: "Incident SLA",
    proof: scenarios.incident.summary,
    links: { Workbench: "/workbench?scenario=incident" },
  },
  {
    ...workbench,
    id: "desk",
    title: "Review Desk",
    proof: "Legal and Editorial must both approve to publish.",
    links: { Workbench: "/workbench?scenario=desk", Deployment: deployment },
  },
  {
    ...workbench,
    id: "send",
    title: "Lost Reply",
    proof: scenarios.send.summary,
    links: {
      Workbench: "/workbench?scenario=send",
      "Persistence & Recovery": "/docs/run-and-observe/persistence-and-recovery",
    },
  },
]

export const matching = (filter: string) =>
  examples.filter((item) => filter === "all" || item.group === filter)
