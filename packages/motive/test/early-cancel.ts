import { Effect, Option, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"

export const Close = Schema.TaggedStruct("Close", {})
export const Rest = Schema.TaggedStruct("Rest", {})
export const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
export const pens = Pen.toLayer(
  Pen.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
export const Write = Activity.make("Write", {
  input: Schema.Struct({ pen: Pen.Input }),
  success: Schema.Void,
})
export const write = { activities: { Write: () => Effect.never } }

const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = clerkRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })),
    on(Write.Done),
    on(Write.Error),
  ])
}
/** Needs a Pen from the machine that starts it. */
export const clerk = Statechart.make(Clerk)

const teamRules = Rules.of<typeof Team>()
class Team extends State.Atomic<Team>()("Team") {
  static rules = teamRules(this, ({ spawn }) => [spawn(clerk)])
}
/** Hands the Pen on to a child of its own. */
export const team = Statechart.make(Team)

class Tidy extends State.Done<Tidy>()("Tidy") {}
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Busy, Resting, Tidy])
  static rules = deskRules(this, ({ provide }) => [provide(Pen)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ spawn, on }) => [spawn(clerk), on(Rest, Resting), on(Close, Tidy)])
}
class Resting extends State.Atomic<Resting>()("Resting") {
  static rules = deskRules(this, ({ on }) => [on(Close, Tidy)])
}
export const desk = Statechart.make(Desk, { accepts: [Close, Rest] })

const officeRules = Rules.of<typeof Office>()
class Office extends State.Compound<Office>()("Office") {
  static states = States.make(() => [Working, Tidy])
  static rules = officeRules(this, ({ provide }) => [provide(Pen)])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = officeRules(this, ({ spawn, on }) => [spawn(team), on(Close, Tidy)])
}
export const office = Statechart.make(Office, { accepts: [Close] })

const Shared = Pen.slot("Shared")
const visitorRules = Rules.of<typeof Visitor>()
class Visitor extends State.Atomic<Visitor>()("Visitor") {
  static rules = visitorRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })).using(Shared),
    on(Write.Done),
    on(Write.Error),
  ])
}
/** Borrows the Pen of a desk that it does not belong to. */
export const visitor = Statechart.make(Visitor)
export const borrows = { slots: { Shared: desk.resource(Pen).instance(Statechart.id("desk")) } }

const regularRules = Rules.of<typeof Regular>()
class Regular extends State.Atomic<Regular>()("Visitor") {
  static rules = regularRules(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("blue") })).using(Shared),
    on(Write.Done),
    on(Write.Error),
    on(Rest),
  ])
}
/** A later visitor that still needs the Pen. */
export const regular = Statechart.make(Regular, { accepts: [Rest] })
const ended = { _tag: "Interrupted", configuration: [] } as const
export const upgrade = Migration.make({
  from: visitor,
  to: regular,
  migrationId: "upgrade",
  rejection: Schema.Never,
  migrate: () => regular.restore(ended),
})
export const rollback = Migration.make({
  from: regular,
  to: visitor,
  migrationId: "rollback",
  rejection: Schema.Never,
  migrate: () => visitor.restore(ended),
})

class Alone extends State.Atomic<Alone>()("Desk") {
  static rules = Rules.of<typeof Alone>()(this, ({ provide }) => [provide(Pen)])
}
/** A later desk that has no clerk. */
export const alone = Statechart.make(Alone)
export const dismiss = {
  instanceId: "one",
  declaration: Migration.make({
    from: desk,
    to: alone,
    migrationId: "dismiss",
    rejection: Schema.Never,
    migrate: (source) =>
      alone.restore({
        _tag: "Running",
        configuration: [new Alone()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Pen)), Pen),
          Migration.cancel(Option.getOrThrow(source.child(clerk))),
        ],
      }),
  }),
}

export const first = Effect.gen(function* () {
  yield* clerk.register(write)
  yield* team.register()
  yield* desk.register().pipe(Effect.provide(pens))
  yield* office.register().pipe(Effect.provide(pens))
})
export const second = Effect.gen(function* () {
  yield* clerk.register(write)
  yield* alone.register().pipe(Effect.provide(pens))
})
