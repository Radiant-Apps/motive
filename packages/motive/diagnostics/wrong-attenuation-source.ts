import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
const rules = Rules.of<typeof Send>()
const Other = Resource.make("Other", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String, allows: () => true, narrows: () => false,
})
const impostor = Other.slot("Inbox")
rules(Sending, ({ spawn }) => [
  spawn(Audit, () => ({ key: "a" })).bind(Audit.Inbox, Submission).attenuate(impostor, "t/"),
])
