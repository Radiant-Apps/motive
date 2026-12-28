# Motive 0.1.0

Motive is a typed, durable-first state machine library for Effect. Each state owns the data its transitions read, the background work it runs, and the views clients subscribe to. Run the same machine in memory, in a browser SharedWorker backed by IndexedDB, or on Effect Cluster with SQLite or PostgreSQL. Use `ModelCheck` to check invariants up to your search bound.

Documentation, interactive Playground, and live Workbench: **[motive.radiantops.com](https://motive.radiantops.com)**

[Comparing Motive, Effect & XState](https://motive.radiantops.com/docs/understand/honest-comparison/)

The browser engine in 0.1.0 uses IndexedDB. Custom `BrowserStore` implementations and browser SQLite/OPFS are deferred until after 0.1.0.

## Assign a ticket

Install `@radiantops/motive@0.1.0` and `effect@4.2.1` in an ESM project. Save this as `ticket.ts` and run `node ticket.ts` with Node 24.12 or later.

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

This prints `Sam`. `Ticket` lists its children in order, so `Unassigned` is active at birth. `Rules.of` gives each state's rules the topology to check their reads and targets at compile time. Only `Assigned` owns `assignee`, so the `owner` view is absent until that state is active.

`accepts` declares which commands may enter the machine. Omit it and there are no public commands. `View.make` selects what a particular client can read and send. The receipt identifies the commit, and an `after` read waits for that position or a newer one on the same ticket.

## Starters

- [Ticket over WebSocket](starters/ticket-alchemy/README.md) adds pause, history, and resolution. Start a standalone SQLite server, connect a typed client, then use a Platform App and interchangeable Host and Database Layers to plan local, Docker, AWS, or Fly deployments.
- [Browser Workbench](starters/browser-workbench/README.md) shares one durable ticket across two tabs. Inspect a retained step, fork a simulation, and compare it with the live assignment.

Copy either starter out of the workspace for a standalone project. Both pin Motive 0.1.0. The release check installs them against freshly packed archives before publication.

## Packages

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
| [`@radiantops/motive-lint`](packages/motive-lint/README.md)                 | Chart analysis, Oxlint presets, and the `motive-lint` CLI                                                         |
| [`@radiantops/motive-alchemy`](packages/motive-alchemy/README.md)           | Deployment Layers, scoped Node host, and browser-safe `/client`                                                   |
| [`@radiantops/motive-site`](packages/motive-site/)                          | Documentation website, interactive Playground, and embedded Workbench                                             |

### Effect versions

`effect` is a peer dependency of every package. Install one version for the whole application, inside the range of every Motive package you use. The range each one accepts follows [Effect's stability rules](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md#unstable-module-system). Unstable modules can break in a minor release, and experimental ones in any release.

| Packages                                                                              | Effect          | Reason                                                                                |
| ------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| `motive`, `motive-browser`, `motive-ui`, `motive-layout-elkjs`                        | `^4.2.1`        | They use only stable APIs.                                                            |
| `motive-storage`, `motive-cluster`, `motive-rpc`, `motive-lint`, and `motive-alchemy` | `~4.2.1`        | They use the unstable SQL, Cluster, RPC, HTTP and CLI modules.                        |
| `motive-ui-effect` and `motive-workbench`                                             | exactly `4.2.1` | They use the experimental `effect/ui`, which renamed exports between 4.2.0 and 4.2.1. |

With a version outside a range, npm normally stops with `ERESOLVE`, and pnpm installs it and prints a warning. Run `npm ls effect` or `pnpm peers check` to find the package that disagrees. `motive-storage` and `motive-lint` bring exact versions of the Effect database and platform packages. If you also install one of those yourself, use the same version so that your application does not load two.

`motive-cluster` also reads Effect Cluster's lock table and adds an index to its message table. Those tables are not a public API, so test a new Effect patch release before you deploy it to a cluster.

See [Architecture](ARCHITECTURE.md) for the driver protocol, compatibility, authority, persistence, and roadmap. Explore [branded states](packages/motive/fixtures/TwoWaitings.ts), [component placement](packages/motive/fixtures/Desk.ts), [durable Send](packages/motive/fixtures/Send.ts), and [recursive contracts](packages/motive/fixtures/PlannerExecutor.ts).

## Verify the workspace

Run from this directory with Node 24.12 or later and pnpm 12.25.1.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run verify:release
pnpm run alchemy:pack
pnpm run alchemy:falsify
```

`check` builds declarations, typechecks with Effect diagnostics, runs type-aware Oxlint, checks formatting, and runs Vitest. After a build, `verify:release` checks the public tarballs with publint and Are the Types Wrong, audits browser imports, runs chart lint on packages and starters, exercises both packed starters, and scans release files for hygiene issues. The Alchemy checks exercise exporter and consumer projects and verify that planted regressions are caught. Set `ARTIFACTS` and `PROOF_DIR` to fresh output directories outside the workspace to retain evidence. Use separate destinations for runs that write reports with the same names.

| Purpose                  | Commands                                                                                                                                                                                                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core and diagnostics     | `pnpm run proof`, `pnpm run falsify`, `pnpm run core:migration-falsify`                                                                                                                                                                                                                                                                               |
| Deterministic simulation | `pnpm run dst`. Set `MOTIVE_SEED`, `MOTIVE_SEEDS`, and `MOTIVE_STEPS` to replay a range.                                                                                                                                                                                                                                                              |
| Package checks           | Use `pnpm run <name>:pack` or `pnpm run <name>:falsify` with `cluster`, `rpc`, `browser`, `ui`, `ui-effect`, `elk`, `lint`, or `alchemy`. `ui` checks the renderer-neutral package.                                                                                                                                                                   |
| Cluster proofs           | Run `pnpm run cluster:compile` before `cluster:scale`, `cluster:crash`, `cluster:timely`, or `cluster:handoff`. Use `pnpm run cluster:migration-falsify` for migration controls.                                                                                                                                                                      |
| Browser checks           | Install Chromium with `npx playwright install chromium` or set `MOTIVE_CHROME_BIN`. Run `pnpm run browser:chromium`, `elk:chromium`, `diagram:chromium`, `workbench:chromium`, and `site:chromium` with the same `pnpm run` prefix. `site:chromium` runs its parts side by side. Name one, as in `pnpm run site:chromium workbench`, to run it alone. |
| Performance              | Run `pnpm run scale` and `pnpm run benchmark` separately on an otherwise idle machine.                                                                                                                                                                                                                                                                |

The default suite uses SQLite. The PostgreSQL suite, `cluster:timely`, `cluster:handoff`, and the full Cluster falsification run require a disposable PostgreSQL 18.4 server. Set `MOTIVE_DISPOSABLE=1`, `PGHOST=127.0.0.1`, `PGDATABASE=postgres`, `PGPASSWORD`, and a dedicated `PGPORT` above 1024 other than 5432. Use an isolated database for each run. [CI](.github/workflows/ci.yml) includes the PostgreSQL service and the separate Docker replacement test.

## Contributing & Security

Motive is maintained by RadiantOps. Bug reports and minimal reproductions are always welcome in GitHub Issues. Pull requests follow an issue-first, maintainer-vouched workflow; see [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR, and [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## License

MIT. See [LICENSE](LICENSE).
