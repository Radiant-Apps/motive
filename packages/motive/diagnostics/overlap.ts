import { Rules, Query } from "@radiantops/motive"
import { Board, Open, Closed, Dashboard, Left, Right, Idle, Only, Busy } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Board>()
rules(Idle, ({ on }) => [on(Open, [Busy, Idle])])
