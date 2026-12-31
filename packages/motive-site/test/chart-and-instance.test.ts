// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { AccessGateChart } from "../src/demos/chart-and-instance/accessGate.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const catalog = createSiteCatalog()
const props = {
  catalog,
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/state-modeling/chart-and-instance")),
}
async function rendered() {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  onTestFinished(() => host.remove())
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  return { host, page }
}
const gates = ["north-lobby", "server-room"]
const leaves = ["Secured", "Unlocked", "Decommissioned"]

it("runs two gates apart on one registration, shows a refusal, and starts both again", async () => {
  const { host, page } = await rendered()
  const scope = Scope.makeUnsafe()
  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  const plate = host.querySelector('[data-explorable="gate-instances"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const open = () =>
    chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command)
  const readout = () =>
    [...plate.querySelectorAll('[role="status"] > span')].map((gate) =>
      [...gate.children].map((part) => part.textContent.trim()).join(" "),
    )
  /** Both drawings have to say the same, so each fact is read from the two together. */
  const drawn = () =>
    [...plate.querySelectorAll("svg")].map((view) => ({
      seqs: [...view.querySelectorAll("text")].flatMap(({ textContent }) =>
        /^#\d+$/u.test(textContent) ? [textContent] : [],
      ),
      lit: [...view.querySelectorAll(".ci-score")].flatMap((zone, i) =>
        zone.hasAttribute("data-on") ? [gates[Math.floor(i / 3)] + " " + leaves[i % 3]] : [],
      ),
      badges: [...view.querySelectorAll('[data-in="true"] .ci-value')].map((value) => value.textContent),
      refused: [...view.querySelectorAll(".ci-detent")].map((zone) => zone.getAttribute("data-refused")),
      rolls: [...view.querySelectorAll(".iso-ball")].map((ball) => ball.getAttribute("data-roll")),
    }))
  const shown = () => {
    const [wide, stacked] = drawn()
    expect(stacked).toEqual(wide)
    return { readout: readout(), open: open(), ...wide }
  }
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()

  const opening = {
    readout: ["north-lobby #1 Secured openCount=0", "server-room #1 Secured openCount=0"],
    open: ["Lobby: Swipe L2", "Lobby: Decommission", "Vault: Swipe L2", "Vault: Swipe L3", "Reset"],
    seqs: ["#1", "#1"],
    lit: ["north-lobby Secured", "server-room Secured"],
    badges: [],
    refused: [null, null],
    rolls: [null, null],
  }
  expect(shown()).toEqual(opening)
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  expect(shown()).toEqual(opening)

  press("Lobby: Swipe L2")
  const lobby = 'north-lobby #2 Unlocked openCount=1 badgeId="A-104"'
  const swiped = {
    readout: [lobby, "server-room #1 Secured openCount=0"],
    open: ["Lobby: Latch", "Lobby: Decommission", "Vault: Swipe L2", "Vault: Swipe L3", "Reset"],
    seqs: ["#2", "#1"],
    lit: ["north-lobby Unlocked", "server-room Secured"],
    badges: ['"A-104"'],
    refused: [null, null],
    rolls: ["Secured-Unlocked", null],
  }
  await expect.poll(shown).toEqual(swiped)

  // The same badge is refused by the other gate, and that gate neither moves nor counts.
  press("Vault: Swipe L2")
  const refusal = {
    ...swiped,
    readout: [lobby, "server-room #1 Secured openCount=0 Refused"],
    refused: [null, "once"],
  }
  await expect.poll(shown).toEqual(refusal)
  press("Vault: Swipe L2")
  await expect.poll(shown).toEqual({ ...refusal, refused: [null, "again"] })

  press("Vault: Swipe L3")
  const vault = 'server-room #2 Unlocked openCount=1 badgeId="V-901"'
  await expect.poll(shown).toEqual({
    readout: [lobby, vault],
    open: ["Lobby: Latch", "Lobby: Decommission", "Vault: Latch", "Reset"],
    seqs: ["#2", "#2"],
    lit: ["north-lobby Unlocked", "server-room Unlocked"],
    badges: ['"A-104"', '"V-901"'],
    refused: [null, null],
    rolls: ["Secured-Unlocked", "Secured-Unlocked"],
  })
  press("Lobby: Latch")
  await expect
    .poll(shown)
    .toMatchObject({ readout: ["north-lobby #3 Secured openCount=1", vault], badges: ['"V-901"'] })

  press("Lobby: Decommission")
  // The second press is on a chip that is no longer open.
  press("Lobby: Decommission")
  const ended = {
    readout: ["north-lobby #4 Decommissioned openCount=1 Done", vault],
    open: ["Vault: Latch", "Reset"],
    lit: ["north-lobby Decommissioned", "server-room Unlocked"],
    rolls: ["Secured-Decommissioned", "Secured-Unlocked"],
  }
  await expect.poll(shown).toMatchObject(ended)
  press("Lobby: Swipe L2")
  press("Vault: Latch")
  await expect.poll(readout).toEqual([ended.readout[0], "server-room #3 Secured openCount=1"])
  press("Vault: Swipe L3")
  await expect
    .poll(readout)
    .toEqual([ended.readout[0], 'server-room #4 Unlocked openCount=2 badgeId="V-901"'])

  press("Reset")
  await expect.poll(shown).toEqual(opening)
  press("Lobby: Decommission")
  await expect.poll(shown).toMatchObject({
    readout: ["north-lobby #2 Decommissioned openCount=0 Done", opening.readout[1]],
    rolls: ["Secured-Decommissioned", null],
  })
})

it("labels the plates with values from the chart and nothing else", async () => {
  const { host } = await rendered()
  const words = (name: string) =>
    [...host.querySelectorAll(`[data-explorable="${name}"] svg`)].map((view) =>
      [...view.querySelectorAll("text")]
        .filter((text) => !text.closest('[data-in="false"]'))
        .map((text) => text.textContent)
        .sort(),
    )
  const carriage = ["#1", "Secured", "Unlocked", "Decommissioned", "badgeId", "openCount", '"0"']
  const instances = [
    ["AccessGate", ...carriage, "north-lobby", "minLevel 1"],
    [...carriage, "server-room", "minLevel 3"],
  ].flat()
  expect(words("gate-instances")).toEqual([instances.sort(), instances])
  const boundary = [
    ["Birth", '"server-room"', "zone", '"Vault"', "minLevel", '"3"', "openCount", '"0"', "#1 Secured"],
    ["start()", "Started", "AlreadyStarted", "InputMismatch"],
    ["accepts", "SwipeBadge", "Latch", "Decommission", "ClearBolt"],
  ].flat()
  expect(words("birth-boundary")).toEqual([boundary.sort(), boundary])
  expect(host.querySelector('[data-explorable="birth-boundary"]')!.getAttribute("role")).toBe("img")
})

const quoted = (filename: string) => {
  const blocks = catalog
    .getLesson("state-modeling/chart-and-instance")!
    .proseSections.flatMap((section) => section.blocks)
  const code = blocks.flatMap((block) =>
    block._tag === "Code" && block.filename === filename ? [block.code] : [],
  )
  expect(code).toHaveLength(1)
  return code[0]!
}

it("quotes the chart that its plates run", () => {
  const file = readFileSync(
    join(import.meta.dirname, "../src/demos/chart-and-instance/accessGate.ts"),
    "utf8",
  )
  const bare = (code: string) => code.replaceAll(/[\s,]/gu, "")
  expect(bare(quoted("access-gate.ts"))).toBe(bare(file))
})

const live = AccessGateChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

it("gets the answers that the printed program says it gets", async () => {
  // The program has no types in it, so without its imports and exports it runs as it is printed.
  const body = quoted("run-gates.ts").replaceAll(/^import .*$|^export /gmu, "") + "\nreturn program"
  // oxlint-disable-next-line typescript/no-implied-eval -- The page's own code has to run, not a copy of it.
  const load = new Function("Effect", "Layer", "Statechart", "StatechartEngine", "AccessGateChart", body)
  const program: Effect.Effect<unknown> = load(Effect, Layer, Statechart, StatechartEngine, AccessGateChart)
  expect(await Effect.runPromise(program)).toMatchObject({
    beforeBirth: { outcome: "NotStarted" },
    started: { outcome: "Started", position: { seq: 1 } },
    repeat: { outcome: "AlreadyStarted" },
    lobbyAck: { outcome: "Handled", position: { seq: 2 } },
    vaultAck: { outcome: "Refused" },
  })
})

it("answers births, commands and private events as the page's tables say", async () => {
  const swipe = { badgeId: "A-104", level: 2 }
  const answers = Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    const gate = (yield* AccessGateChart.client)(Statechart.id("gate"))
    const raw = (event: unknown) => Effect.flip(engine.send("AccessGate", "gate", event))
    const invalid = yield* Effect.flip(gate.start({ zone: "" }))
    const unborn = {
      send: yield* gate.send.SwipeBadge(swipe),
      discarded: yield* Effect.flip(gate.send.SwipeBadge(swipe, { discard: true })),
      snapshot: yield* Effect.flip(gate.snapshot),
    }
    return {
      invalid,
      unborn,
      first: yield* gate.start({ zone: "Lobby" }),
      again: yield* gate.start({ minLevel: 1, zone: "Lobby" }),
      conflict: yield* Effect.flip(gate.start({ zone: "Vault", minLevel: 3 })),
      idle: yield* gate.send.Latch(),
      empty: yield* raw({ _tag: "SwipeBadge", badgeId: "", level: 2 }),
      private: yield* raw({ _tag: "ClearBolt", badgeId: "A-104" }),
      unknown: yield* raw({ _tag: "Kick" }),
      still: (yield* gate.snapshot).seq,
      opened: yield* gate.send.SwipeBadge(swipe),
      interrupted: yield* gate.interrupt,
      ended: yield* Effect.flip(gate.send.Latch()),
      late: yield* gate.start({ zone: "Lobby" }),
      commands: Object.keys(gate.send).sort(),
    }
  })
  expect(await Effect.runPromise(answers.pipe(Effect.provide(live), Effect.scoped))).toMatchObject({
    invalid: { _tag: "MalformedInput" },
    unborn: {
      send: { _tag: "NotStarted", outcome: "NotStarted" },
      discarded: { _tag: "InstanceNotStarted" },
      snapshot: { _tag: "InstanceNotStarted" },
    },
    first: { outcome: "Started", position: { seq: 1 } },
    again: { outcome: "AlreadyStarted", position: { seq: 1 } },
    conflict: { _tag: "InputMismatch" },
    idle: { _tag: "Refused", outcome: "Refused" },
    empty: { _tag: "MalformedEvent" },
    private: { _tag: "EventTagMustBelongToChartAlphabet" },
    unknown: { _tag: "EventTagMustBelongToChartAlphabet" },
    still: 1,
    opened: { _tag: "Handled", outcome: "Handled", position: { seq: 2 } },
    ended: { _tag: "InstanceEnded", status: "interrupted" },
    late: { outcome: "AlreadyStarted" },
    commands: ["Decommission", "Latch", "SwipeBadge"],
  })
})

it("starts a gate without input by its first command, but not by a read", async () => {
  const Push = Schema.TaggedStruct("Push", {})
  const rules = Rules.of<typeof Turnstile>()
  class Turnstile extends State.Compound<Turnstile>()("Turnstile") {
    static states = States.make(() => [Locked, Open])
  }
  class Locked extends State.Atomic<Locked>()("Locked") {
    static rules = rules(this, ({ on }) => [on(Push, Open)])
  }
  class Open extends State.Atomic<Open>()("Open") {}
  const chart = Statechart.make(Turnstile, { accepts: [Push] })
  const answers = Effect.gen(function* () {
    const turnstile = (yield* chart.client)(Statechart.id("turnstile"))
    return {
      read: yield* Effect.flip(turnstile.snapshot),
      send: yield* turnstile.send.Push(),
      seq: (yield* turnstile.snapshot).seq,
    }
  })
  const engine = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
  expect(await Effect.runPromise(answers.pipe(Effect.provide(engine), Effect.scoped))).toMatchObject({
    read: { _tag: "InstanceNotStarted" },
    send: { outcome: "Handled" },
    seq: 2,
  })
})

it("names definitions and checks ids as the page says", () => {
  const service = Statechart.named(AccessGateChart, "ServiceGate")
  expect([AccessGateChart.name, service.name]).toEqual(["AccessGate", "ServiceGate"])
  expect(AccessGateChart.pipe(Statechart.named("ServiceGate")).name).toBe("ServiceGate")
  expect(Statechart.named(AccessGateChart, "AccessGate")).toBe(AccessGateChart)
  const isRoot = Schema.is(Statechart.RootInstanceId)
  const refused = ["", "\ud800", "\ufeffgate", "a\0b", "child-1", "x".repeat(256)]
  expect(refused.filter((id) => isRoot(id))).toEqual([])
  for (const id of refused) expect(() => Statechart.id(id)).toThrow("InvalidStatechartIdentity")
  expect(["north-lobby", "x".repeat(255)].every((id) => isRoot(id))).toBe(true)
})
