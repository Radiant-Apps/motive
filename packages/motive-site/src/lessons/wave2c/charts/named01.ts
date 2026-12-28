import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const RestartHero = Schema.TaggedStruct("RestartHero", {})

export const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ asset: Schema.String }),
  success: Schema.String,
})

const rules = Rules.of<typeof Artwork>()
export class Artwork extends State.Compound<Artwork>()("Artwork") {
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

export const ArtworkChart = Statechart.make(Artwork, { accepts: [RestartHero] })
export const bindings = {
  activities: {
    RenderAsset: RenderAsset.of(({ input }) => Effect.succeed(input.asset + ".png")),
  },
}
