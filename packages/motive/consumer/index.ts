import { expectTypeOf } from "expect-type"
import {
  StatechartEngine,
  Port,
  Query,
  Rules,
  State,
  Statechart,
  View,
  type Layout,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"
import type { Layer, Option } from "effect"
import {
  TicketChart,
  banner,
  desk,
  Legal,
  Editorial,
  LegalWaiting,
  EditorialWaiting,
  Account,
  account,
  current,
  LastReview,
  PlannerChart,
  ExecutorChart,
  operator,
  reader,
} from "@radiantops/motive-proof-cases"
import {
  Assign,
  Assigned,
  Working,
  Ticket,
  Paused,
  guardedBanner,
  paired,
  message,
} from "@radiantops/motive-proof-cases/Ticket"
import { navigationLayer, paths } from "@radiantops/motive-proof-cases/AccountRouter"
import { Profile, UserId, Branded, mandatory, leaf } from "@radiantops/motive-proof-cases/Laws"
import {
  byList,
  closed,
  inferred,
  promised,
  show,
  assign,
  afterAssignment,
  Denied,
} from "@radiantops/motive-proof-cases/Boundaries"

type Tree = Layout<typeof Ticket>
type Source = State.Meta<typeof Assigned>
export const reassign: Rules.Extension<Tree, Source, Rules.Use<typeof Assign>> = Rules.extension(
  ({ on }: Rules.Context<Tree, Source>) => [on(Assign)],
)
expectTypeOf(Assigned.rules).toEqualTypeOf<Rules.TableDeclaration<Rules.Declared<typeof Assigned>>>()
expectTypeOf<Rules.Exports<typeof Account>["Content"]["Router"]>().toEqualTypeOf<
  Rules.Export<"Router", { readonly paths: typeof paths }>["exports"]
>()

export const left = desk.at(Legal.Waiting).select()
export const right = desk.at(Editorial.Waiting).select()
export const ticket = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* Ticket).ticketId, who: (yield* Assigned).assignee }
  }),
)
export const phase = TicketChart.at(Working).select()
export const optionalReason = TicketChart.at(Assigned).select(Query.option(Paused))
export type Banner = Statechart.Selected<typeof banner>
expectTypeOf<Statechart.Selected<typeof paired>>().toEqualTypeOf<readonly [string, string]>()
expectTypeOf<Statechart.Selected<typeof message>>().toEqualTypeOf<string>()
expectTypeOf<Statechart.Selected<typeof guardedBanner>>().toEqualTypeOf<{
  readonly who: string
  readonly id: string
}>()
const proposed = Query.gen(function* () {
  const prior = yield* Query.option(Assigned)
  return { prior, next: (yield* Query.event(Assign)).assignee }
})
const assignment = Query.gen(function* () {
  return { ticket: (yield* Ticket).ticketId, ...(yield* proposed) }
})
expectTypeOf<Query.StrictReadsOf<typeof assignment>>().toEqualTypeOf<State.Meta<typeof Ticket>>()
expectTypeOf<Query.OptionalReadsOf<typeof assignment>>().toEqualTypeOf<State.Meta<typeof Assigned>>()
expectTypeOf<Query.EventReadsOf<typeof assignment>>().toEqualTypeOf<{ readonly accepts: typeof Assign }>()
expectTypeOf<Query.ResultOf<typeof assignment>>().toEqualTypeOf<{
  ticket: string
  prior: Option.Option<Assigned>
  next: string
}>()
expectTypeOf<Banner>().not.toBeAny()
expectTypeOf<Banner>().not.toBeNever()
expectTypeOf<Banner>().toEqualTypeOf<{ id: string; who: string }>()
expectTypeOf<Statechart.Selected<typeof ticket>>().toEqualTypeOf<Banner>()
expectTypeOf<Statechart.Selected<typeof optionalReason>>().toEqualTypeOf<Option.Option<Paused>>()
expectTypeOf<Statechart.Selected<typeof phase>["substate"]["_tag"]>().toEqualTypeOf<
  "Unassigned" | "Assigned"
>()
expectTypeOf<Statechart.Selected<typeof mandatory>>().toEqualTypeOf<"Depth16">()
expectTypeOf<Statechart.Selected<typeof leaf>>().toEqualTypeOf<"Depth0">()
expectTypeOf<Statechart.Selected<typeof left>>().not.toBeAny()
expectTypeOf<Statechart.Selected<typeof right>>().not.toBeNever()
expectTypeOf<Statechart.Selected<typeof left>>().not.toExtend<Statechart.Selected<typeof right>>()
expectTypeOf<Statechart.Selected<typeof left>["_tag"]>().toEqualTypeOf<"Waiting">()
expectTypeOf<ReturnType<typeof LastReview.default.target>>().toEqualTypeOf<
  State.Ref<State.Meta<typeof Legal.Waiting>>
>()
expectTypeOf<State.IdentityOf<typeof LegalWaiting>["slot"]>().toEqualTypeOf<{ readonly _tag: "Waiting" }>()
expectTypeOf<State.IdentityOf<typeof LegalWaiting>>().not.toExtend<
  State.IdentityOf<typeof EditorialWaiting>
>()
expectTypeOf<LegalWaiting>().not.toExtend<EditorialWaiting>()
expectTypeOf<EditorialWaiting>().not.toExtend<LegalWaiting>()
expectTypeOf<State.IdentityOf<typeof Branded>>().toExtend<{ readonly [UserId]: true }>()
expectTypeOf<State.IdentityOf<typeof Profile>["slot"]>().toEqualTypeOf<{
  readonly _tag: "Profile"
  readonly name: string
  mutable: string
  readonly alias?: string
  readonly age: number
  readonly enabled: boolean
}>()
expectTypeOf(new Profile({ name: "Sam", age: 17, mutable: "x" }).display()).toEqualTypeOf<string>()
expectTypeOf<Schema.Codec.Encoded<typeof Profile>["age"]>().toEqualTypeOf<string>()
expectTypeOf<Schema.Codec.Encoded<typeof Account>["limit"]>().toEqualTypeOf<string>()
expectTypeOf(new Account({ accountId: "1", limit: 3 }).label()).toEqualTypeOf<string>()
expectTypeOf<State.ChildUnionOf<typeof Account.Content>>().not.toBeAny()
expectTypeOf<State.ChildUnionOf<typeof Account.Content>>().not.toBeNever()
expectTypeOf<State.DataOf<State.ChildUnionOf<typeof Account.Content>>["_tag"]>().toEqualTypeOf<
  "Settings" | "Profile"
>()
expectTypeOf<Query.ResultOf<typeof current>["_tag"]>().toEqualTypeOf<
  "Unresolved" | "Settings" | "Profile"
>()
expectTypeOf<State.PropsOf<typeof Account.Content.Settings>>().toEqualTypeOf<{ readonly tab: string }>()
expectTypeOf(paths).toEqualTypeOf<readonly ["/settings", "/profile"]>()
expectTypeOf(account.extensions.Content.Router.paths).toEqualTypeOf<typeof paths>()
expectTypeOf(navigationLayer).not.toBeAny()
const accountLayer = account.toLayer()
const ticketLayer = TicketChart.toLayer()
expectTypeOf<Layer.Services<typeof accountLayer>>().toEqualTypeOf<
  StatechartEngine.StatechartEngine | Port.Service<"Navigation">
>()
expectTypeOf<Layer.Services<typeof ticketLayer>>().toEqualTypeOf<StatechartEngine.StatechartEngine>()
expectTypeOf<Statechart.InputMakeInOf<typeof account>>().toEqualTypeOf<{
  readonly accountId: string
  readonly limit: number
}>()
expectTypeOf<Statechart.InputOf<typeof TicketChart>>().toEqualTypeOf<{ readonly ticketId: string }>()
expectTypeOf(PlannerChart.Pool.name).toEqualTypeOf<"Pool">()
expectTypeOf(ExecutorChart.Pool.source.tag).toEqualTypeOf<"Lease">()
expectTypeOf<Statechart.Client<typeof desk>["send"]["Legal"]>().toHaveProperty("Approve")
expectTypeOf<keyof Statechart.Client<typeof desk>["send"]["Legal"]>().toEqualTypeOf<"Approve">()
expectTypeOf<keyof Statechart.Client<typeof promised>["send"]>().toEqualTypeOf<"Request" | "Cancel">()
expectTypeOf<keyof Statechart.Client<typeof byList>["send"]>().toEqualTypeOf<
  keyof Statechart.Client<typeof inferred>["send"]
>()
expectTypeOf<keyof Statechart.Client<typeof closed>["send"]>().toBeNever()
expectTypeOf<View.Handle<typeof reader>>().not.toBeAny()
expectTypeOf<View.Handle<typeof operator>>().not.toBeNever()
expectTypeOf<keyof View.Handle<typeof reader>>().toEqualTypeOf<"id" | "read" | "observe">()
expectTypeOf<keyof View.Handle<typeof operator>["send"]>().toEqualTypeOf<"Assign">()
expectTypeOf<Effect.Error<ReturnType<typeof show>>>().toEqualTypeOf<typeof Denied.Type>()
expectTypeOf<Effect.Success<ReturnType<typeof show>>>().toEqualTypeOf<
  Option.Option<{ readonly who: string; readonly id: string }>
>()

expectTypeOf<Effect.Success<ReturnType<typeof assign>>["position"]>().toEqualTypeOf<
  View.Position<typeof TicketChart, "42">
>()
expectTypeOf<Effect.Error<ReturnType<typeof afterAssignment>>>().toEqualTypeOf<
  View.Refusal | typeof Denied.Type
>()

export function commands(client: Statechart.Client<typeof desk>) {
  return [
    client.send.Legal.Approve(),
    client.send.Editorial.Approve(),
    client.send.Pause({ reason: "waiting" }),
  ] as const
}

import {
  channels,
  Left as FirstChannel,
  Right as SecondChannel,
} from "@radiantops/motive-proof-cases/Placements"
expectTypeOf(FirstChannel.Inner.events.Sync.Inbox.Signal.prefix).toEqualTypeOf<"Left/Inner/Sync/Inbox/">()
expectTypeOf(SecondChannel.Inner.events.Ping.prefix).toEqualTypeOf<"Right/Inner/">()
expectTypeOf<Statechart.EmitDeclarationOf<typeof channels>["prefix"]>().toEqualTypeOf<
  "Left/Inner/" | "Right/Inner/" | "Global/"
>()
expectTypeOf<keyof Statechart.Client<typeof channels>["send"]>().toEqualTypeOf<
  "Left" | "Right" | "Global"
>()
