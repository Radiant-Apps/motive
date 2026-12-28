import { Resource, Activity, Rules, State, Statechart, Query } from "@radiantops/motive"
import { Schema, Effect } from "effect"
import { SendChart, Send, Ready, Sending, Audit, Write, Deadline, Submission, Transcript, Inbox, Progress, Appending, write, RetryNow } from "@radiantops/motive-proof-cases/Send"
const rules = Rules.of<typeof Send>()
const wrong = () => ({ key: "k", evidence: { wrong: true } })
rules(Sending, ({ on }) => [on(RetryNow).acknowledge(Submission, wrong)])
