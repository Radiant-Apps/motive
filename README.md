![Motive: Composable, durable state machines in TypeScript and Effect](packages/motive-site/assets/og-card.png)

# Motive

**Composable, durable state machines in TypeScript and Effect.**

In Motive, each state owns its typed data, its background work, and the views clients subscribe to. Invalid state reads, missing transition data, and unhandled outcomes fail at compile time. Run the exact same machine in memory, in a browser SharedWorker backed by IndexedDB, or across Effect Cluster runners backed by SQLite or PostgreSQL.

**[Documentation](https://motive.radiantops.com)** · **[Interactive Playground](https://motive.radiantops.com/playground)** · **[Live Workbench](https://motive.radiantops.com/workbench)** · **[Motive vs. Effect & XState](https://motive.radiantops.com/docs/understand/honest-comparison/)**

```sh
pnpm add @radiantops/motive effect
```

## Why Motive

- **States own their data.** Put `assignee` on `Assigned`, not as `assignee?: string` on a shared bag. Queries prove which states are active at compile time; reading `Assigned` from `Unassigned` or `Paused` is a TypeScript error.
- **States own their work.** Timers, async Activities, child machines, and fair-queued Resource leases start on entry, cancel automatically on exit, and recover with their original deadlines and idempotency keys after a crash.
- **One machine, three runtimes.** Swap one Effect `Layer` to run in memory (tests & UI), in a resident browser SharedWorker (offline multi-tab apps), or on Effect Cluster (atomic SQL checkpoints, outbox delivery, and shard takeover).
- **Inspect and verify before shipping.** Explore reachable interleavings with `ModelCheck`, step through virtual time in `Simulator`, and inspect or fork live timelines in the embedded Workbench.

## Assign a ticket

Install `@radiantops/motive@0.1.3` and `effect@4.2.1` in an ESM project. Save this as `ticket.ts` and run `node ticket.ts` with Node 24.12 or later.

```ts
import { Query, Rules, State, Statechart, StatechartEngine, States, View } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Unassigned, Assigned])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {}

const chart = Statechart.make(Ticket, { accepts: [Assign] })
const owner = chart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
const surface = View.make(chart)
  .withView("owner", owner, { schema: Schema.NonEmptyString, error: Schema.Never })
  .withSend(Assign)

const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
const assign = Effect.gen(function* () {
  const ticket = (yield* chart.client)(Statechart.id("42"))
  yield* ticket.start()
  const client = yield* View.client(surface, "42")
  const receipt = yield* client.send.Assign({ assignee: "Sam" })
  const value = yield* client.read("owner", { after: receipt.position })
  return Option.getOrThrow(value)
})

console.log(await Effect.runPromise(assign.pipe(Effect.provide(live))))
```

This prints `Sam`. `Ticket` declares its children in order, so `Unassigned` is active at birth. `Rules.of` gives every state the machine's topology so TypeScript checks state reads and transition targets locally. `Statechart.make` validates the whole machine before returning it. For optional checks such as finding listeners with no sender, use [`@radiantops/motive-lint`](packages/motive-lint/README.md).

Try changing `chart.at(Assigned)` to `chart.at(Unassigned)` while keeping `(yield* Assigned).assignee`: TypeScript rejects the read at `select` because `Assigned` is not active there. Use `Query.option(Assigned)` whenever a state might be absent.

`accepts` chooses which commands are public (omit it for internal-only events). `View.make` defines the narrow read/write surface exposed to clients, and `after: receipt.position` guarantees causal reads across handles and transports.

## Starters

Both starters are standalone templates pinned to Motive `0.1.3`:

- **[Ticket over WebSocket](starters/ticket-alchemy/README.md):** Adds pause, deep history, and resolution on a durable SQLite server with authenticated WebSocket RPC clients and interchangeable Alchemy deployment layers for local, Docker, AWS, and Fly.
- **[Browser Workbench](starters/browser-workbench/README.md):** Shares one durable ticket across two browser tabs in a SharedWorker backed by IndexedDB, with an embedded diagram, timeline inspector, and simulation forks.

## Packages

Eleven published packages under `@radiantops/`:

| Package                                                                     | Responsibility                                                                                                    |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [`@radiantops/motive`](packages/motive/README.md)                           | State machines, typestate queries, `ModelCheck`, Resources, Views, Simulator, memory engine, and driver contracts |
| [`@radiantops/motive-storage`](packages/motive-storage/README.md)           | SQL checkpoints, receipts, duties, migrations, and read-only inspection                                           |
| [`@radiantops/motive-cluster`](packages/motive-cluster/README.md)           | Durable Effect Cluster runners, fencing, deadlines, and recovery                                                  |
| [`@radiantops/motive-rpc`](packages/motive-rpc/README.md)                   | View, inspection, and operator RPC groups and unary HTTP                                                          |
| [`@radiantops/motive-browser`](packages/motive-browser/README.md)           | Resident SharedWorker, IndexedDB storage, and tab clients                                                         |
| [`@radiantops/motive-ui-effect`](packages/motive-ui-effect/README.md)       | Effect UI components, shared reads, hydration, and tests                                                          |
| [`@radiantops/motive-ui`](packages/motive-ui/README.md)                     | Renderer-neutral inspection, diagram, layout, and Workbench contracts                                             |
| [`@radiantops/motive-layout-elkjs`](packages/motive-layout-elkjs/README.md) | ELK layout in a module worker                                                                                     |
| [`@radiantops/motive-workbench`](packages/motive-workbench/README.md)       | Interactive diagram, timeline, inspector, and simulation forks                                                    |
| [`@radiantops/motive-lint`](packages/motive-lint/README.md)                 | Style and advisory checks, Oxlint presets, and the `motive-lint` CLI                                              |
| [`@radiantops/motive-alchemy`](packages/motive-alchemy/README.md)           | Infrastructure as Effects deployment Layers, scoped Node host, and browser-safe `/client`                         |

This repository also contains the private documentation website in [`packages/motive-site`](packages/motive-site/) (not published to npm).

### Effect peer dependency ranges

All published packages declare `effect` as a peer dependency following [Effect's stability tiers](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md#unstable-module-system). Install one `effect` version matching every Motive package you use:

| Packages                                                                              | `effect` range  | Reason                                                 |
| ------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------ |
| `motive`, `motive-browser`, `motive-ui`, `motive-layout-elkjs`                        | `^4.2.1`        | Uses only stable Effect APIs.                          |
| `motive-storage`, `motive-cluster`, `motive-rpc`, `motive-lint`, and `motive-alchemy` | `~4.2.1`        | Uses unstable SQL, Cluster, RPC, HTTP, or CLI modules. |
| `motive-ui-effect` and `motive-workbench`                                             | exactly `4.2.1` | Uses experimental `effect/ui`.                         |

`motive-storage` and `motive-lint` depend on exact versions of Effect's database and platform packages; match those versions if you install them directly. `motive-cluster` also reads Effect Cluster's lock table and adds a deadline index to its message table, so validate new Effect patch releases against your test cluster before rolling them out.

## Deeper reading

- [Architecture](ARCHITECTURE.md): driver protocol, compatibility, authority, persistence, and roadmap.
- Fixtures: [branded states](packages/motive/fixtures/TwoWaitings.ts), [component placement](packages/motive/fixtures/Desk.ts), [durable Send](packages/motive/fixtures/Send.ts), and [recursive contracts](packages/motive/fixtures/PlannerExecutor.ts).

## Verify the workspace

Run from the repository root with Node 24.12+ and pnpm 12.25.1:

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run verify:release
pnpm run alchemy:pack
pnpm run alchemy:falsify
```

`check` builds declarations, typechecks with Effect diagnostics, runs type-aware Oxlint, checks formatting, and runs Vitest. `verify:release` validates packed tarballs with publint and Are the Types Wrong, audits browser imports, runs `motive-lint`, exercises both packed starters, and scans tracked files for release hygiene. Set `ARTIFACTS` and `PROOF_DIR` outside the workspace to retain proof outputs.

| Purpose                  | Commands                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core and diagnostics     | `pnpm run proof`, `pnpm run falsify`, `pnpm run core:migration-falsify`                                                                                                                                                                                                                                                                    |
| Deterministic simulation | `pnpm run dst` (set `MOTIVE_SEED`, `MOTIVE_SEEDS`, and `MOTIVE_STEPS` to replay a range).                                                                                                                                                                                                                                                  |
| Package checks           | `pnpm run <name>:pack` and `pnpm run <name>:falsify` for `cluster`, `rpc`, `browser`, `ui`, `ui-effect`, `elk`, `lint`, or `alchemy`.                                                                                                                                                                                                      |
| Cluster proofs           | Run `pnpm run cluster:compile` before `cluster:scale`, `cluster:crash`, `cluster:timely`, or `cluster:handoff`. Use `pnpm run cluster:migration-falsify` for migration controls.                                                                                                                                                           |
| Browser checks           | Install Chromium (`npx playwright install chromium` or set `MOTIVE_CHROME_BIN`), build the site (`pnpm --filter @radiantops/motive-site run build:site`), then run `pnpm run browser:chromium`, `elk:chromium`, `diagram:chromium`, `workbench:chromium`, and `site:chromium` (or a single suite like `pnpm run site:chromium workbench`). |
| Performance              | Run `pnpm run scale` and `pnpm run benchmark` separately on an idle machine.                                                                                                                                                                                                                                                               |

The default suite uses SQLite. The PostgreSQL suite, `cluster:timely`, `cluster:handoff`, and full Cluster falsification require a disposable PostgreSQL 18.4 server (`MOTIVE_DISPOSABLE=1`, `PGHOST=127.0.0.1`, `PGDATABASE=postgres`, `PGPASSWORD`, and a dedicated `PGPORT` above 1024 other than 5432). See [CI](.github/workflows/ci.yml) for the full matrix.

## Contributing & Security

RadiantOps maintains Motive. Small, self-contained fixes are welcome as pull requests, including typos, documentation clarifications, and clear bug fixes with a focused test. For a feature, API change, or refactor, [open or join an issue](https://github.com/Radiant-Apps/motive/issues) first to agree on design and scope before writing code.

See [CONTRIBUTING.md](CONTRIBUTING.md) for testing and AI disclosure guidelines. [Report security vulnerabilities privately](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
