import { Effect, Schema } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"

// A host starts a guest. Each of them has a version, which goes with the messages that it saves.

const Arrived = Schema.TaggedStruct("Arrived", { name: Schema.String })
const make = (Name: typeof Schema.String) => {
  class Guest extends State.Atomic<Guest>()("Guest", { name: Schema.String }) {
    static rules = Rules.of<typeof Guest>()(this, ({ entry }) => [
      entry().emit(Arrived, ({ state }) => ({ name: state.name })),
    ])
  }
  return Statechart.make(Guest, {
    input: Schema.Struct({ name: Name }),
    init: ({ input }) => [new Guest(input)],
  })
}
export const guest = make(Schema.String)
/** Names that the next release of a guest cannot read for now. */
export const unreadable = new Set<string>()
export const nextGuest = make(Schema.String.check(Schema.makeFilter((name) => !unreadable.has(name))))

export class Host extends State.Atomic<Host>()("Host", {
  met: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Host>()(this, ({ spawn, on }) => [
    spawn(guest, () => ({ name: "Ada" })),
    on(guest.emits.Arrived).update(Host, ({ event }) => ({ met: event.name })),
  ])
}
export const host = Statechart.make(Host)
/** It lists no other release, so a machine refuses a message of another one only if it cannot read it. */
export const release = (release: string) => ({ lineage: { release, build: "guests-" + release } })
