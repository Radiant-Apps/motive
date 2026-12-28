# Changelog

All notable changes to Motive are documented in this file.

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
