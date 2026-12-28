import { Activity, Rules } from "@radiantops/motive"
import { Schema } from "effect"
import { Ticket, Working, Paused } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const Check = Activity.make("Check", { success: Schema.Void, error: Schema.String })
rules(Working, ({ on }) => [on(Check.Error, Paused, ({ event }) => ({ reason: event.error })).escalate()])
