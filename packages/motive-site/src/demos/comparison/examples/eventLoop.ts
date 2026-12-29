import { Effect, Schema } from "effect"
import { DurableDeferred, Workflow } from "effect/workflow"

export const Command = Schema.TaggedUnion({
  Assign: { assignee: Schema.NonEmptyString },
  Pause: { reason: Schema.NonEmptyString },
  Resume: {},
  Resolve: { summary: Schema.NonEmptyString },
})
export const Ticket = Workflow.make("Ticket", {
  payload: { id: Schema.String },
  idempotencyKey: ({ id }) => id,
  success: Schema.String,
})

export const waitFor = (n: number) =>
  DurableDeferred.make("ticket-cmd-" + n, { success: Command })

export const ticketLoop = Ticket.toLayer(() =>
  Effect.gen(function* () {
    let assignee: string | undefined
    let paused = false
    for (let n = 1; ; n++) {
      const command = yield* DurableDeferred.await(waitFor(n))
      switch (command._tag) {
        case "Assign":
          if (!paused) assignee = command.assignee
          break
        case "Pause":
          paused = true
          break
        case "Resume":
          paused = false
          break
        case "Resolve":
          if (!paused && assignee) return command.summary
          break
      }
    }
  }),
)
