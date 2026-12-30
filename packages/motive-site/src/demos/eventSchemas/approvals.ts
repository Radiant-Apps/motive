import { Namespace } from "@radiantops/motive"
import { Schema } from "effect"

export class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
  reviewer: Schema.Trim.check(Schema.isNonEmpty()),
}) {
  badge() {
    return this.reviewer.toUpperCase()
  }
}

export const Reject = Schema.TaggedStruct("Reject", {
  reason: Schema.Trim.check(Schema.isNonEmpty()),
})

// Path segments cannot be empty or contain "/".
export const Finance = Namespace.make("Finance", [Approve, Reject])
export const Legal = Namespace.make(["Compliance", "Legal"], [Approve, Reject])
