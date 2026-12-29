import { Activity } from "@radiantops/motive"
import { Schema } from "effect"

export const Progress = Schema.TaggedStruct("Progress", { percent: Schema.Int })

export const WatchBuild = Activity.make("WatchBuild", {
  input: Schema.Struct({ buildId: Schema.String }),
  success: Schema.Never,
  sends: [Progress],
})
