import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ApproveLegal = Schema.TaggedStruct("ApproveLegal", {})
export const RejectEditorial = Schema.TaggedStruct("RejectEditorial", {})
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
const rules = Rules.of<typeof Review>()

class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Reviewing, Paused])
}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial, LastReview])
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [LegalPending, LegalApproved, LegalRejected])
}
class LegalPending extends State.Atomic<LegalPending>()("LegalPending") {
  static rules = rules(this, ({ on }) => [on(ApproveLegal, LegalApproved)])
}
class LegalApproved extends State.Atomic<LegalApproved>()("LegalApproved") {}
class LegalRejected extends State.Atomic<LegalRejected>()("LegalRejected") {}
class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [
    EditorialPending,
    EditorialApproved,
    EditorialRejected,
  ])
}
class EditorialPending extends State.Atomic<EditorialPending>()("EditorialPending") {
  static rules = rules(this, ({ on }) => [on(RejectEditorial, EditorialRejected)])
}
class EditorialApproved extends State.Atomic<EditorialApproved>()(
  "EditorialApproved",
) {}
class EditorialRejected extends State.Atomic<EditorialRejected>()(
  "EditorialRejected",
) {}
class LastReview extends State.DeepHistory()("LastReview") {
  static default = HistoryDefault.make(this, () => LegalPending)
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, LastReview)])
}
export const ReviewChart = Statechart.make(Review, {
  accepts: [ApproveLegal, RejectEditorial, Pause, Resume],
})
