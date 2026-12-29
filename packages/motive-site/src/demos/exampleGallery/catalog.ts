import { WORKBENCH_SCENARIOS as scenarios } from "../../workbench/models.js"

export const filters = {
  all: "All",
  simulator: "Simulator",
  workbench: "Workbench",
  starter: "Starters",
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
    readonly files: Readonly<Record<string, string>>
    readonly packages: Readonly<Record<string, string>>
    readonly targets?: readonly string[]
  }
}

const simulator = {
  group: "simulator",
  tier: "simulator",
  runtime: "Browser Simulator",
  execution: "Runs in memory with a virtual clock.",
} as const
const workbench = {
  group: "workbench",
  tier: "browser-durable",
  runtime: "Workbench · SharedWorker + IndexedDB",
  execution: "This preview runs in memory. Open Workbench to share the live instance across tabs.",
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
      "The preview simulates the ticket and its timer in memory. The Vite app stores the ticket in IndexedDB.",
    starter: {
      files: { Chart: "src/ticket.ts", Worker: "src/worker.ts", Tab: "src/app.ts" },
      packages: {
        "@radiantops/motive": motive,
        "@radiantops/motive-browser": motive,
        "@radiantops/motive-workbench": motive,
        "@radiantops/motive-layout-elkjs": motive,
        "@radiantops/motive-ui": motive,
        effect,
        vite: "8.4.2",
      },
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
    proof: "Reassignment changes the banner while the status stays Working.",
    runtime: "Starter · Node + SQLite + Alchemy",
    execution:
      "The preview computes both Views in memory. The Node server exposes them over WebSocket RPC.",
    starter: {
      files: {
        Chart: "src/ticket.ts",
        Server: "src/server.ts",
        Client: "src/client.ts",
        Deployment: "alchemy.run.ts",
      },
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
    execution: "The model checker explores all listed Activity outcomes in memory.",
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
