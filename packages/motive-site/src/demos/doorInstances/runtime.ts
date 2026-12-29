import { Statechart } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Result, Scope } from "effect"
import { Door, DoorChart, live } from "../../lessons/wave2a/charts/door.js"

const handles = Effect.gen(function* () {
  const makeDoor = yield* DoorChart.client
  return {
    front: makeDoor(Statechart.id("front-door")),
    secondFront: makeDoor(Statechart.id("front-door")),
    back: makeDoor(Statechart.id("back-door")),
  }
})

type Handles = Effect.Success<typeof handles>
type Entry = {
  readonly door?: "front" | "back"
  readonly call: string
  readonly result: string
  readonly tone: "ok" | "warn" | "error" | "muted"
}
export interface DoorLab extends Handles {
  readonly scope: Scope.Closeable
  readonly activeFrontHandle: "front" | "secondFront"
  readonly log: readonly Entry[]
}

export function createDoorLab(): DoorLab {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const clients = Effect.runSync(Effect.provide(handles, context))
  return {
    scope,
    ...clients,
    activeFrontHandle: "front",
    log: [
      {
        call: "DoorChart.toLayer() registered on StatechartEngine.layerMemory",
        result: "0 running",
        tone: "muted",
      },
    ],
  }
}

export function disposeDoorLab(lab: DoorLab) {
  Effect.runSync(Scope.close(lab.scope, Exit.void))
}

export function probeHandle(client: Handles["front"]) {
  const read = Effect.runSync(Effect.result(client.snapshot))
  if (Result.isFailure(read)) {
    if (read.failure._tag !== "InstanceNotStarted") throw read.failure
    return { _tag: "Unborn", errorTag: read.failure._tag } as const
  }
  const frame = read.success
  return {
    _tag: "Running",
    seq: frame.seq,
    instanceId: frame.instanceId,
    configuration: frame.configuration,
    leaf: frame.configuration.at(-1)!,
    location: Option.getOrThrow(frame.at(Door)).location,
  } as const
}

export function readDoors(lab: DoorLab) {
  const front = probeHandle(lab.front)
  const secondFront = probeHandle(lab.secondFront)
  const back = probeHandle(lab.back)
  const runningCount = [front, back].filter((door) => door._tag === "Running").length
  return { front, secondFront, back, runningCount }
}

export const events = ["UnlockDoor", "OpenDoor", "CloseDoor", "LockDoor"] as const
export const starts = {
  "start-front-lobby": "Main lobby",
  "start-front-dock": "Loading dock",
  "start-back-alley": "Service alley",
} as const

function record(
  lab: DoorLab,
  door: "front" | "back",
  call: string,
  result: string,
  tone: Entry["tone"],
): DoorLab {
  return { ...lab, log: [{ door, call, result, tone }, ...lab.log.slice(0, 4)] }
}

export function dispatchDoorLab(lab: DoorLab, command: string): DoorLab {
  if (command === "Reset") {
    disposeDoorLab(lab)
    return createDoorLab()
  }
  if (command === "use-front" || command === "use-second")
    return { ...lab, activeFrontHandle: command === "use-front" ? "front" : "secondFront" }

  const door = command === "start-back-alley" || command.startsWith("back") ? "back" : "front"
  const name = door === "back" ? "back" : lab.activeFrontHandle
  const client = lab[name]
  if (command === "start-front-lobby" || command === "start-front-dock" || command === "start-back-alley") {
    const location = starts[command]
    const call = `${name}.start({ location: "${location}" })`
    const start = Effect.runSync(Effect.result(client.start({ location })))
    if (Result.isFailure(start)) return record(lab, door, call, `Fail(${start.failure._tag})`, "error")
    const { outcome, position } = start.success
    const first = outcome === "Started"
    return record(
      lab,
      door,
      call,
      `${outcome} (#${position.seq}${first ? "" : ", unchanged"})`,
      first ? "ok" : "warn",
    )
  }

  if (command === "front-read" || command === "back-read") {
    const call = name + ".snapshot"
    const frame = probeHandle(client)
    return frame._tag === "Unborn"
      ? record(lab, door, call, `Fail(${frame.errorTag})`, "error")
      : record(lab, door, call, `#${frame.seq} · ${frame.leaf} ("${frame.location}")`, "ok")
  }

  const tag = events.find((event) => command === door + ":" + event)
  if (!tag) return lab
  const call = `${name}.send.${tag}()`
  const sent = Effect.runSync(client.send[tag]())
  if (sent.outcome === "NotStarted") return record(lab, door, call, sent.outcome, "warn")
  const frame = Effect.runSync(client.snapshot)
  return sent.outcome === "Handled"
    ? record(lab, door, call, `Handled (#${sent.position.seq} · ${frame.configuration.at(-1)})`, "ok")
    : record(lab, door, call, `Refused (#${frame.seq} unchanged)`, "warn")
}
