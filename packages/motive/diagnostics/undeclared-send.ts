import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
const Notify = Activity.make("Notify", { success: Schema.Never, sends: [Progress] })
const rules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = rules(this, ({ invoke }) => [invoke(Notify)])
}
Statechart.make(Host)
