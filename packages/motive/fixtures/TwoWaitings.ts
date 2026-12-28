import { Query, State, Statechart, States } from "@radiantops/motive"
import type { Brand } from "effect"

export class Reviews extends State.Parallel<Reviews>()("Reviews") {
  static states = States.make(() => [Legal, Editorial])
}
export class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [LegalWaiting])
}
export class LegalWaiting extends State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting") {}
export class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [EditorialWaiting])
}
export class EditorialWaiting extends State.Atomic<EditorialWaiting, Brand.Brand<"Editorial">>()(
  "Waiting",
) {}

export const twoWaitings = Statechart.make(Reviews)
export const both = twoWaitings.at(LegalWaiting).select(
  Query.gen(function* () {
    return [yield* LegalWaiting, yield* EditorialWaiting] as const
  }),
)
