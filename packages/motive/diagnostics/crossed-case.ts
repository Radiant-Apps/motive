import type { Rules } from "@radiantops/motive"
import { Open, Close } from "@radiantops/motive-proof-cases/Laws"
const mixed: Rules.Cases<typeof Open | typeof Close> = ["Open", Open, Close.make({ code: 1 })]
