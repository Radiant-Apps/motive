import { Option, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"

export const first = Migration.Lineage.make({ release: "1", build: "old" })
export const second = Migration.Lineage.make({ release: "2", build: "new", readsMessagesFrom: [first] })
export const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
const Hide = Schema.TaggedStruct("Hide", {})
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Save).using(File.slot("Sink")),
    on(Save.Done),
    on(Save.Error),
  ])
}
export const writer = Statechart.make(Writer)
export function archive(name: string) {
  const site = File.as(name)
  const rules = Rules.of<typeof Archive>()
  class Archive extends State.Compound<Archive>()("Archive") {
    static states = States.make(() => [Open, Closed])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ provide, spawn, on }) => [
      provide(site),
      spawn(writer).bind(writer.Sink, site),
      on(Hide, Closed),
    ])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {}
  return { chart: Statechart.make(Archive, { accepts: [Hide] }), site, Archive, Open, Closed }
}
export const moveFile = (from: ReturnType<typeof archive>, to: ReturnType<typeof archive>) =>
  Migration.make({
    from: from.chart,
    to: to.chart,
    migrationId: "move-" + to.site.name,
    rejection: Schema.Never,
    migrate: (s) =>
      to.chart.restore({
        _tag: "Running",
        configuration: [
          new to.Archive(),
          from.chart.at(from.Open).isPresent(s.snapshot) ? new to.Open() : new to.Closed(),
        ],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.resourceProvider(from.site)), to.site),
          ...Option.toArray(s.child(writer)).map((c) => Migration.retain(c, writer)),
        ],
      }),
  })
export const moveWriter = Migration.make({
  from: writer,
  to: writer,
  migrationId: "writer",
  rejection: Schema.Never,
  migrate: (s) =>
    writer.restore({
      _tag: "Running",
      configuration: [new Writer()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.activity(Save)), Save),
        ...s.publications.map(Migration.publish),
      ],
    }),
})
