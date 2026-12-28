import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
Statechart.contract({
  name: "Bad", output: Schema.Never, error: Schema.Never,
  slots: [{ slot: Inbox, resources: [Submission.Input, Submission.Input] }],
})
