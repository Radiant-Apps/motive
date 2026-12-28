import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Again = Schema.TaggedStruct("Again", {})
const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })

export function store(checksOrder: boolean) {
  const codes = new Set<string>()
  const last = new Map<string, number>()
  const hooks = AccessCode.of({
    prepare: () => Effect.succeed("code-1"),
    abandon: () => Effect.void,
    settle: ({ _tag, provider, key, order }) =>
      Effect.sync(() => {
        const entry = JSON.stringify([provider, key])
        if (checksOrder && order <= (last.get(entry) ?? 0)) return
        last.set(entry, order)
        if (_tag === "Publish") codes.add(entry)
        else codes.delete(entry)
      }),
  })
  return { hooks, codes }
}

const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Issuing, Ready])
  static rules = rules(this, ({ provide }) => [provide(Codes)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [on(Again, Issuing)])
}

export const chart = Statechart.make(Venue, { accepts: [Again] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
