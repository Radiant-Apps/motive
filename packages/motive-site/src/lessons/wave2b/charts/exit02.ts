import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const WriteNote = Schema.TaggedStruct("WriteNote", { note: Schema.String })
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})
export const StepOutside = Schema.TaggedStruct("StepOutside", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  galleryExits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lastNote: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Lobby, Gallery, Courtyard])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    exit().update(Museum, ({ state, target }) => ({
      galleryExits: target.galleryExits + 1,
      lastNote: state.note,
    })),
    on(WriteNote).update(Gallery, ({ event }) => ({ note: event.note })),
    on(ReturnToLobby, Lobby),
    on(StepOutside, Courtyard),
  ])
}
export class Courtyard extends State.Atomic<Courtyard>()("Courtyard") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, WriteNote, ReturnToLobby, StepOutside],
})
