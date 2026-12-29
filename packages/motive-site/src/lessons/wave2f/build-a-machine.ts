import { finder } from "../../demos/ExampleGalleryExplorable.js"
import { defineLesson } from "../authoring.js"

export const gallery = defineLesson({
  id: "recipes/build-a-machine",
  examplePrefix: "build-a-machine",
  title: "Example Gallery",
  pageLayout: "hub",
  deck: "Every working Motive example and cloneable starter in one index, split honestly by runtime: in-browser Simulator, live browser SharedWorker with IndexedDB, and standalone Node, SQLite, PostgreSQL, and Alchemy hosts.",
  summary:
    "Find a real Motive chart, Workbench scenario, Playground program, or standalone starter by runtime target, see what each one proves, and open or clone it directly.",
  keywords: [
    "examples",
    "gallery",
    "starters",
    "SharedWorker",
    "IndexedDB",
    "SQLite",
    "PostgreSQL",
    "Alchemy",
    "Playground",
    "Workbench",
    "ModelCheck",
  ],
  symbols: [
    "Statechart.make",
    "Simulator.make",
    "ModelCheck.explore",
    "BrowserStatechartEngine.layer",
    "IndexedDbStorage.layer",
    "View.make",
    "MotiveAlchemy.make",
    "Node.run",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive", "AccessDenied"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "finder",
      heading: "Pick an example or starter",
      blocks: [
        finder,
        {
          _tag: "Paragraph",
          text: "Filter by runtime target and click any entry to inspect its real chart structure, what property it proves, its pinned packages or run commands, and direct links into the Playground, Workbench, or GitHub source. The live preview box runs the chart in memory with `Simulator.make` (or `ModelCheck.explore` for Stuck Order) so you can poke transitions right here without confusing a local simulation with a live IndexedDB worker or a running SQLite server.",
        },
      ],
    },
    {
      id: "runtimes",
      heading: "Three runtimes, no pretending",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Skip the light switch. Every example below comes from a real compiled chart or a standalone starter in this repository, grouped by what actually executes when you click it.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "In-browser Simulator (`/playground`):",
              detail:
                "Runs `Simulator.make` or `ModelCheck.explore` synchronously inside the browser sandbox worker. Time is virtual, Activity outcomes are injected by hand, and state disappears on reload. Host-mode files in the Playground (such as [Durable Alchemy host](/playground?example=alchemy-host)) typecheck against the real Node and Alchemy types and let you download the source, without running a server in your browser tab.",
            },
            {
              lead: "Live browser SharedWorker + IndexedDB (`/workbench` and `starters/browser-workbench`):",
              detail:
                "Runs `BrowserStatechartEngine` inside a real `SharedWorker` coordinated by Web Locks and backed by strict IndexedDB storage. State survives reloads and shares across tabs in the same browser profile, while simulation forks stay isolated in tab memory.",
            },
            {
              lead: "Standalone Node, SQLite, PostgreSQL, and Alchemy (`starters/ticket-alchemy`):",
              detail:
                "Runs in Node 24.12+ with `@radiantops/motive-alchemy`, local SQLite (`ticket.sqlite`) or PostgreSQL 18.4, WebSocket `View` RPC, and constant-time bearer authentication. None of this runs live inside a docs tab; copy the starter outside the monorepo and start it in your terminal.",
            },
          ],
        },
      ],
    },
    {
      id: "footprint",
      heading: "All working examples by footprint",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every row below links directly to an executable Playground program, a live Workbench scenario, a topic page with focused code, or a standalone starter directory on GitHub.",
        },
        {
          _tag: "Table",
          headers: ["Example", "What it proves", "Runtime", "Open or clone"],
          rows: [
            [
              "[Voice Call](/playground?example=call)",
              "Compound parent `Connected` handles `HangUp` once for both `Live` and `Muted`.",
              "Browser Simulator (plus downloadable Node `call-12` host)",
              "[Playground](/playground?example=call), [Getting Started](/docs/start/getting-started)",
            ],
            [
              "[Checkout](/playground?example=checkout)",
              "Guards on `Submit` and `Confirm`, `.reenter()` on `Revise`, and `$500` branching to `Confirmed` vs. `Declined`.",
              "Browser Simulator",
              "[Playground](/playground?example=checkout), [Crash Course](/docs/start/crash-course)",
            ],
            [
              "[Keypad Guards](/playground?example=keypad-guard)",
              "Ordered guard fallback on `Enter`, `Guard.active(Unlocked)` on `Lock`, and a 1-second `Cooldown` timer in `LockedOut`.",
              "Browser Simulator (virtual clock)",
              "[Playground](/playground?example=keypad-guard), [Guards](/docs/events-and-transitions/guards)",
            ],
            [
              "[Ticket with DeepHistory](/playground?example=ticket)",
              "State-scoped `assignee` and `reason` fields, `DeepHistory` (`LastWorking`) restoring `Sam`, and anchored `Query.gen` (`banner`).",
              "Browser Simulator and Live `SharedWorker` + IndexedDB",
              "[Playground](/playground?example=ticket), [Workbench](/workbench?scenario=ticket), [Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "[Optional Session Reads](/playground?example=strict-read)",
              "`Query.option(Member)` anchored at `Session` vs. compile-time `StrictReadMustBeProvablyActive` when uncommented.",
              "Browser Simulator + TypeScript check",
              "[Playground](/playground?example=strict-read), [Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "[Stuck Order](/playground?example=stuck-order)",
              "`ModelCheck.explore` catches a parallel `Payment || Stock` deadlock where `Charge` succeeds and `Reserve` fails (`SoldOut`) with no refund edge.",
              "Browser Simulator (`ModelCheck`)",
              "[Playground](/playground?example=stuck-order), [Model Checking](/docs/run-and-observe/model-checking)",
            ],
            [
              "[Incident SLA](/workbench?scenario=incident)",
              "Parallel `Active` (`Work || SLA`) keeps a 15-minute `Review` timer ticking while triage is `Paused`, plus targetless `.update()` in `Monitoring`.",
              "Live `SharedWorker` + IndexedDB",
              "[Workbench](/workbench?scenario=incident)",
            ],
            [
              "[Review Desk](/workbench?scenario=desk)",
              "Reusable `Component.make` mounted twice as `Legal` and `Editorial`, namespaced `Legal/Approve` and `Editorial/Approve`, `DeepHistory`, and `State.done(this)` join.",
              "Live `SharedWorker` + IndexedDB",
              "[Workbench](/workbench?scenario=desk), [Deployment](/docs/deployment/overview)",
            ],
            [
              "[Lost Reply](/workbench?scenario=send)",
              "`PrimaryKey`-keyed `Submit` (`draft-A`), 10-minute `RetryDeadline`, and `DropReply` to `Failed` to `Retry` incrementing `attempt` under the same idempotency key.",
              "Live `SharedWorker` + IndexedDB",
              "[Workbench](/workbench?scenario=send), [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
            ],
            [
              "[Dynamic Inbox Watchers](/playground?example=recipes-01)",
              "`Watch.each` cancels removed key `a`, retains running ref `b`, starts `c`, and fences late results from `a` as `Stale`.",
              "Browser Simulator",
              "[Playground](/playground?example=recipes-01), [Recipes](/docs/recipes/overview)",
            ],
            [
              "[Nested Route Drafts](/docs/recipes/nested-routing)",
              "Route-scoped editor draft resets on `Back` while the durable `Ticket` stays `Assigned`.",
              "Browser Simulator",
              "[Nested Routing](/docs/recipes/nested-routing)",
            ],
            [
              "[Crash Recovery & Parking](/playground?example=recovery-readiness-01)",
              "Outbox deduplication across restarts, `listParked`, `redriveParked`, and `redriveOutbox`.",
              "Typechecked Node / SQL host source (downloadable)",
              "[Recovery Host](/playground?example=recovery-readiness-01), [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery), [Incidents & Parking](/docs/operations/incidents-and-parking)",
            ],
            [
              "[Live Fenced Migrations](/playground?example=migration-commit-01)",
              "Leaf-first fenced upgrades that reshape running charts while retaining active review deadlines.",
              "Typechecked Node / SQL host source (downloadable)",
              "[Migration Host](/playground?example=migration-commit-01), [Migrations](/docs/versioning-and-migrations/migrations)",
            ],
            [
              "[Browser Workbench Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench)",
              "Standalone Vite 8 app: `SharedWorker` + strict IndexedDB (`retention: 128`), Web Lock ownership, ELK layout worker, and per-tab simulation forks.",
              "Standalone browser app (Vite + `SharedWorker` + IndexedDB)",
              "[GitHub Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench), [Browser Engine Host](/playground?example=engines-03)",
            ],
            [
              "[Ticket Alchemy Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy)",
              "Standalone Node server (`ticket.sqlite`), constant-time bearer auth splitting member and inspector tokens, WebSocket `View` RPC, and Alchemy `local`, `docker` (PostgreSQL 18.4), `aws`, and `fly` targets.",
              "Standalone Node 24.12+ / SQLite / PostgreSQL + Alchemy",
              "[GitHub Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy), [Alchemy Host](/playground?example=alchemy-host), [Deployment](/docs/deployment/overview)",
            ],
          ],
        },
      ],
    },
    {
      id: "workbench-live",
      heading: "What runs live in your browser right now",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Opening [Workbench](/workbench) does not fake a backend. This site boots a real `BrowserStatechartEngine` inside a `SharedWorker` backed by IndexedDB, with four pre-seeded scenarios you can switch between, reset, scrub, and fork at any committed sequence number: [Incident](/workbench?scenario=incident), [Ticket](/workbench?scenario=ticket), [Desk](/workbench?scenario=desk), and [Lost Reply](/workbench?scenario=send).",
        },
        {
          _tag: "Paragraph",
          text: "Every manual command in the Workbench targets the live instance in IndexedDB even while you inspect an older step. Forking from a past row spins up an isolated in-memory `Simulator` branch so you can test an alternate decision without mutating the stored head.",
        },
      ],
    },
    {
      id: "starters",
      heading: "Clone and run the two standalone starters",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Both starters are pinned to Motive `0.1.3`, Effect `4.2.1`, TypeScript `7.0.2`, Node `24.12+`, and pnpm `12.25.1`. Copy the directory you want (including its `.gitignore`) outside the monorepo before installing.",
        },
        {
          _tag: "Paragraph",
          text: '[starters/browser-workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) runs `TicketChart` with a 15-minute `Review` timer mounted on `Ticket` (so `Pause` keeps the deadline) inside a `SharedWorker` (`src/worker.ts`) holding one Web Lock and writing to strict IndexedDB (`database: "ticket-workbench"`, `namespace: "tickets"`, `retention: 128`). Each tab (`src/app.ts`) mounts its own `@radiantops/motive-workbench` inspector showing up to 64 steps and supports `Fork Here` via `makeForkBridge`.',
        },
        {
          _tag: "Code",
          language: "bash",
          filename: "browser-workbench.sh",
          expand: true,
          code: "# Inside your copied starters/browser-workbench directory\npnpm install\npnpm run typecheck\npnpm run lint\npnpm run build\npnpm start\n# Open the printed localhost URL in two tabs of the same browser profile.\n# Try ?ticket=43 to inspect a second independent instance.",
        },
        {
          _tag: "Paragraph",
          text: "[starters/ticket-alchemy](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy) runs the same `TicketChart` with a projected `TicketSurface` (`banner` and `status` Views plus `Assign`, `Pause`, `Resume`, and `Resolve` sends) on Node with `./ticket.sqlite` (`src/server.ts`). Its policy (`src/policy.ts`) checks 64-character lowercase hex bearer tokens in constant time and refuses inspection if `INSPECT_TOKEN` coincides with `TICKET_TOKEN`. Keep `INSPECT_TOKEN` off member machines.",
        },
        {
          _tag: "Code",
          language: "bash",
          filename: "ticket-alchemy.sh",
          expand: true,
          code: '# Terminal 1: install, verify, and start the Node + SQLite host\npnpm install\npnpm run typecheck\npnpm run lint\nexport TICKET_TOKEN="$(openssl rand -hex 32)"\nexport INSPECT_TOKEN="$(openssl rand -hex 32)"\npnpm start\n\n# Terminal 2: verify readiness and assign to Sam (pass the same TICKET_TOKEN)\ncurl --fail http://127.0.0.1:3000/readyz\npnpm run client Sam\n\n# Terminal 3: reassign to Lee with the same TICKET_TOKEN; both shells print Live with Lee\npnpm run client Lee',
        },
        {
          _tag: "Paragraph",
          text: 'When you are ready to move past local SQLite, `starters/ticket-alchemy/alchemy.run.ts` exports four typed deployment targets around the exact same `app` descriptor: `targets.local()` (local process + SQLite via `pnpm exec alchemy dev`), `targets.docker()` (generated Node container + PostgreSQL 18.4 on volume `ticket-pg18`, the default export), `targets.aws("desk.example.org")` (ECS Fargate + RDS), and `targets.fly("unique-app-name")` (Fly service + Fly Postgres). Review `pnpm run plan` before `pnpm exec alchemy deploy`, and see [Infrastructure as Effects](/docs/deployment/overview) for secret handling, gateways, and read-only inspection.',
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Browser vs. server durability",
          text: "`starters/browser-workbench` persists only to your browser origin's IndexedDB; clearing site data or browser eviction deletes it, and it has no cross-device sync. `starters/ticket-alchemy` persists to `./ticket.sqlite` locally or PostgreSQL 18.4 in Docker, AWS, and Fly, and separates member RPC views from operator storage inspection.",
        },
      ],
    },
  ],
})
