import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Statechart } from "@radiantops/motive"
import { compile, Identity } from "@radiantops/motive/driver"
import { expect, it } from "vitest"
import { Boundary, RulesRun } from "../src/demos/placements/model.js"
import { componentDefinitionsAndPlacements } from "../src/lessons/wave2d/componentDefinitionsAndPlacements.js"
import { Player, Toggle, chart, transport } from "../src/lessons/wave2d/charts/playback02.js"

it("keeps the placed class as the root of each compiled path", () => {
  expect(chart.paths.get(Player.Playing)).toBe("Player.Playing")
  expect([...chart.paths.values()]).toEqual(["", "Player", "Player.Paused", "Player.Playing"])
  const root = Statechart.make(Player, { accepts: [Toggle] })
  expect([...root.paths.values()]).toEqual(["", "Paused", "Playing"])
  expect(compile(transport).nodes.map((node) => node.path)).toEqual([
    "",
    "Track",
    "Track.Paused",
    "Track.Playing",
  ])
})

it("delivers the exact Send intent once and keeps the parent and child sequences independent", () => {
  const pair = new Boundary()
  const { inline, remote, child } = pair
  expect(inline.snapshot.children).toHaveLength(0)
  expect(child.snapshot.instanceId).toBe(Identity.child(remote.snapshot.children[0]!))
  pair.deliver()
  pair.send()
  expect(inline.snapshot).toMatchObject({ seq: 2, configuration: ["", "Player", "Player.Playing"] })
  expect(inline.trace.at(-1)?.step?.plan).toEqual([])
  expect(remote.snapshot.seq).toBe(2)
  expect(pair.pending).toBe(remote.trace.at(-1)?.step?.plan.find((i) => i._tag === "Send"))
  expect(pair.pending).toMatchObject({ address: "Toggle", event: { _tag: "Toggle" } })
  expect(child.snapshot).toMatchObject({ seq: 1, configuration: ["", "Track", "Track.Paused"] })
  pair.send()
  pair.deliver()
  pair.deliver()
  expect(pair.pending).toBeUndefined()
  expect(child.snapshot).toMatchObject({ seq: 2, configuration: ["", "Track", "Track.Playing"] })
  expect(remote.snapshot.seq).toBe(2)
  pair.send()
  expect(inline.snapshot.configuration.at(-1)).toBe("Player.Paused")
  expect(child.snapshot.configuration.at(-1)).toBe("Track.Playing")
  pair.deliver()
  expect(child.snapshot.configuration.at(-1)).toBe("Track.Paused")
})

it("uses the winning rule from the step, including when its leaf has already exited", () => {
  const rules = new RulesRun("guarded")
  expect(rules.reading).toMatchObject({ seq: 1, locked: false, blocked: 0, selection: "None" })
  rules.send("lock")
  rules.send("toggle")
  expect(rules.reading).toMatchObject({
    seq: 3,
    tier: "host",
    guarded: true,
    locked: true,
    blocked: 1,
    path: "Player.Paused",
  })
  rules.send("lock")
  rules.send("toggle")
  expect(rules.reading).toMatchObject({
    tier: "definition",
    locked: false,
    selection: "Some",
    path: "Player.Playing",
  })
  rules.send("lock")
  rules.send("toggle")
  expect(rules.reading).toMatchObject({
    seq: 7,
    tier: "leaf",
    locked: true,
    blocked: 1,
    selection: "None",
    path: "Player.Paused",
  })
})

it("extends Reset without shadowing Toggle and refuses an unguarded override at Player", () => {
  const extended = new RulesRun("reset")
  extended.send("toggle")
  expect(extended.reading?.tier).toBe("definition")
  extended.send("reset")
  expect(extended.reading).toMatchObject({ tier: "host", guarded: false, path: "Player.Paused" })
  const broken = new RulesRun("unguarded")
  expect(broken.failure).toMatchObject({ _tag: "HostArmMustNotShadowDefinitionArm", detail: "Player" })
  expect(broken.run).toBeUndefined()
  broken.send("toggle")
  expect(broken.reading).toBeUndefined()
})

it("keeps the displayed host module in sync and links each original program to its section", () => {
  const { lesson, examples } = componentDefinitionsAndPlacements
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const sections = lesson.proseSections.slice(0, 3)
  expect(sections.map((s) => s.headingAlias)).toEqual(["beat-1", "beat-2", "beat-3"])
  expect(examples.map((e) => e.lessonAnchor)).toEqual(sections.map((s) => s.id))
  const blocks = sections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const source = readFileSync(join(import.meta.dirname, "../src/demos/placements/host.ts"), "utf8")
  expect(blocks.find((b) => b._tag === "Code" && b.filename === "playback-host.ts")).toMatchObject({
    code: source.trimEnd().replace("../../lessons/wave2d/charts/playback03.js", "./playback-extensions.js"),
  })
})
