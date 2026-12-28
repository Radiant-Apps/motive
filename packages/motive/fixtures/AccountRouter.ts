import { Component, Port, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SettingsPath = Schema.TaggedStruct("SettingsPath", { tab: Schema.String })
export const ProfilePath = Schema.TaggedStruct("ProfilePath", {})
export const Navigation = Port.make("Navigation", {
  commit: Port.activity({
    input: Schema.Struct({ path: Schema.String }),
    success: Schema.Void,
    error: Schema.TaggedStruct("HostFailed", { message: Schema.String }),
  }),
  settled: Port.emit({ path: Schema.String }),
})
export const navigationLayer = Navigation.toLayer(
  Navigation.of({
    commit: ({ input }) =>
      Effect.sync(() => {
        if (!input.path.startsWith("/")) throw new Error("Absolute path required")
      }),
    settled: ({ event }) =>
      Effect.sync(() => {
        if (!event.path.startsWith("/")) throw new Error("Absolute path required")
      }),
  }),
)

export const Router = Component.make(() => {
  const routes = Rules.of<typeof Router>()
  class Router extends State.Compound<Router>()("Router", {
    accountId: Schema.NonEmptyString,
    limit: Schema.FiniteFromString,
    helpOpen: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  }) {
    static states = States.make(() => [Content])
    label() {
      return this.accountId + "/" + this.limit
    }
  }
  class Content extends State.Compound<Content>()("Content") {
    static states = States.make(() => [Unresolved, Settings, Profile])
    static get [State.VisibleChildrenTypeId]() {
      return [Settings, Profile] as const
    }
    static rules = routes(this, ({ extend }) => [
      extend(
        Rules.extension("Router", ({ on }) => ({
          edges: [
            on(SettingsPath, Settings, ({ event }) => ({ tab: event.tab })),
            on(ProfilePath, Profile),
          ],
          exports: { paths: ["/settings", "/profile"] },
        })),
      ),
    ])
  }
  class Unresolved extends State.Atomic<Unresolved>()("Unresolved") {}
  class Settings extends State.Atomic<Settings>()("Settings", { tab: Schema.String }) {
    static rules = routes(this, ({ invoke, on }) => [
      invoke(Navigation.commit, ({ state }) => ({ path: "/settings/" + state.tab })),
      on(Navigation.commit.Done).emit(Navigation.settled, ({ state }) => ({
        path: "/settings/" + state.tab,
      })),
      on(Navigation.commit.Error),
    ])
  }
  class Profile extends State.Atomic<Profile>()("Profile") {}
  return Router
})
export class Account extends Router.as<Account>()("Account") {}
export const account = Statechart.make(Account, {
  input: Schema.Struct({ accountId: Schema.String, limit: Schema.FiniteFromString }),
  accepts: [SettingsPath, ProfilePath],
  init: ({ input }) => [new Account(input)],
})
export const current = Query.substate(Account.Content)
export const route = account.at(Account.Content).select(current)
export const paths = account.extensions.Content.Router.paths
export type Visible = State.ChildUnionOf<typeof Account.Content>
