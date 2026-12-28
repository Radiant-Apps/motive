# Working on Motive

Motive is a durable-first TypeScript statechart library built on Effect. Read [README.md](README.md) and [ARCHITECTURE.md](ARCHITECTURE.md) before changing package contracts, engine protocols, or deployment adapters.

## Workspace layout

- `packages/motive` — Core statecharts, typestate queries, Resources, Views, Simulator, memory engine, and driver contracts (`@radiantops/motive`)
- `packages/motive-storage` — SQLite and PostgreSQL 18.4 checkpoints, receipts, duties, migrations, and read-only inspection (`@radiantops/motive-storage`)
- `packages/motive-cluster` — Durable Effect Cluster runners, fencing, deadlines, and recovery (`@radiantops/motive-cluster`)
- `packages/motive-rpc` — View, inspection, and operator RPC groups and unary HTTP (`@radiantops/motive-rpc`)
- `packages/motive-browser` — Resident SharedWorker, IndexedDB storage, and browser tab clients (`@radiantops/motive-browser`)
- `packages/motive-ui` — Renderer-neutral inspection, diagram, layout, and Workbench contracts (`@radiantops/motive-ui`)
- `packages/motive-ui-effect` — Effect UI components, shared reads, and hydration (`@radiantops/motive-ui-effect`)
- `packages/motive-layout-elkjs` — ELK layout in a module worker (`@radiantops/motive-layout-elkjs`)
- `packages/motive-workbench` — Interactive diagram, timeline, inspector, and simulation forks (`@radiantops/motive-workbench`)
- `packages/motive-lint` — Chart style analyzer, Oxlint presets, and `motive-lint` CLI (`@radiantops/motive-lint`)
- `packages/motive-alchemy` — Infrastructure as Effects deployment Layers, scoped Node host, and browser-safe `/client` (`@radiantops/motive-alchemy`)
- `packages/motive-site` — Documentation website, interactive Playground, and embedded Workbench (`@radiantops/motive-site`)
- `starters/ticket-alchemy` & `starters/browser-workbench` — Standalone starters pinned to `0.1.0`

## Verification commands

Use Node `26.15.1` (or Node `24.12+`) and pnpm `12.25.1` (pinned in `mise.toml` and `package.json`):

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run verify:release
pnpm run alchemy:pack
pnpm run alchemy:falsify
```

`pnpm run check` runs `build`, `typecheck` (`effect-tsgo`), `lint` (`oxlint --type-aware --deny-warnings`), `format:check` (`oxfmt --check`), and `test` (Vitest). Keep zero TypeScript errors, zero lint warnings, zero format diffs, and zero `motive-lint` violations.

## Engineering invariants

- Keep browser-facing modules and browser-safe subpaths free of `node:*` imports.
- Never persist raw secret material in deployment state; require external secret/vault bindings and keep gateway credentials out of browser JavaScript.
- Keep `pnpm run verify:release` (publint, Are the Types Wrong, browser audit, `motive-lint`, starter proofs, and hygiene scan across all tracked files) passing before publishing or cutting a release.
