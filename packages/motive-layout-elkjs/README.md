# @radiantops/motive-layout-elkjs

Positions Motive diagrams with [ELK](https://eclipse.dev/elk/) in a module worker, so layout does not block the page. It implements the `Layout` service from `@radiantops/motive-ui`.

```sh
pnpm add @radiantops/motive-layout-elkjs @radiantops/motive-ui @radiantops/motive effect
```

```ts
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { Layout } from "@radiantops/motive-ui"
import { Effect } from "effect"

export const layout = (request: Layout.LayoutRequest) =>
  Effect.gen(function* () {
    const service = yield* Layout.Layout
    return yield* service.layout(request)
  }).pipe(Effect.provide(LayoutElkjs.layer))
```

Provide `LayoutElkjs.layer` once and keep it alive for the page. The layer starts the worker and stops it when its scope closes. A worker crash fails pending requests with `LayoutUnavailable`. The next layout request starts a fresh worker. A custom `workerFactory` must return a new port each time. The [Workbench](https://www.npmjs.com/package/@radiantops/motive-workbench) uses the same service for its diagram.

Your bundler must support `new Worker(new URL(...), { type: "module" })`. Vite does. Without a browser `Worker` a request fails with `LayoutUnavailable`. Use `LayoutElkjs.layerWith({ workerFactory })` to supply a worker on another host, and `requestTimeoutMs` to change the 30 second limit.

The package includes ELK.js under the Eclipse Public License 2.0. See `THIRD_PARTY_NOTICES.txt` and the `licenses` directory in the package.
