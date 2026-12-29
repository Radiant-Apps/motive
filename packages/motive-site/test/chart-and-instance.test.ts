import { Statechart } from "@radiantops/motive"
import { Effect, Option, Stream } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  createDoorLab,
  dispatchDoorLab,
  disposeDoorLab,
  readDoors,
} from "../src/demos/doorInstances/runtime.js"
import { DoorChart } from "../src/lessons/wave2a/charts/door.js"
import { SwitchChart, live } from "../src/lessons/wave2f/charts/switch.js"
import { SiteApp } from "../src/pages/SiteApp.js"

function setup() {
  let lab = createDoorLab()
  onTestFinished(() => disposeDoorLab(lab))
  return {
    get lab() {
      return lab
    },
    read: () => readDoors(lab),
    dispatch: (command: string) => {
      lab = dispatchDoorLab(lab, command)
      return lab.log[0]!
    },
  }
}

const unborn = { _tag: "Unborn", errorTag: "InstanceNotStarted" }
const initial = { runningCount: 0, front: unborn, secondFront: unborn, back: unborn }
const lobby = {
  _tag: "Running",
  instanceId: "front-door",
  location: "Main lobby",
  seq: 1,
  leaf: "Closed.Locked",
  configuration: ["", "Closed", "Closed.Locked"],
}

it("addresses three distinct clients without starting either door by observation or command", async () => {
  const { lab, read, dispatch } = setup()
  expect(lab.front).not.toBe(lab.secondFront)
  expect(lab.front.id).toBe(lab.secondFront.id)
  expect(read()).toEqual(initial)
  expect(dispatch("front-read").result).toBe("Fail(InstanceNotStarted)")
  expect(dispatch("back-read").result).toBe("Fail(InstanceNotStarted)")
  expect(dispatch("front:UnlockDoor")).toMatchObject({
    call: "front.send.UnlockDoor()",
    result: "NotStarted",
  })
  expect(dispatch("back:OpenDoor").result).toBe("NotStarted")
  const selection = DoorChart.select()
  const missing = async <A, E>(call: Effect.Effect<A, E>) =>
    expect(await Effect.runPromise(Effect.result(call))).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "InstanceNotStarted" },
    })
  await missing(lab.front.read(selection))
  await missing(Stream.runHead(lab.front.changes))
  await missing(Stream.runHead(lab.front.observe(selection)))
  await missing(lab.front.awaitTerminal)
  await missing(lab.front.send.UnlockDoor({}, { discard: true }))
  expect(read()).toEqual(initial)
  expect(Effect.runSync(lab.front.timeline()).entries).toEqual([])
})

it("preserves the birth input and current position across retries, aliases and refusals", () => {
  const { dispatch, read } = setup()
  expect(dispatch("start-front-lobby").result).toBe("Started (#1)")
  const started = { runningCount: 1, front: lobby, secondFront: lobby, back: unborn }
  expect(read()).toEqual(started)
  expect(dispatch("start-front-lobby").result).toBe("AlreadyStarted (#1, unchanged)")
  expect(dispatch("start-front-dock").result).toBe("Fail(InputMismatch)")
  expect(read()).toEqual(started)
  dispatch("use-second")
  expect(dispatch("front:UnlockDoor")).toMatchObject({
    call: "secondFront.send.UnlockDoor()",
    result: "Handled (#2 · Closed.Unlocked)",
  })
  const unlocked = {
    ...lobby,
    seq: 2,
    leaf: "Closed.Unlocked",
    configuration: ["", "Closed", "Closed.Unlocked"],
  }
  expect(dispatch("front-read")).toMatchObject({
    call: "secondFront.snapshot",
    result: '#2 · Closed.Unlocked ("Main lobby")',
  })
  expect(dispatch("start-front-lobby").result).toBe("AlreadyStarted (#2, unchanged)")
  expect(dispatch("front:UnlockDoor").result).toBe("Refused (#2 unchanged)")
  expect(read()).toEqual({ ...started, front: unlocked, secondFront: unlocked })
  expect(dispatch("start-back-alley").result).toBe("Started (#1)")
  const back = { ...lobby, instanceId: "back-door", location: "Service alley" }
  expect(read()).toEqual({ runningCount: 2, front: unlocked, secondFront: unlocked, back })
  dispatch("use-front")
  expect(dispatch("front:OpenDoor").result).toBe("Handled (#3 · Open)")
  expect(dispatch("front:CloseDoor").result).toBe("Handled (#4 · Closed.Locked)")
  const closed = { ...lobby, seq: 4 }
  expect(read()).toEqual({ runningCount: 2, front: closed, secondFront: closed, back })
  expect(dispatch("back:UnlockDoor").result).toBe("Handled (#2 · Closed.Unlocked)")
  expect(dispatch("back:LockDoor").result).toBe("Handled (#3 · Closed.Locked)")
  expect(read().front).toEqual(closed)
})

it("starts and retries through the selected front handle without changing the other door", () => {
  const { dispatch, read } = setup()
  dispatch("use-second")
  const call = 'secondFront.start({ location: "Main lobby" })'
  expect(dispatch("start-front-lobby")).toMatchObject({ door: "front", call, result: "Started (#1)" })
  expect(dispatch("start-front-lobby")).toMatchObject({ call, result: "AlreadyStarted (#1, unchanged)" })
  expect(dispatch("start-front-dock")).toMatchObject({
    call: 'secondFront.start({ location: "Loading dock" })',
    result: "Fail(InputMismatch)",
  })
  expect(read()).toEqual({ runningCount: 1, front: lobby, secondFront: lobby, back: unborn })
  dispatch("use-front")
  expect(dispatch("start-front-lobby")).toMatchObject({
    call: 'front.start({ location: "Main lobby" })',
    result: "AlreadyStarted (#1, unchanged)",
  })
})

it("closes the old scope, clears the five-call log and allows a different first input", () => {
  const demo = setup()
  const old = demo.lab
  demo.dispatch("use-second")
  demo.dispatch("start-front-lobby")
  for (let i = 0; i < 6; i++) demo.dispatch("front-read")
  expect(demo.lab.log).toHaveLength(5)
  expect(demo.lab.log.every(({ call }) => call === "secondFront.snapshot")).toBe(true)
  demo.dispatch("Reset")
  expect(old.scope.state._tag).toBe("Closed")
  expect(demo.lab.front).not.toBe(old.front)
  expect(demo.lab.activeFrontHandle).toBe("front")
  expect(demo.lab.log).toEqual(old.log)
  expect(demo.read()).toEqual(initial)
  expect(demo.dispatch("start-front-dock").result).toBe("Started (#1)")
  expect(demo.dispatch("start-front-lobby").result).toBe("Fail(InputMismatch)")
  expect(demo.read().secondFront).toEqual({ ...lobby, location: "Loading dock" })
})

it("allows implicit birth only on send for a machine without input", () => {
  Effect.runSync(
    Effect.gen(function* () {
      const client = (yield* SwitchChart.client)(Statechart.id("porch"))
      expect(yield* Effect.result(client.snapshot)).toMatchObject({
        failure: { _tag: "InstanceNotStarted" },
      })
      expect(yield* client.send.Toggle()).toEqual({
        _tag: "Handled",
        outcome: "Handled",
        position: { chart: "Switch", instance: "porch", seq: 2 },
      })
    }).pipe(Effect.provide(live)),
  )
})

it("server-renders the folded definition and three unborn handles in the second section", async () => {
  const catalog = createSiteCatalog()
  const id = "state-modeling/chart-and-instance"
  const initialRoute = Option.getOrThrow(SiteRoute.parse("/docs/" + id))
  const { html, failures, state } = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }),
  )
  expect(failures).toEqual([])
  expect(HtmlServer.serializeState(state)).not.toContain("finalizerKey")
  expect(catalog.getLesson(id)).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const article = html.slice(html.indexOf("<article"), html.indexOf("</article>"))
  expect(article).not.toMatch(/ms-lesson-stage|ms-exercises|ms-eyebrow|\u2014/u)
  expect(article).toMatch(/<details[^>]*class="ms-source-fold"[^>]*>/u)
  expect(article).not.toMatch(/<details[^>]* open/u)
  const second = article.slice(
    article.indexOf('id="addressed-handles"'),
    article.indexOf('id="starting-an-instance"'),
  )
  const lab = second.slice(
    second.indexOf('data-explorable="doorInstances"'),
    second.indexOf('class="di-log"'),
  )
  expect(second).not.toContain("ms-code-scroll")
  expect(lab).toContain("Door: Closed (Locked ⇄ Unlocked) ⇄ Open")
  expect(lab).toMatch(/data-command="use-second".*data-command="start-front-lobby"/su)
  expect(lab.match(/class="di-feedback"/gu)).toHaveLength(1)
  expect(lab).toContain("0 running")
  expect(lab.match(/InstanceNotStarted/gu)).toHaveLength(3)
  expect(lab).not.toContain("Closed.Locked")
})
