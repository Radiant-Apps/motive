const header = `import { Component, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
`
export function cycle(size: number, broken = false) {
  if (!size) return header + "export {}\n"
  const states = Array.from({ length: size }, (_, i) => "Lane" + i)
  return (
    header +
    `
const Next = Schema.TaggedStruct("Next", {})
const rules = Rules.of<typeof Board>()
export class Board extends State.Compound<Board>()("Board", {
  visits: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [${states.join(", ")}])
}
${states
  .map(
    (name, i) => `export class ${name} extends State.Atomic<${name}>()("${name}") {
  static rules = rules(this, ({ on }) => [
    on(Next, ${states[(i + 1) % size]}).update(Board, Query.gen(function* () {
      const current = yield* ${broken && i === 0 ? states[1] : name}
      return { visits: (yield* Board).visits + current._tag.length }
    })),
  ])
}`,
  )
  .join("\n")}
export const chart = Statechart.make(Board, { accepts: [Next] })
export const last = chart.at(${states.at(-1)}).select()
export const lastTag: State.Tag<State.ChildUnionOf<typeof Board>> = "${states.at(-1)}"
`
  )
}

/** One activity for each state, with both of its outcomes handled there. */
export function activities(size: number) {
  const states = Array.from({ length: size }, (_, i) => "Lane" + i)
  return `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
const rules = Rules.of<typeof Board>()
export class Board extends State.Compound<Board>()("Board") {
  static states = States.make(() => [${states.join(", ")}])
}
${states
  .map(
    (
      name,
      i,
    ) => `const ${name}Job = Activity.make("${name}Job", { success: Schema.Void, error: Schema.String })
export class ${name} extends State.Atomic<${name}>()("${name}") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(${name}Job),
    on(${name}Job.Done, ${states[(i + 1) % size]}),
    on(${name}Job.Error, ${states[0]}),
  ])
}`,
  )
  .join("\n")}
export const chart = Statechart.make(Board)
`
}

export function placements(size: number) {
  const names = Array.from({ length: size }, (_, i) => "Team" + i)
  return (
    header +
    `
const Review = Component.make(({ namespace }) => {
  const e = namespace(Schema.Union([Schema.TaggedStruct("Approve", {}), Schema.TaggedStruct("Recorded", {})]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [
      on(e.Approve).raise(e.Recorded, () => ({})),
      on(e.Recorded, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved") {}
  return Review
})
const host = Rules.of<typeof Board>()
export class Board extends State.Compound<Board>()("Board") {
  static states = States.make(() => [${names.join(", ")}])
  static rules = host(this, ({ on }) => [${names.map((n) => `on(State.done(${n}))`).join(", ")}])
}
${names.map((name) => `export class ${name} extends Review.as<${name}>()("${name}") {}`).join("\n")}
export const chart = Statechart.make(Board, { accepts: [${names.map((n) => n + ".events.Approve").join(", ")}] })
${names.map((n) => `export const view${n} = chart.at(${n}.Waiting).select()`).join("\n")}
`
  )
}
