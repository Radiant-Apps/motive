import { Rules, Simulator, State, Statechart, States, Violation } from "@radiantops/motive"
import { Effect, Option, Predicate, Result, Schema } from "effect"
import {
  Archive,
  Courtyard,
  EnterGallery,
  Gallery,
  Lobby,
  MoveToArchive,
  Museum,
  MuseumChart,
  ReenterGallery,
  ReturnToLobby,
  StepOutside,
  Wing,
  WriteNote,
} from "./museum.js"

export const start = () => Effect.runSync(Simulator.make(MuseumChart))
type Run = ReturnType<typeof start>

export function controls({ snapshot }: Run, note: string) {
  const inside = Option.isSome(snapshot.at(Gallery))
  const wing = Option.isSome(snapshot.at(Wing))
  return [
    {
      event: EnterGallery.make({}),
      enabled: Option.isSome(snapshot.at(Lobby)) || Option.isSome(snapshot.at(Archive)),
    },
    { event: WriteNote.make({ note }), enabled: inside },
    { event: MoveToArchive.make({}), enabled: inside },
    { event: StepOutside.make({}), enabled: wing },
    { event: ReenterGallery.make({}), enabled: inside },
    { event: ReturnToLobby.make({}), enabled: wing || Option.isSome(snapshot.at(Courtyard)) },
  ]
}

export function send(run: Run, command: string, note: string) {
  const control = controls(run, note).find(({ event }) => event._tag === command)
  return control?.enabled ? Result.getOrThrow(run.send(control.event)) : run
}

export function inspect({ trace, snapshot }: Run) {
  const { event, step } = trace.at(-1)!
  const tag = (index: number) => snapshot.program.nodes[index]!.tag
  const entries = step!.trace!.flatMap((row) => row.entries)
  const exits = step!.trace!.flatMap((row) => row.exits)
  return {
    event: Predicate.hasProperty(event, "_tag") ? String(event._tag) : "Start",
    active: snapshot.active.map(tag),
    exits: exits.map(tag),
    entries: entries.map(tag),
    retained: snapshot.active
      .filter((i) => !entries.includes(i) && snapshot.program.nodes[i]!.children.length)
      .map(tag),
    note: Option.getOrUndefined(snapshot.at(Gallery))?.note,
    museum: Option.getOrThrow(snapshot.at(Museum)),
  }
}

export const initialNote = "Blue vase"
export const variants = [
  ["bare", "Bare exit()", "exit()"],
  [
    "edge",
    "Transition → Gallery",
    'on(StepOutside, Courtyard, ({ state }) => ({ saw: state.note })).update(Gallery, () => ({ note: "Bronze lamp" }))',
  ],
  ["self", "exit() → Gallery", 'exit().update(Gallery, () => ({ note: "Bronze lamp" }))'],
  ["ancestor", "exit() → Museum", "exit().update(Museum, ({ state }) => ({ lastNote: state.note }))"],
] as const

// Assemble fresh classes so each probe has its own rules and compilation result.
export function checkRule(choice: string) {
  const rules = Rules.of<typeof Museum>()
  class Museum extends State.Compound<Museum>()("Museum", {
    lastNote: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static states = States.make(() => [Gallery, Courtyard])
  }
  class Gallery extends State.Atomic<Gallery>()("Gallery", {
    note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(initialNote))),
  }) {
    static rules = rules(this, ({ exit, on }) => {
      const leave = on(StepOutside, Courtyard, ({ state }) => ({ saw: state.note }))
      switch (choice) {
        case "bare":
          return [exit(), leave]
        case "edge":
          // @ts-expect-error The transition exits its update target.
          return [leave.update(Gallery, () => ({ note: "Bronze lamp" }))]
        case "self":
          return [exit().update(Gallery, () => ({ note: "Bronze lamp" })), leave]
        default:
          return [exit().update(Museum, ({ state }) => ({ lastNote: state.note })), leave]
      }
    })
  }
  class Courtyard extends State.Atomic<Courtyard>()("Courtyard", { saw: Schema.String }) {}
  let chart
  try {
    chart = Statechart.make(Museum, { accepts: [StepOutside] })
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    return { result: String(error._tag) }
  }
  const run = Effect.runSync(Simulator.make(chart))
  const { snapshot } = Result.getOrThrow(run.send(StepOutside.make({})))
  return {
    result: "Accepted",
    saw: Option.getOrThrow(snapshot.at(Courtyard)).saw,
    lastNote: Option.getOrThrow(snapshot.at(Museum)).lastNote,
    note: Option.getOrUndefined(snapshot.at(Gallery))?.note,
  }
}
