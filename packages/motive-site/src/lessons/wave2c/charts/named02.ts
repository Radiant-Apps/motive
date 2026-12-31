import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const RestartHero = Schema.TaggedStruct("RestartHero", {})
export const RestartThumbnail = Schema.TaggedStruct("RestartThumbnail", {})

export const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ asset: Schema.String }),
  success: Schema.String,
})
export const Thumbnail = RenderAsset.as("Thumbnail")

const rules = Rules.of<typeof Artwork>()
export class Artwork extends State.Parallel<Artwork>()("Artwork") {
  static states = States.make(() => [Cover, Gallery])
}
export class Cover extends State.Compound<Cover>()("Cover") {
  static states = States.make(() => [Hero])
}
export class Hero extends State.Atomic<Hero>()("Hero", {
  file: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RenderAsset, () => ({ asset: "hero" })),
    on(RenderAsset.Done).update(Hero, ({ event }) => ({ file: event.value })),
    on(RestartHero, Hero).reenter(),
  ])
}
export class Gallery extends State.Compound<Gallery>()("Gallery") {
  static states = States.make(() => [Preview])
}
export class Preview extends State.Atomic<Preview>()("Preview", {
  file: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Thumbnail, () => ({ asset: "thumbnail" })),
    on(Thumbnail.Done).update(Preview, ({ event }) => ({ file: event.value })),
    on(RestartThumbnail, Preview).reenter(),
  ])
}

export const ArtworkChart = Statechart.make(Artwork, { accepts: [RestartHero, RestartThumbnail] })
export const bindings = {
  activities: {
    RenderAsset: RenderAsset.of(({ input }) => Effect.succeed(input.asset + ".png")),
  },
}
