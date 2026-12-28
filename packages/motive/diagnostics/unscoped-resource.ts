import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
const rules = Rules.of<typeof Send>()
rules(Sending, ({ spawn }) => [
  spawn(Audit, () => ({ key: "a" })).bind(Audit.Inbox, Submission)
    .attenuate(Audit.Inbox, { prefix: "a/" }).attenuate(Transcript, () => "a"),
])
