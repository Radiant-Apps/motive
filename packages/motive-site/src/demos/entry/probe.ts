import { State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Version = Schema.Struct({ version: Schema.Int })
export class Probe extends State.Atomic<Probe>()("ChildProbe", Version.fields) {}
export const ChildProbe = Statechart.make(Probe, {
  input: Version,
  init: ({ input }) => [new Probe(input)],
})
