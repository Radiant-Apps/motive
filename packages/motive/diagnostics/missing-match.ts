import { Rules } from "@radiantops/motive"
import { Dispatcher, Choosing, Open, Close } from "@radiantops/motive-proof-cases/Laws"
const rules = Rules.of<typeof Dispatcher>()
rules(Choosing, ({ on }) => [
  on([Open, Close], ({ match }) => match.tag("Open", then => then()).exhaustive()),
])
