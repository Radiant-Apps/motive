import type { Explorable } from "../../contracts.js"
import { PositionPlate } from "./PositionPlate.js"
import { RolloutTwinPlate } from "./RolloutTwinPlate.js"

export const rolloutTwinPlate: Explorable = {
  _tag: "Explorable",
  title: "One definition, two live Rollout instances",
  outcome:
    'One `RolloutChart` definition is registered on a single in-memory engine running in the browser. `Statechart.id("web")` starts at `v2.4.0` (`10%`, `#1`), patches `percent` to `50%` (`#2`), and promotes to `Promoted` (`#3`). Beside it, `Statechart.id("api")` starts independently at `v1.9.2` (`10%`, `#1`), shifts to `25%` (`#2`), and halts with `"5xx spike"` (`#3`). Neither instance touches the other\'s fields or sequence number.',
  render: (h, key) => RolloutTwinPlate(h, { key, props: { title: rolloutTwinPlate.title } }),
}

export const positionPlate: Explorable = {
  _tag: "Explorable",
  title: "How sequence numbers move and how a run ends",
  outcome:
    "A live `Rollout` instance commits birth at `#1` and `SetTraffic({ percent: 50 })` at `#2`. A guarded refusal (`percent: 25`) and a malformed command (`percent: 150`) bounce off `#2` without advancing `seq`. `Promote` commits `#3` and ends the run with status `Done`. Below the rail, the six `Snapshot` statuses separate `Running` from the five terminal endings.",
  render: (h, key) =>
    PositionPlate(h, { key, props: { label: positionPlate.outcome.replaceAll("`", "") } }),
}
