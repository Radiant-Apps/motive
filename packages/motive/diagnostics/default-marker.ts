import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
const body = Submission.Input.pipe(Schema.withConstructorDefault(Effect.succeed({ text: "no claim" })))
Activity.make("Defaulted", { input: Schema.Struct({ body }), success: Schema.Void })
