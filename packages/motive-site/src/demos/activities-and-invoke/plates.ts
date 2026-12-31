import type { Explorable } from "../../contracts.js"
import { ActivityBoundaryCutaway } from "./ActivityBoundaryCutaway.js"
import { CodeScanPlate } from "./CodeScanPlate.js"

export const codeScanPlate: Explorable = {
  _tag: "Explorable",
  title: "One CodeScan, with RunScan armed inside Scanning",
  outcome:
    "A live `CodeScan` runs in the browser. `Start` enters `Scanning`, seats `checked` at `0`, and arms the `RunScan` pod. `FileChecked` sends progress back into `Scanning` without restarting `RunScan`. `Done` rolls into `Reviewed` with `findings`; `Error` moves to `Failed` with `reason`. `Cancel` exits `Scanning`, interrupts `RunScan`, and leaves a retired run whose `Late Done` answer is refused as `Stale`.",
  render: (h, key) => CodeScanPlate(h, { key, props: { title: codeScanPlate.title } }),
}

export const activityBoundaryCutaway: Explorable = {
  _tag: "Explorable",
  title: "Pure decision commit on the left, Effect Layer execution on the right",
  outcome:
    "The `Snapshot` at `#2` holds `Scanning`, `prId`, `sha`, and the committed arming identity. Across the glass, the `Effect Layer` runs `RunScan` with a stable `idempotencyKey`, sends progress back through `send`, and reports back on `Done`, `Error`, or `Defect`.",
  render: (h, key) =>
    ActivityBoundaryCutaway(h, {
      key,
      props: { label: activityBoundaryCutaway.outcome.replaceAll("`", "") },
    }),
}
