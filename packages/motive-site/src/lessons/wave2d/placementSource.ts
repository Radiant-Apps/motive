export const hostSource = `import {
  type Frame,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import {
  Playback,
  Reset,
  Toggle,
} from "./playback-extensions.js"

export const ToggleLock = Schema.TaggedStruct("ToggleLock", {})
export type Mode = "reset" | "guarded" | "unguarded"

export function assemble(mode: Mode) {
  const host = Rules.of<typeof MediaApp>()
  const isLocked = Query.gen(function* () {
    return (yield* MediaApp).locked
  })
  class MediaApp extends State.Compound<MediaApp>()("MediaApp", {
    locked: Schema.Boolean.pipe(
      Schema.withConstructorDefault(Effect.succeed(false)),
    ),
    blocked: Schema.Int.pipe(
      Schema.withConstructorDefault(Effect.succeed(0)),
    ),
  }) {
    static states = States.make(() => [Player])
    static rules = host(this, ({ on }) => [
      on(ToggleLock).update(MediaApp, ({ target }) => ({
        locked: !target.locked,
      })),
    ])
  }
  class Player extends Playback.as<Player>()("Player") {
    static rules = host(this, ({ on }) => {
      const reset = on(Reset, Player.Paused)
      if (mode === "reset") return [reset]
      if (mode === "unguarded")
        return [reset, on(Toggle, Player.Paused)]
      return [
        reset,
        on(Toggle)
          .when(isLocked)
          .update(MediaApp, ({ target }) => ({
            blocked: target.blocked + 1,
          })),
      ]
    })
  }
  const chart = Statechart.make(MediaApp, {
    accepts: [Toggle, Reset, ToggleLock],
  })
  const playing = chart.at(Player.Playing).select()
  let sim = Effect.runSync(Simulator.make(chart))
  return {
    paths: [...chart.paths.values()],
    send(command: "toggle" | "reset" | "lock") {
      const event = { toggle: Toggle, reset: Reset, lock: ToggleLock }
      sim = Result.getOrThrow(sim.send(event[command].make({})))
    },
    read() {
      const { locked, blocked } = Option.getOrThrow(
        sim.snapshot.at(MediaApp),
      )
      const snapshot: Frame = sim.snapshot
      return {
        snapshot,
        step: sim.trace.at(-1)?.step,
        selection: Selection.option(playing, snapshot)._tag,
        locked,
        blocked,
      }
    },
  }
}`
