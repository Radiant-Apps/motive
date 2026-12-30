import { StatechartEngine } from "@radiantops/motive"
import { Effect, Exit, Layer, Scope } from "effect"
import type { Explorable } from "../contracts.js"
import { button, instruments, type Draw, type UI } from "./scopedInstrument.js"
import { NorthboundWaiting, SouthboundWaiting } from "./atomicStates/interlocking.js"
import {
  clock,
  openInterlocking,
  openSignal,
  type SignalReading,
  type TracksReading,
  type Variant,
} from "./atomicStates/runtime.js"
import { styles } from "./atomicStates/styles.js"

const instrument = instruments("AtomicStates", "as", "signal", styles)
const variants = ["ManualHold", "Decommissioned", "SignalFault"] as const
const kinds = { ManualHold: "Atomic", Decommissioned: "Done", SignalFault: "Error" }

function field(h: UI, name: string, value: string) {
  return h.div.attr("data-field", name).children(h.dt(name), h.dd(value))
}

function configuration(h: UI, reading: SignalReading | TracksReading) {
  return h.div
    .class("as-path")
    .children(
      h.span("configuration"),
      h.strong("[" + reading.configuration.map((path) => JSON.stringify(path)).join(", ") + "]"),
    )
}

function signal(h: UI, variant: Variant, reading: SignalReading) {
  const { status, seq, blockId, trainId, timer, output, log, entry } = reading
  const entered = reading.configuration.includes(variant)
  const control = (action: string, label: string, enabled = true) =>
    button(h, { action, target: reading.session }, label, enabled)
  return h.div.children(
    h.div
      .class("as-switch")
      .attrs({ role: "group", "aria-label": "Third leaf" })
      .children(
        variants.map((name) => button(h, name, name + " (" + kinds[name] + ")", true, name === variant)),
      ),
    h.div
      .class("as-snapshot")
      .children(
        h.div
          .class("as-status")
          .children(
            h.strong("SignalChart"),
            h.span("Status ", h.strong.attr("data-status", status).children(status + " · #" + seq)),
          ),
        configuration(h, reading),
        h.dl
          .class("as-fields")
          .children(
            field(h, "Signal.blockId", blockId),
            field(h, "Proceed.trainId", trainId ?? "None"),
            field(h, "ClearanceExpiry", timer ? "Armed · 30s" : "None"),
            field(h, "Terminal output / cause", output),
          ),
      ),
    h.div
      .class("as-actions")
      .attr("data-entered", String(entered))
      .children(
        control("ClearSignal", "ClearSignal"),
        control("Reclear", "Re-clear", !!trainId),
        control("StopSignal", "StopSignal"),
        control("Advance", "Advance 30s", !!timer),
        control(entry, entry, !entered),
      ),
    h.div
      .class("as-log")
      .attrs({ role: "status", "aria-label": "Engine calls", "aria-atomic": "false" })
      .children(
        log.map((entry) =>
          h.div.children(
            h.span(entry.call),
            " → ",
            h.strong.attr("data-result", entry.result).children(entry.result + " · #" + entry.seq),
          ),
        ),
      ),
  )
}

function tracks(h: UI, reading: TracksReading) {
  const unavailable = "n/a (both must be Waiting)"
  function card(side: "North" | "South") {
    const north = side === "North"
    const leaf = north ? reading.north : reading.south
    const type = north ? NorthboundWaiting : SouthboundWaiting
    const name = side + "boundWaiting"
    return h.div
      .class("as-track")
      .attr("data-track", side)
      .children(
        h.h4(side + "bound · " + (north ? reading.northLeaf : reading.southLeaf)),
        h.dl.children(
          field(h, "snapshot.at(" + name + ")", leaf ? "Some" : "None"),
          field(h, (north ? "north" : "south") + " instanceof " + name, String(leaf instanceof type)),
          field(h, "Wire JSON", JSON.stringify(leaf) ?? "None"),
        ),
        h.div
          .class("as-actions")
          .children(
            button(h, "Clear" + side, "Clear" + side, !!leaf),
            button(h, "Hold" + side, "Hold" + side, !leaf),
          ),
      )
  }
  return h.div.children(
    configuration(h, reading),
    h.div.class("as-tracks").children(card("North"), card("South")),
    h.dl
      .class("as-comparison")
      .attrs({ role: "status", "aria-atomic": "true" })
      .children(
        field(
          h,
          "north !== south",
          reading.distinct === undefined ? unavailable : String(reading.distinct),
        ),
        field(
          h,
          "JSON.stringify(north) === JSON.stringify(south)",
          reading.equal === undefined ? unavailable : String(reading.equal),
        ),
      ),
  )
}

// Keep the virtual clock and the engine in the same scope. Changing the
// third leaf closes any pending timer before registering the next Signal.
const signalSession = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let generation = 0
  const start = Effect.fnUntraced(function* (variant: Variant) {
    const session = variant + ":" + generation++
    const scope = yield* Scope.fork(parent)
    const services = yield* Layer.buildWithScope(
      StatechartEngine.layerMemory.pipe(Layer.provideMerge(clock)),
      scope,
    )
    const send = yield* Effect.provide(openSignal(variant, session), services)
    return {
      scope,
      variant,
      dispatch: (command: string, target?: string) => Effect.provide(send(command, target), services),
    }
  })
  let current = yield* start("ManualHold")
  return Effect.fnUntraced(function* (command: string, target?: string) {
    const selected = variants.find((name) => name === command)
    if (selected) {
      yield* Scope.close(current.scope, Exit.void)
      current = yield* start(selected)
    }
    const { variant, dispatch } = current
    const reading = yield* dispatch(selected ? "start" : command, target)
    return ((h) => signal(h, variant, reading)) satisfies Draw
  })
})

const trackSession = Effect.gen(function* () {
  const services = yield* Layer.build(StatechartEngine.layerMemory)
  const send = yield* Effect.provide(openInterlocking, services)
  return (command: string) =>
    Effect.map(send(command), (reading) => ((h) => tracks(h, reading)) satisfies Draw)
})

export const signalExplorable: Explorable = {
  _tag: "Explorable",
  outcome: 'When the instance enters `ManualHold`, `snapshot._tag` is still `"Running"`.',
  ...instrument(
    "signal",
    "Leaf Lifetime and Running vs. Terminal",
    () => Effect.runSync(Effect.scoped(Effect.flatMap(signalSession, (dispatch) => dispatch("start")))),
    () => signalSession,
  ),
}

export const interlockingExplorable: Explorable = {
  _tag: "Explorable",
  outcome:
    'Both `NorthboundWaiting` and `SouthboundWaiting` can be active on the same snapshot, both serialize to the exact same wire JSON (`{"_tag":"Waiting"}`).',
  ...instrument(
    "interlocking",
    'Two "Waiting" Leaves on One Snapshot',
    () => Effect.runSync(Effect.scoped(Effect.flatMap(trackSession, (dispatch) => dispatch("start")))),
    () => trackSession,
  ),
}
