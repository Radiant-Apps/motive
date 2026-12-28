import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const VisitGiftShop = Schema.TaggedStruct("VisitGiftShop", {})
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lobbyEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Lobby, Gallery, GiftShop])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(Museum, ({ target }) => ({ lobbyEntries: target.lobbyEntries + 1 })),
    on(EnterGallery, Gallery),
    on(VisitGiftShop, GiftShop),
  ])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery") {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    on(ReturnToLobby, Lobby),
  ])
}
export class GiftShop extends State.Atomic<GiftShop>()("GiftShop") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, VisitGiftShop, ReturnToLobby],
})
