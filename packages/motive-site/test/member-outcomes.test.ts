import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Cause, Exit } from "effect"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { describe, RolloutLab } from "../src/demos/memberOutcomes/simulation.js"
import { memberOutcomes } from "../src/lessons/wave2c/memberOutcomes.js"
import { playgroundSummary } from "../src/playground/PlaygroundExamples.js"

const prefix = "member-outcomes-and-aggregate-barriers"

it("sends to the keyed child, retains its Exit and rejects further mail without a commit", () => {
  const lab = new RolloutLab()
  const initial = lab.read()
  expect(initial.members.map((m) => m.key)).toEqual(["ap-south", "eu-west", "us-east"])
  expect(initial.token).toBeDefined()
  lab.dispatch("Finish:eu-west")
  expect(lab.history.slice(1)).toMatchObject([
    { seq: 2, stimulus: "FinishRegion", mail: "Finish → eu-west" },
    { seq: 3, stimulus: "ChildOutcome(eu-west)", rows: [{ rule: "Regions.MemberDone" }] },
  ])
  const after = lab.read()
  expect(after).toMatchObject({
    phase: "RollingOut",
    token: initial.token,
    progress: ["eu-west"],
    members: [
      { state: "Deploying", seq: 1, slot: "Running" },
      { state: "Ready", seq: 2, slot: "Settled" },
      { state: "Deploying", seq: 1, slot: "Running" },
    ],
  })
  expect(JSON.parse(after.json!)).toEqual({ "eu-west": { _tag: "Success", value: "deployed" } })
  const frame = lab.parent.frame
  lab.dispatch("Again:eu-west")
  expect(lab.diagnostic).toEqual({ tag: "SendTargetMustBeRunning", key: "eu-west" })
  expect(lab.parent.frame).toBe(frame)
  expect(lab.read()).toEqual(after)
  expect(lab.history).toHaveLength(3)
})

it.each([
  ["Finish", "MemberDone", Exit.succeed("deployed")],
  ["Reject", "MemberError", Exit.fail("quota")],
  ["Defect", "MemberDefect", Exit.die("Adapter offline")],
  [
    "Mixed",
    "MemberDefect",
    Exit.failCause(Cause.combine(Cause.fail("quota"), Cause.die("Adapter offline"))),
  ],
] as const)(
  "commits the last %s and the barrier in order, preserving all reasons",
  (action, channel, expected) => {
    const lab = new RolloutLab()
      .dispatch("Finish:eu-west")
      .dispatch("Reject:us-east")
      .dispatch(action + ":ap-south")
    const reading = lab.read()
    expect(reading.phase).toBe("Reviewed")
    expect(reading.token).toBeUndefined()
    expect(reading.progress).toEqual(["eu-west", "us-east", "ap-south"])
    expect(Object.keys(reading.exits)).toEqual(["ap-south", "eu-west", "us-east"])
    expect(reading.exits["eu-west"]).toEqual(Exit.succeed("deployed"))
    expect(reading.exits["us-east"]).toEqual(Exit.fail("quota"))
    expect(reading.exits["ap-south"]).toEqual(expected)
    expect(lab.history.at(-1)).toMatchObject({
      seq: reading.seq,
      rows: [
        { index: 1, rule: "Regions." + channel, exits: [] },
        { index: 2, rule: "Regions.Done", exits: ["RollingOut"], entries: ["Reviewed"] },
      ],
    })
  },
)

it("encodes both reasons of a mixed failure in the aggregate record", () => {
  const reading = new RolloutLab()
    .dispatch("Finish:eu-west")
    .dispatch("Reject:us-east")
    .dispatch("Mixed:ap-south")
    .read()
  expect(describe(reading.exits["ap-south"]!)).toBe("Failure · quota / Defect · Adapter offline")
  expect(JSON.parse(reading.json!)["ap-south"]).toEqual({
    _tag: "Failure",
    cause: [
      { _tag: "Fail", error: "quota" },
      { _tag: "Die", defect: "Adapter offline" },
    ],
  })
})

it("retires the token on the last defect even when Done is already queued", () => {
  const lab = new RolloutLab().dispatch("Finish:us-east").dispatch("Reject:eu-west")
  const token = lab.read().token
  lab.dispatch("Halt")
  expect(lab.read().token).toBe(token)
  lab.dispatch("Defect:ap-south")
  expect(lab.history.at(-1)?.rows).toEqual([
    { index: 1, rule: "Regions.MemberDefect", exits: ["RollingOut"], entries: ["Halted"] },
  ])
  expect(lab.read()).toMatchObject({
    phase: "Halted",
    token: undefined,
    json: undefined,
    progress: ["us-east", "eu-west", "ap-south"],
  })
})

it.each([
  ["Record", "Abort", "Aborted"],
  ["Halt", "Defect:eu-west", "Halted"],
  ["Unhandled", "Defect:eu-west", "Escalated"],
  ["Unhandled", "Mixed:eu-west", "Escalated"],
])("cancels outstanding peers on %s / %s", (policy, command, phase) => {
  const lab = new RolloutLab().dispatch(policy).dispatch("Finish:us-east").dispatch(command)
  const result = lab.read()
  expect(result).toMatchObject({ phase, token: undefined, json: undefined })
  expect(result.members.map((m) => m.state)).toEqual([
    "Cancelled",
    command === "Abort" ? "Cancelled" : "Escalated",
    "Ready",
  ])
  expect(result.members.every((m) => m.slot === "Retired")).toBe(true)
  expect(lab.history.flatMap((item) => item.rows.map((row) => row.rule))).not.toContain("Regions.Done")
})

it("passes an empty record to Reviewed in the arming commit", () => {
  const lab = new RolloutLab().dispatch("Empty")
  expect(lab.read()).toMatchObject({ phase: "Reviewed", seq: 1, members: [], json: "{}" })
  expect(lab.history).toMatchObject([
    {
      rows: [
        { rule: "boot", entries: ["Rollout", "RollingOut"] },
        { rule: "Regions.Done", entries: ["Reviewed"] },
      ],
    },
  ])
  expect(lab.dispatch("Reset").read()).toEqual(new RolloutLab().read())
})

it("publishes the actual lab module and keeps the old section links", async () => {
  const { lesson } = memberOutcomes
  expect(lesson.proseSections.map(({ id, headingAlias }) => [id, headingAlias])).toEqual([
    ["keyed-mail-and-member-outcomes", "beat-1"],
    ["member-channels-and-order", "beat-2"],
    ["aggregate-exit-record", "beat-3"],
    ["barrier", undefined],
  ])
  const source = readFileSync(
    join(import.meta.dirname, "../src/demos/memberOutcomes/rollout.ts"),
    "utf8",
  ).trimEnd()
  const generated =
    "// Generated by member-outcomes.test.ts --update.\nexport const rolloutSource = `" + source + "`\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2c/rolloutSource.ts")
  expect(lesson.proseSections[0]!.blocks.find((b) => b._tag === "Code")).toMatchObject({ code: source })
})

it.each(["01", "02", "03"])(
  "opens the standalone rollout %s with its original source and guide",
  async (suffix) => {
    const browser = createBrowserCatalog()
    const example = prefix + "-" + suffix
    await browser.loader(SiteRoute.Playground({ search: { example } }))!()
    const program = browser.catalog.getPlaygroundExample(example)!
    expect(program).toMatchObject({
      id: example,
      mode: "browser",
      filename: prefix + ".ts",
      lessonId: "multiplicity/" + prefix,
      lessonAnchor: memberOutcomes.lesson.proseSections[Number(suffix) - 1]!.id,
    })
    expect(program.beatId).toBeUndefined()
    expect(program.summary).toBe(playgroundSummary(program))
    expect(program.sourceCode).toBe(
      readFileSync(
        join(import.meta.dirname, "../src/lessons/wave2c/charts/regions" + suffix + ".ts"),
        "utf8",
      ),
    )
    expect(browser.catalog.sourceIdentities[example]).toBeTruthy()
  },
)
