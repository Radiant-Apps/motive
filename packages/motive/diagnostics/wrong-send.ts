import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
Write.of(({ send }) => Effect.gen(function* () {
  yield* send(Appending.make({ editId: "x" }))
  return { head: { append: "text", base: 3 } }
}))
