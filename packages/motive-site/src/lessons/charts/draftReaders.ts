import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
import { DraftFile } from "./draftPublicationResources.js"

export const DraftReader = Statechart.contract({
  name: "DraftReader",
  input: Schema.Struct({ deskId: Schema.NonEmptyString }),
  resources: [DraftFile.Input],
  output: Schema.Never,
  error: Schema.Never,
})

export const DraftReaders = DraftReader.each("DraftReaders")

const rules = Rules.of<typeof ReviewDesk>()

export class ReviewDesk extends State.Atomic<ReviewDesk>()("ReviewDesk") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DraftFile),
    spawn(DraftReaders, () => ({
      legal: { deskId: "desk-42" },
      editorial: { deskId: "desk-42" },
    })).attenuate(DraftFile, ({ member }) => ({
      prefix: `${member.input.deskId}/${member.key}/`,
    })),
  ])
}

export const ReviewDeskChart = Statechart.make(ReviewDesk)
