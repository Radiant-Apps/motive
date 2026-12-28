# Changelog

All notable changes to Motive are documented in this file.

## 0.1.1

### Runtime and tools

- State tags can no longer contain dots because dots separate segments in a state path. If you have persisted state with dotted tags, migrate those tags before upgrading.
- State machines skip repeated scans of unchanged keyed families when no rule handles a membership notification.
- Migrations preserve member identities when a later migration cancels work in a renamed family.
- In memory and in the browser, a single View read now waits up to 30 seconds by default for the requested position. Set `readAfterTimeoutMillis` to change the limit. Live subscriptions keep waiting.
- Browser and RPC clients omit event object fields whose value is `undefined`. View and RPC access checks grant access only when the Effect succeeds with `true` or no value.
- The Alchemy Node host checks the `Origin` header on WebSocket upgrades. By default it accepts `http://<Host>` and clients that omit the header. For TLS termination or a separate frontend, configure `allowedOrigins` or `MOTIVE_ALLOWED_ORIGINS`.
- After an ELK layout worker crashes, the next layout request starts a new worker.
- The CLI help now shows the installed command name, `motive-lint`.

### Documentation and releases

- Rewrote the npm package READMEs and moved detailed [browser](packages/motive-browser/OPERATIONS.md) and [Cluster](packages/motive-cluster/OPERATIONS.md) guidance into each package's `OPERATIONS.md`.
- [RELEASING.md](RELEASING.md) documents npm Trusted Publishing through GitHub Actions. Release checks now verify README sizes and relative links inside the packed archives.
- The documentation site now uses Alchemy v2 for deployment, publishes crawl metadata and keeps the social preview readable in square crops. The homepage and guides clarify when Activity results are durable, how to configure SQL runners and how to retry migrations.

## 0.1.0 (Initial Public Release)

First public release of Motive under the `@radiantops/motive*` scope on Effect v4 (`effect@4.2.1`).

### Core & Verification

- **`@radiantops/motive`**: Typed hierarchical, parallel, and history state machines with state-scoped data, compile-time typestate queries (`chart.at(...)`), Activities, durable timers, child machines, keyed families, Resources with fair scheduling and secret isolation, Views, deterministic Simulator, and bounded exhaustive `ModelCheck` with readable counterexample witnesses.
- **`@radiantops/motive-lint`**: Static chart analysis, Oxlint presets, and the `motive-lint` CLI.

### Durable Storage, Cluster & Transport

- **`@radiantops/motive-storage`**: SQLite and PostgreSQL 18.4 checkpoints, idempotency receipts, pending duties, schema migrations, and read-only inspection.
- **`@radiantops/motive-cluster`**: Durable Effect Cluster runners with epoch fencing, deadlines, crash recovery, and live tree migrations.
- **`@radiantops/motive-rpc`**: Typed View, inspection, and operator RPC groups and unary HTTP transport.
- **`@radiantops/motive-alchemy`**: Scoped durable Node host (`/node`, verified live on SQLite and PostgreSQL 18.4), browser-safe `/client`, Docker single-writer SQLite and two-replica PostgreSQL 18.4 deployment Layers (`/docker`, verified live including container replacement), local development host (`/local`), simulated-provider/socket proofs for Cloudflare gateway (`/cloudflare`) and E2B/Daytona/Modal sandboxes (`/sandbox`), plus typechecked and planned Layers for AWS Fargate + RDS (`/aws`), Fly.io (`/fly`), and Neon (`/neon`) (no live cloud deployments run in 0.1.0).

### Browser, UI & Developer Tooling

- **`@radiantops/motive-browser`**: Resident SharedWorker runtime, IndexedDB storage, Web Locks coordination, and multi-tab clients.
- **`@radiantops/motive-ui`**: Renderer-neutral inspection, diagram, layout, and Workbench contracts.
- **`@radiantops/motive-ui-effect`**: Effect UI bindings, shared reactive reads, SSR hydration, and test utilities.
- **`@radiantops/motive-layout-elkjs`**: Off-main-thread ELK diagram layout in a module worker.
- **`@radiantops/motive-workbench`**: Interactive diagram, timeline scrubber, state inspector, and simulation forks.
