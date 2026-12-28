import { Activity, Rules } from "@radiantops/motive"
import { Schema } from "effect"
import { Ticket, Unassigned, Pause, owner, ticketId } from "@radiantops/motive-proof-cases/Ticket"
const rules = Rules.of<typeof Ticket>()
const Reminders = Activity.make("Reminder", { success: Schema.Void }).each("Reminders")
rules(Unassigned, ({ on }) => [on(Pause).restart(Reminders, owner)])
