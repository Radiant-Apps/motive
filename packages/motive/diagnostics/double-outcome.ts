import { Rules, State } from "@radiantops/motive"
import { Desk, Reviewing, Legal, Editorial, Published } from "@radiantops/motive-proof-cases/Desk"
const rules = Rules.of<typeof Desk>()
rules(Reviewing, ({ on }) => [
  on(State.done(Reviewing), ({ match }) => match.when([[Legal, Legal.Approved], [Legal, Legal.Approved]], then => then()).orElse()),
])
