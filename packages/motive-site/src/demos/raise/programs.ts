import { listenerOf, type Variant } from "./model.js"

export function submission(v: Variant) {
  const submit = "on(Submit, " + (v.mode === "priority" ? "Validating" : "Submitted") + ")"
  if (v.mode === "public") return submit
  const action = v.mode === "emit" ? "emit" : "raise"
  const primary = "  ." + action + "(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))"
  const audit = `  .raise(RecordSubmission, ({ event }) => ({
    orderId: "audit:" + event.orderId,
  }))`
  if (v.mode !== "fifo") return [submit, primary].join("\n")
  return [submit, ...(v.reverse ? [audit, primary] : [primary, audit])].join("\n")
}

export function listener(v: Variant) {
  const rule = "on(RecordSubmission)"
  if (v.mode === "priority" && v.listener === "loop")
    return rule + "\n  .raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))"
  const guard =
    v.mode === "fifo" && v.listener === "guarded"
      ? '\n  .when(({ event }) => !event.orderId.startsWith("audit:"))'
      : ""
  return (
    rule +
    guard +
    `
  .update(Checkout, ({ target, event }) => ({
    recordedIds: [...target.recordedIds, event.orderId],
  }))`
  )
}

// Use the same rule excerpts for the live diff and the compilable listings.
export function program(v: Variant) {
  const priority = v.mode === "priority"
  const prelude = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", {
  orderId: Schema.String,
})
export const RecordSubmission = Schema.TaggedStruct("RecordSubmission", {
  orderId: Schema.String,
})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  recordedIds: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed([])),
  ),
}) {
  static states = States.make(() => [
    Editing,
${priority ? "    Validating,\n" : ""}    Submitted,
  ])
}`
  function state(name: string, edge?: string) {
    const rules = edge ? [edge] : []
    if (name === listenerOf(v)) rules.push(listener(v))
    const head = "export class " + name + " extends State.Atomic<" + name + '>()("' + name + '")'
    if (!rules.length) return head + " {}"
    return (
      head +
      ` {
  static rules = rules(this, ({ ${name === "Validating" ? (rules.length === 1 ? "always" : "always, on") : "on"} }) => [
${rules.map((rule) => rule.replace(/^/gmu, "    ") + ",").join("\n")}
  ])
}`
    )
  }
  const accepts = v.mode === "public" ? "[Submit, RecordSubmission]" : "Submit"
  return [
    prelude,
    state("Editing", submission(v)),
    ...(priority ? [state("Validating", "always(Submitted)")] : []),
    state("Submitted"),
    "export const CheckoutChart = Statechart.make(Checkout, { accepts: " + accepts + " })",
  ].join("\n\n")
}
