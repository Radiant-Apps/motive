import { Rules, Query } from "@radiantops/motive"
import { Board, Open, Closed, Dashboard, Left, Right, Idle, Only, Busy } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Board>()
declare const flag: boolean
const partial = [[Dashboard, () => ({ id: "1" })], [Left, () => ({ label: "l" })],
  [Idle, () => ({ count: 1 })], [Right, () => ({ label: "r" })]] as const
const complete = [...partial, [Only, () => ({ ok: true })]] as const
const chosen = flag ? complete : partial
rules(Closed, ({ on }) => [on(Open, Idle, chosen)])
