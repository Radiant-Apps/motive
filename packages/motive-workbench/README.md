# @radiantops/motive-workbench

Effect UI components for looking at a Motive state machine: an interactive diagram, a timeline, a state inspector and forms for sending events. The Workbench combines them, and lets you try events on a simulated copy without changing the real instance.

```sh
pnpm add @radiantops/motive-workbench @radiantops/motive-ui @radiantops/motive effect@4.2.1
```

This package uses the experimental `effect/ui` modules, which can change in any Effect release. It accepts exactly Effect 4.2.1.

## Draw a diagram

```ts
import type { Statechart } from "@radiantops/motive"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { ReadModel } from "@radiantops/motive-ui"
import { StatechartDiagram } from "@radiantops/motive-workbench/Diagram"
import { themeCss } from "@radiantops/motive-workbench/Theme"
import { Effect } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"

const draw = (chart: Statechart.AnyStatechart, host: HTMLElement) =>
  Effect.gen(function* () {
    document.head.append(Object.assign(document.createElement("style"), { textContent: themeCss }))
    const props = { model: ReadModel.projectStatechart(chart), layout: null }
    const page = yield* HtmlServer.renderToHtml(StatechartDiagram, props)
    host.innerHTML = page.html
    yield* HtmlHydrate.hydrateEffect(StatechartDiagram, props, host, page.state)
    return yield* Effect.never
  }).pipe(Effect.provide(LayoutElkjs.layer), Effect.scoped)
```

Install [`@radiantops/motive-layout-elkjs`](https://www.npmjs.com/package/@radiantops/motive-layout-elkjs) for this example, and give `host` a height. The diagram stays live until the Effect is interrupted. On a server, `renderToHtml` alone returns the states and transitions as a readable document.

## Use the whole Workbench

The [browser-workbench starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) connects the Workbench to a real instance with saved history, live updates and simulated forks. Start from it.

| Subpath     | Contents                                                              |
| ----------- | --------------------------------------------------------------------- |
| `Workbench` | The combined component and `bindWorkbenchChart`, which feeds it       |
| `Diagram`   | The diagram, its camera and an SVG renderer                           |
| `Scrubber`  | The timeline, and `makeForkBridge` for simulated copies               |
| `Inspector` | Details of a saved step and of a state                                |
| `Controls`  | Event forms built from your schemas, the list of sends, and shortcuts |
| `Theme`     | Light and dark colors, and contrast checks                            |
| `Contracts` | Types for the component props                                         |

Label each saved step with `ReadModel.inspectStepRow(target, row)` from `@radiantops/motive-ui` where you read it. The Workbench shows nothing from a history with a step that does not name its machine. Keep the `rules` of the step too. Without them, or if they are not those of `model`, the Workbench cannot say which rules and actions ran. It then names the work that caused the step only if the step still holds that work. It still shows the work that the step saved by name, such as a timer that was running.

The components show everything in the history you pass them. Check who may see an instance before you send its history to a browser.
