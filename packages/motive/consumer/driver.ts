import { expectTypeOf } from "expect-type"
import { Migration, StatechartEngine as Engine } from "@radiantops/motive"
import { Context, Effect, Option, Schema } from "effect"
import { TicketChart, Ticket, Working, Assigned } from "@radiantops/motive-proof-cases/Ticket"

const registration = TicketChart.registration()
expectTypeOf<Effect.Success<typeof registration>>().toEqualTypeOf<
  import("@radiantops/motive/driver").Engine.Registration
>()
expectTypeOf<Effect.Services<typeof registration>>().toEqualTypeOf<never>()
expectTypeOf<Effect.Error<typeof registration>>().toEqualTypeOf<Engine.InvalidRegistrable>()
class Directory extends Context.Service<Directory, string>()("Directory") {}
const migration = Migration.make({
  from: TicketChart,
  to: TicketChart,
  migrationId: "assign",
  rejection: Schema.String,
  migrate: (source) =>
    Effect.gen(function* () {
      const assignee = yield* Directory
      if (!assignee) return yield* Effect.fail("Unknown assignee")
      expectTypeOf(source.snapshot.at(Ticket)).toEqualTypeOf<import("effect").Option.Option<Ticket>>()
      return {
        to: TicketChart,
        _tag: "Running",
        configuration: [
          Option.getOrThrow(source.snapshot.at(Ticket)),
          new Working(),
          new Assigned({ assignee }),
        ],
        dispositions: { history: [], work: [], publications: [] },
      } as const
    }),
})
type Step = ReturnType<typeof migration.migrate>
expectTypeOf<Effect.Services<Step>>().toEqualTypeOf<Directory>()
expectTypeOf<Effect.Error<Step>>().toEqualTypeOf<string>()
expectTypeOf<Effect.Success<Step>>().toEqualTypeOf<Migration.Restoration<typeof TicketChart>>()
