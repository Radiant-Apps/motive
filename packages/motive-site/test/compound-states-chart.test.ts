import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import { accepts, Command, input, Leaf } from "../src/demos/compound-states/reading.js"
import * as running from "../src/demos/compound-states/session.js"
import { quotedSession } from "./quotedSession.js"

const excerpts = new Map(
  createSiteCatalog()
    .getLesson("state-modeling/compound-states")!
    .proseSections.flatMap((section) => section.blocks)
    .flatMap((block) => (block._tag === "Code" ? [[block.filename, block.code] as const] : [])),
)

type Session = typeof running
const payloads: Readonly<Record<string, object>> = {
  Subscribe: { topic: "events" },
  Drain: { pending: 4 },
  Disconnect: { reason: "idle" },
  Reconnect: { leaseId: "L-18" },
  Renew: { leaseId: "L-18" },
  ReconnectStream: { leaseId: "L-18", topic: "alerts" },
}

/** Send commands to a chart, and read back what the page says about each one. */
function drive(session: Session, ...commands: readonly (string | readonly [string, object])[]) {
  let run = Effect.runSync(
    Simulator.make(session.SessionChart, { input, timers: { Heartbeat: "30 seconds" } }),
  )
  for (const command of commands) {
    const [tag, fields] = typeof command === "string" ? [command, payloads[command]] : command
    const event: Parameters<typeof run.send>[0] = JSON.parse(JSON.stringify({ _tag: tag, ...fields }))
    run = Result.getOrThrow(run.send(event))
  }
  const { snapshot } = run
  return {
    outcome: run.trace.at(-1)!.step?.outcome,
    active: snapshot.configuration.slice(1),
    lease: Option.getOrUndefined(snapshot.at(session.Online))?.leaseId,
    topic: Option.getOrUndefined(snapshot.at(session.Streaming))?.topic,
    timer: snapshot.timers.find(({ status }) => status === "Running")?.ref,
    snapshot,
  }
}

it("offers exactly the commands that the engine takes in each leaf", () => {
  const paths: Readonly<Record<Leaf, readonly string[]>> = {
    Standby: [],
    Streaming: ["Subscribe"],
    Draining: ["Subscribe", "Drain"],
    Offline: ["Disconnect"],
  }
  for (const leaf of Leaf.literals)
    expect([
      leaf,
      Command.literals.filter((tag) => drive(running, ...paths[leaf], tag).outcome === "Handled"),
    ]).toEqual([leaf, accepts[leaf]])
})

it("prints the chart that the plate runs", () => {
  // The page breaks its lines sooner than this repository's formatter does.
  const spaceless = (text: string) => text.replaceAll(/\s+|,(?=\s*[)\]}])/gu, "")
  const source = readFileSync(join(import.meta.dirname, "../src/demos/compound-states/session.ts"), "utf8")
  expect(spaceless(source)).toBe(spaceless(excerpts.get("session.ts")!))
})

/** Write one printed part into the chart, and load it beside the printed session.ts. */
async function printed(filename: string): Promise<Session> {
  const dir = mkdtempSync(join(tmpdir(), "printed-session-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, "session.ts")
  const code = quotedSession.get(filename)!(excerpts.get(filename)!)
  writeFileSync(file, code.replaceAll(/^(?=(?:class|const) )/gmu, "export "))
  return await import(file)
}

it("starts at the printed deep initial leaf, at birth and on Reset", async () => {
  const deep = await printed("deep-initial.ts")
  const path = ["Online", "Online.Channel", "Online.Channel.Standby"]
  expect(drive(deep).active).toEqual(path)
  expect(drive(deep, "Subscribe", "Reset")).toMatchObject({ outcome: "Handled", active: path })
})

it("fills every state that one printed pair list enters", async () => {
  const pairs = await printed("entry-pairs.ts")
  expect(drive(pairs, "Disconnect", "ReconnectStream")).toMatchObject({
    active: ["Online", "Online.Channel", "Online.Channel.Streaming"],
    lease: "L-18",
    topic: "alerts",
  })
})

it("keeps Online for Reset and ForceDrain, rebuilds it for Renew, and stops Disconnect at Draining", async () => {
  const domain = await printed("bubbling-and-domain.ts")
  const { timer } = drive(domain, "Subscribe")
  expect(timer).toBeDefined()
  const drained = (pending: number) => ["ForceDrain", { pending }] as const
  const draining = ["Online", "Online.Draining"]
  expect(drive(domain, "Subscribe", "Reset")).toMatchObject({
    active: ["Online", "Online.Channel", "Online.Channel.Standby"],
    lease: "L-17",
    timer,
  })
  expect(drive(domain, "Subscribe", drained(4))).toMatchObject({ active: draining, lease: "L-17", timer })
  const renewed = drive(domain, "Subscribe", "Renew")
  expect(renewed).toMatchObject({
    lease: "L-18",
    active: expect.arrayContaining(["Online.Channel.Standby"]),
  })
  expect(renewed.timer).toBeDefined()
  expect(renewed.timer).not.toEqual(timer)
  expect(drive(domain, drained(4), "Disconnect")).toMatchObject({ outcome: "Handled", active: draining })
  expect(drive(domain, drained(0), "Disconnect")).toMatchObject({ outcome: "Handled", active: ["Offline"] })
})
