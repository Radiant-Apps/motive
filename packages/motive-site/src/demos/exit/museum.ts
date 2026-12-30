import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const WriteNote = Schema.TaggedStruct("WriteNote", { note: Schema.String })
export const MoveToArchive = Schema.TaggedStruct("MoveToArchive", {})
export const StepOutside = Schema.TaggedStruct("StepOutside", {})
export const ReenterGallery = Schema.TaggedStruct("ReenterGallery", {})
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const blank = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: zero,
  galleryExits: zero,
  wingEntries: zero,
  wingExits: zero,
  lastNote: blank,
}) {
  static states = States.make(() => [Lobby, Wing, Courtyard])
}

export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export class Wing extends State.Compound<Wing>()("Wing") {
  static states = States.make(() => [Gallery, Archive])
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ wingEntries: target.wingEntries + 1 })),
    exit().update(Museum, ({ target }) => ({ wingExits: target.wingExits + 1 })),
    on(ReturnToLobby, Lobby),
    on(StepOutside, Courtyard),
  ])
}

export class Gallery extends State.Atomic<Gallery>()("Gallery", { note: blank }) {
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    exit().update(Museum, ({ state, target }) => ({
      galleryExits: target.galleryExits + 1,
      lastNote: state.note,
    })),
    on(WriteNote).update(Gallery, ({ event }) => ({ note: event.note })),
    on(MoveToArchive, Archive),
    on(ReenterGallery, Gallery).reenter(),
  ])
}

export class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export class Courtyard extends State.Atomic<Courtyard>()("Courtyard") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, WriteNote, MoveToArchive, ReenterGallery, StepOutside, ReturnToLobby],
})
