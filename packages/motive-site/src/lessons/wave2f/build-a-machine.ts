import { finder } from "../../demos/ExampleGalleryExplorable.js"
import { defineLesson } from "../authoring.js"

export const gallery = defineLesson({
  id: "recipes/build-a-machine",
  examplePrefix: "build-a-machine",
  title: "Example Gallery",
  pageLayout: "hub",
  deck: "Explore Motive patterns in nine interactive previews. The curated directory covers 15 examples, including Playground highlights, live Workbench scenarios and both standalone starters.",
  summary: "Try Motive charts in memory, open a live scenario or run a standalone browser or Node starter.",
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
      heading: "Featured interactive previews (9)",
      blocks: [finder],
    },
    {
      id: "runtimes",
      heading: "How each runtime executes",
      blocks: [
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Playground.",
              detail:
                "The default in-memory engine loses instance state on reload. Select IndexedDB to keep the instance across reloads. In the Simulator, time is virtual and you supply Activity outcomes. You can typecheck and download host programs such as the [Alchemy host](/playground?example=alchemy-host) to run in Node.",
            },
            {
              lead: "Workbench.",
              detail:
                "Open [Incident](/workbench?scenario=incident), [Ticket](/workbench?scenario=ticket), [Desk](/workbench?scenario=desk) or [Lost Reply](/workbench?scenario=send). A SharedWorker stores the live instance in IndexedDB and shares it across tabs. Commands in the live panel target the live head even when you inspect an older step. Fork a retained step within the 256-step window to try commands in memory. Commands in the fork leave the live head unchanged.",
            },
            {
              lead: "Standalone starters.",
              detail:
                "Browser Workbench runs a SharedWorker on your own origin. Ticket Alchemy runs a Node server with SQLite or PostgreSQL and exposes selected Views and commands over WebSocket RPC. The previews above simulate just the charts in memory.",
            },
          ],
        },
      ],
    },
    {
      id: "footprint",
      heading: "Curated example directory (15)",
      blocks: [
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
              "[Recovery Readiness](/playground?example=recovery-readiness-01)",
              "The successor reaches recovery readiness with a receipt still pending. The guides cover outbox deduplication and parking operations.",
              "Node + SQLite (downloadable source)",
              "[Recovery Host](/playground?example=recovery-readiness-01), [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery), [Incidents & Parking](/docs/operations/incidents-and-parking)",
            ],
            [
              "[Account Migration](/playground?example=migration-commit-01)",
              "The program upgrades one `Account` and retains its review deadline. The migration guide covers leaf-first tree migration.",
              "Node + SQLite (downloadable source)",
              "[Migration Host](/playground?example=migration-commit-01), [Migrations](/docs/versioning-and-migrations/migrations)",
            ],
            [
              "[Browser Workbench Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench)",
              "Two tabs share a ticket and its review deadline through IndexedDB. Each tab can fork the ticket independently.",
              "Standalone browser app (Vite + `SharedWorker` + IndexedDB)",
              "[GitHub Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench), [Browser Engine Host](/playground?example=engines-03)",
            ],
            [
              "[Ticket Alchemy Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy)",
              "Members can observe ticket Views over WebSocket RPC. Storage inspection requires a separate bearer token.",
              "Standalone Node 24.12+ / SQLite / PostgreSQL + Alchemy",
              "[GitHub Starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy), [Alchemy Host](/playground?example=alchemy-host), [Deployment](/docs/deployment/overview)",
            ],
          ],
        },
      ],
    },
    {
      id: "starters",
      heading: "Clone and run the two standalone starters",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Both starters model a Ticket workflow with `DeepHistory`. They pin Motive 0.1.3, Effect 4.2.1, TypeScript 7.0.2 and pnpm 12.25.1. Use Node 24.12+ and copy the starter directory, including its .gitignore, outside the monorepo before installing.",
        },
        {
          _tag: "Paragraph",
          text: "[Browser Workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) mounts a 15-minute `Review` timer on Ticket. Pausing the nested Working state leaves that deadline in place. The SharedWorker writes to IndexedDB on this origin. Clearing site data or browser eviction removes those records.",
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
          text: "[Ticket Alchemy](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy) adds two View projections, banner and status, and exposes them over WebSocket RPC. Run the server locally with SQLite. Give both clients the same member token and keep the inspection token on the server.",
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
          text: "Choose a deployment target in `alchemy.run.ts` and review `pnpm run plan` before deploying. See [Infrastructure as Effects](/docs/deployment/overview) for gateway and secret configuration.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "Local", detail: "runs Node with SQLite in ticket.sqlite." },
            {
              lead: "Docker",
              detail:
                "is the default. It runs a Node container with PostgreSQL 18.4 on a persistent volume.",
            },
            { lead: "AWS", detail: "runs ECS Fargate with PostgreSQL 18.4 on RDS." },
            { lead: "Fly", detail: "runs a Fly service with Fly Postgres pinned to major version 18." },
          ],
        },
      ],
    },
  ],
})
