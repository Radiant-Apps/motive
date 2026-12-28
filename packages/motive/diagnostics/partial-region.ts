import { Rules, Query } from "@radiantops/motive"
import { Board, Open, Closed, Dashboard, Left, Right, Idle, Only, Busy } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Board>()
rules(Closed, ({ on }) => [
  on(Open, Idle, [
    [Dashboard, () => ({ id: "1" })],
    [Left, () => ({ label: "left" })],
    [Idle, () => ({ count: 1 })],
    [Right, () => ({ label: "right" })],
  ]),
])
