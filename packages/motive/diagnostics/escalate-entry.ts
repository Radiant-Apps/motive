import { Activity, Rules } from "@radiantops/motive"
import { Schema } from "effect"
import { Ticket, Working } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const Check = Activity.make("Check", { success: Schema.Void, error: Schema.String })
rules(Working, ({ on, entry }) => [on(Check.Done), entry().escalate()])
