import { Match, Schema } from "effect"

export const Review = Schema.TaggedUnion({
  PendingPending: {},
  PendingApproved: {},
  PendingRejected: {},
  ApprovedPending: {},
  ApprovedApproved: {},
  ApprovedRejected: {},
  RejectedPending: {},
  RejectedApproved: {},
  RejectedRejected: {},
})
const Paused = Schema.TaggedStruct("Paused", { saved: Review })
type Status = typeof Review.Type | typeof Paused.Type
const Command = Schema.TaggedUnion({
  ApproveLegal: {},
  RejectEditorial: {},
  Pause: {},
  Resume: {},
})

export function step(status: Status, command: typeof Command.Type): Status {
  return Match.value(command).pipe(
    Match.tag("ApproveLegal", () => {
      switch (status._tag) {
        case "PendingPending":
          return Review.cases.ApprovedPending.make({})
        case "PendingApproved":
          return Review.cases.ApprovedApproved.make({})
        case "PendingRejected":
          return Review.cases.ApprovedRejected.make({})
        default:
          return status
      }
    }),
    Match.tag("RejectEditorial", () => {
      switch (status._tag) {
        case "PendingPending":
          return Review.cases.PendingRejected.make({})
        case "ApprovedPending":
          return Review.cases.ApprovedRejected.make({})
        case "RejectedPending":
          return Review.cases.RejectedRejected.make({})
        default:
          return status
      }
    }),
    Match.tag("Pause", () =>
      status._tag === "Paused" ? status : Paused.make({ saved: status }),
    ),
    Match.tag("Resume", () => (status._tag === "Paused" ? status.saved : status)),
    Match.exhaustive,
  )
}
