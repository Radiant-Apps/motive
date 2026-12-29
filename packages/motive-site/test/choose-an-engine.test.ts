import { readFileSync } from "node:fs"
import { issues, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import { DocumentChart, DraftQueueChart, ToolbarChart } from "../src/demos/chooseAnEngine/charts.js"
import { split, wire } from "../src/demos/chooseAnEngine/instruments.js"
import { flight, incoming, operate, storeLost, unknown } from "../src/demos/chooseAnEngine/receipts.js"
import { threadSource } from "../src/demos/chooseAnEngine/source.js"
import { act, engines, facts, machines, start } from "../src/demos/chooseAnEngine/split.js"
import { Thread, ThreadChart } from "../src/demos/chooseAnEngine/thread.js"
import { chooseAnEngine } from "../src/lessons/chooseAnEngine.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"

function bench(...commands: string[]) {
  return commands.reduce(act, start())
}

describe("Split the App", () => {
  it("steps the menu and both sides of the post independently", () => {
    const opened = bench("menu")
    expect(facts(opened).open).toBe(true)
    const posting = act(opened, "send")
    expect(facts(posting)).toMatchObject({ phase: "Sending", pending: { request: "msg-7" }, remaining: 30 })
    expect(posting.receipt).toMatchObject({ key: "msg-7", seq: 2 })
    expect(posting.job).toMatchObject({ name: "IndexMessage", delivered: false, body: "Ship v2" })
    expect(act(posting, "send")).toBe(posting)
    const closed = act(posting, "close")
    expect(closed.menu).toBeUndefined()
    const resumed = act(closed, "worker")
    expect(resumed.store).toBe(posting.store)
    expect(resumed.generation).toBe(2)
    expect(resumed.draft?.trace.at(-1)?.op).toBe("crash")
    expect(facts(resumed).pending?.request).toBe("msg-7")
    expect(facts(act(resumed, "reply")).confirmed?.seq).toBe(2)
    expect(resumed.job?.delivered).toBe(false)
    expect(act(resumed, "deliver").index).toBe("Ship v2")
    expect(facts(opened).phase).toBe("Idle")
  })

  it("counts downtime against the original absolute deadline and fires an overdue timer on recovery", () => {
    const stopped = bench("send", "crash", "advance")
    expect(facts(stopped).remaining).toBe(20)
    expect(new Date(facts(stopped).deadline!).toISOString()).toBe("2026-01-01T10:00:30.000Z")
    expect(act(stopped, "deliver").index).toBeUndefined()
    const recovered = act(stopped, "restart")
    expect(facts(recovered).deadline).toBe(facts(stopped).deadline)
    expect(facts(recovered).remaining).toBe(20)
    expect(recovered.job).toEqual(stopped.job)
    const overdue = act(act(stopped, "advance"), "advance")
    expect(facts(overdue).remaining).toBe(0)
    expect(overdue.message).toContain("Restart Runner 1 to see Escalate fire.")
    expect(overdue.thread?.snapshot.seq).toBe(2)
    const fired = act(overdue, "restart")
    expect(fired.thread?.snapshot.configuration).toContain("Escalated")
    expect(fired.thread?.snapshot.seq).toBe(3)
    expect(facts(fired).deadline).toBeUndefined()
    expect(fired.receipt?.seq).toBe(2)
    expect(fired.message).toBe(
      "Escalate fired: Thread moved to Escalated at #3. Downtime counted toward the original deadline.",
    )
    expect(bench("send", "advance", "advance", "advance").message).toBe(fired.message)
    expect(act(fired, "deliver").index).toBe("Ship v2")
  })

  it("retries the stored submission after the runner returns", () => {
    const failed = bench("crash", "send")
    expect(facts(failed)).toMatchObject({ phase: "Failed", pending: { request: "msg-7" } })
    expect(failed.thread?.snapshot.seq).toBe(1)
    const posted = act(act(failed, "restart"), "send")
    expect(posted.receipt?.key).toBe("msg-7")
    expect(posted.thread?.snapshot.seq).toBe(2)
    expect(facts(act(posted, "advance")).remaining).toBe(20)
  })

  it("compares the delayed grant against the installed grant on Postgres takeover", () => {
    const taken = bench("Postgres", "send", "crash")
    expect(taken.owner.epoch).toBe(2)
    expect(taken.job?.delivered).toBe(true)
    expect(act(taken, "wake")).toMatchObject({ late: "blocked", index: "Ship v2" })
    expect(act(taken, "wake").message).toContain("StaleProviderEpoch")
    expect(act(act(taken, "unfenced"), "wake")).toMatchObject({ late: "overwritten", index: "Ship v1" })
    expect(bench("Postgres", "crash", "send", "deliver", "wake").late).toBeUndefined()
  })

  it("only offers host failures for the current placement", () => {
    const local = bench("ThreadBrowser", "send")
    expect(facts(local).sql).toBe(false)
    expect(act(local, "crash")).toBe(local)
    expect(act(local, "Postgres")).toBe(local)
    const wiped = act(local, "wipe")
    expect(wiped.thread).toBeUndefined()
    expect(wiped.message).toContain("Device 2 now sees Thread: Empty")
    const beforeSend = bench("ThreadBrowser", "wipe")
    expect(beforeSend.message).toContain("wiping site data erased the Thread itself")
    expect(beforeSend.message).not.toContain("Ship v2")
    const inTab = bench("DraftMemory")
    expect(facts(inTab).worker).toBe(false)
    expect(act(inTab, "worker")).toBe(inTab)
    expect(act(inTab, "wipe")).toBe(inTab)
  })

  it("assigns each machine to any engine, losing only the affected checkpoints", () => {
    for (const name of machines)
      for (const engine of engines) {
        const sent = bench("misplace", name + engine, "menu", "send")
        expect(sent.placement[name]).toBe(engine)
        const reload = act(sent, "reload")
        const wipe = act(sent, "wipe")
        const { Menu, Draft, Thread } = sent.placement
        expect(facts(wipe).lost).toBe(facts(sent).worker)
        const consequence =
          Thread === "Browser"
            ? "wiping site data erased the Thread itself"
            : facts(sent).worker
              ? storeLost
              : sent.message
        expect(wipe.message).toContain(consequence)
        expect(sent.menu?.snapshot.seq).toBe(2)
        expect(facts(reload).open).toBe(Menu !== "Memory")
        expect(!!wipe.menu).toBe(Menu !== "Browser")
        expect(!!reload.draft).toBe(Draft !== "Memory")
        expect(!!wipe.draft).toBe(Draft !== "Browser")
        expect(!!reload.thread).toBe(Thread !== "Memory")
        expect(!!wipe.receipt).toBe(Thread !== "Browser")
        expect(!!wipe.thread).toBe(Thread !== "Browser")
      }
  })
})

describe("Cut the Wire", () => {
  it("keeps a lost SQL reply unknown until the caller checks the receipt", () => {
    const before = flight({ cut: 1 }),
      after = flight({ cut: 2 })
    expect(before.result).toBe(unknown)
    expect(after.result).toBe(before.result)
    expect(before.run?.sim.snapshot.seq).toBe(1)
    expect(after.run?.sim.snapshot.seq).toBe(2)
    expect(operate(before, "retry").result).toBe("Handled (#2)")
    const replay = operate(operate(after, "prune"), "retry")
    expect(replay.timeline).toEqual([])
    expect(replay.result).toBe("Handled (#2) · replayed receipt")
    expect(replay.run).toBe(after.run)
    expect(replay.duties).toHaveLength(1)
    expect(replay.receipts[0]).toMatchObject({
      key: "doc-42-ed-1",
      address: "Publish",
      digest: incoming(after)?.digest,
    })
    const elapsed = operate(replay, "expire")
    expect(elapsed.result).toBe(replay.result)
    expect(operate(after, "expire").result).toBe(unknown)
    const expired = operate(elapsed, "retry")
    expect(expired.result).toBe("ReceiptExpired")
    expect(expired.receipts).toEqual([{ key: "doc-42-ed-1", address: "Publish", expired: true }])
    expect(operate(expired, "retry").result).toBe("ReceiptExpired")
    expect(expired.run).toBe(after.run)
  })
  it.each(["Document", "Thread"] as const)(
    "automatically retries the frozen %s command across worker replacement",
    (machine) => {
      for (const cut of [1, 2, 3]) {
        const interrupted = flight({ machine, cut, host: "IndexedDB" })
        expect(interrupted.result).toBe(cut === 1 ? "Handled (#2)" : "Handled (#2) · replayed receipt")
        expect(interrupted.run?.sim.trace.at(-1)?.op).toBe(cut === 1 ? "send" : "crash")
        expect(interrupted.timeline).toEqual([1, 2])
        expect(interrupted.receipts).toHaveLength(1)
        expect(interrupted.receipts[0]).toMatchObject({
          key: machine === "Thread" ? "msg-7" : "doc-42-ed-1",
          digest: incoming(flight({ machine }))?.digest,
          value: machine === "Thread" ? "Ship v2" : "Edition 1",
        })
        expect(interrupted.duties).toHaveLength(1)
        expect(interrupted.index).toHaveLength(cut === 3 ? 1 : 0)
        expect(operate(interrupted, "edited")).toBe(interrupted)
        expect(operate(operate(interrupted, "expire"), "retry").result).toBe("ReceiptExpired")
      }
    },
  )
  it.each(["Document", "Thread"] as const)(
    "checks a changed %s digest and recovers #2 before committing the edit",
    (machine) => {
      const original = flight({ machine })
      const edited = operate(original, "edited")
      expect(incoming(original)?.digest).not.toBe(incoming(edited)?.digest)
      const conflict = operate(edited, "retry")
      expect(conflict.result).toBe("Conflict")
      expect(conflict.run).toBe(original.run)
      const updated = operate(conflict, "queue")
      expect(updated.receipts.map((r) => r.key)).toEqual(
        machine === "Thread" ? ["msg-7", "msg-8"] : ["doc-42-ed-1", "doc-42-ed-2"],
      )
      expect(updated.timeline).toEqual([1, 2, 3])
      expect(updated.duties).toHaveLength(2)
      const replay = operate(updated, "retry")
      expect(replay.result).toBe("Handled (#2) · replayed receipt")
      expect(replay.run?.sim.snapshot.seq).toBe(3)
    },
  )
  it.each([
    ["Document", "Edition 2"],
    ["Thread", "Ship v3"],
  ] as const)("recovers the edited %s payload when it won the key after cut 1", (machine, value) => {
    const edited = operate(flight({ machine, cut: 1 }), "edited")
    const committed = operate(edited, "retry")
    expect(committed.result).toBe("Handled (#2)")
    expect(committed.receipts[0]).toMatchObject({ value, digest: incoming(edited)?.digest })
    const conflict = operate(operate(committed, "original"), "retry")
    expect(conflict.result).toBe("Conflict")
    expect(conflict.note).toBe(
      "Key already committed with " +
        value +
        ". Retry the committed payload to recover its receipt, or send a fresh key for a new message.",
    )
    expect(operate(conflict, "queue")).toBe(conflict)
    const recovered = operate(operate(conflict, "edited"), "retry")
    expect(recovered.result).toBe("Handled (#2) · replayed receipt")
    expect(recovered.timeline).toEqual([1, 2])
    expect(recovered.duties).toHaveLength(1)
  })
  it("deduplicates a second delivery after the provider wrote but the runner lost the acknowledgement", () => {
    const saved = flight({ cut: 3 })
    expect(saved.index).toEqual([saved.duties[0]!.key])
    expect(saved.settled).toBe(0)
    const retried = operate(operate(saved, "retry"), "deliver")
    expect(retried.index).toEqual(saved.index)
    expect(retried.settled).toBe(1)
  })
  it("lets the actual chart distinguish a refused second Publish from a duplicate Post", () => {
    const refused = operate(flight({ keyed: false }), "retry")
    expect(refused.result).toBe("Refused")
    expect(refused.run?.sim.snapshot.seq).toBe(2)
    const duplicate = operate(flight({ machine: "Thread", keyed: false }), "retry")
    expect(duplicate.result).toBe("Handled (#3)")
    expect(duplicate.duties).toHaveLength(2)
    expect(duplicate.receipts).toHaveLength(0)
    if (duplicate.run?.machine !== "Thread") throw new Error("Missing thread")
    expect(Option.getOrThrow(duplicate.run.sim.snapshot.at(Thread)).messages).toEqual([
      "Ship v2",
      "Ship v2",
    ])
  })
  it.each([1, 2, 3])("stops an unkeyed send at cut %i and runs a new post on explicit resend", (cut) => {
    const posted = flight({ host: "IndexedDB", keyed: false, machine: "Thread", cut })
    expect(posted.result).toBe("GenerationOutcomeUnknown")
    expect(operate(posted, "edited")).toBe(posted)
    expect(operate(posted, "expire")).toBe(posted)
    expect(posted.run?.sim.trace.at(-1)?.op).toBe("crash")
    expect(posted.run?.sim.snapshot.seq).toBe(cut === 1 ? 1 : 2)
    const resent = operate(posted, "retry")
    expect(resent.result).toBe(cut === 1 ? "Handled (#2)" : "Handled (#3)")
    expect(resent.receipts).toEqual([])
    if (resent.run?.machine !== "Thread") throw new Error("Missing thread")
    const messages = Option.getOrThrow(resent.run.sim.snapshot.at(Thread)).messages
    expect(messages).toEqual(cut === 1 ? ["Ship v2"] : ["Ship v2", "Ship v2"])
    expect(resent.duties).toHaveLength(messages.length)
  })
  it("lets Published refuse a fresh unkeyed worker request", () => {
    const posted = flight({ host: "IndexedDB", keyed: false })
    expect(posted.result).toBe("GenerationOutcomeUnknown")
    expect(operate(posted, "retry").result).toBe("Refused")
  })
  it("halts the old client on store replacement", () => {
    const saved = flight({ host: "IndexedDB", cut: 3 })
    const lost = operate(saved, "clear")
    expect(lost.store).not.toBe(saved.store)
    expect(lost).toMatchObject({
      result: storeLost,
      receipts: [],
      run: undefined,
      duties: [],
      timeline: [],
    })
    expect(lost.index).toEqual(saved.index)
    for (const action of ["retry", "edited", "unkeyed", "SQL", "Thread", "2"])
      expect(operate(lost, action)).toBe(lost)
  })
})

it("publishes the exact Thread chart and replays a real Memory receipt without rolling back the head", () => {
  for (const chart of [ToolbarChart, DraftQueueChart, ThreadChart, DocumentChart])
    expect(issues(chart)).toEqual([])
  expect(threadSource).toBe(
    readFileSync(new URL("../src/demos/chooseAnEngine/thread.ts", import.meta.url), "utf8").trim(),
  )
  expect(chooseAnEngine.examples[0]?.sourceCode).toBe(threadSource)
  expect(chooseAnEngine.examples[0]?.beatId).toBeUndefined()
  Effect.runSync(
    Effect.gen(function* () {
      const thread = (yield* ThreadChart.client)(Statechart.id("team"))
      yield* thread.start()
      const first = { request: "msg-7", body: "Ship v2" }
      yield* thread.send.Post(first)
      yield* thread.send.Post({ request: "msg-8", body: "Ship v3" })
      expect(yield* thread.send.Post(first)).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      const head = yield* thread.snapshot
      expect(head.seq).toBe(3)
      expect(Option.getOrThrow(head.at(Thread)).messages).toEqual(["Ship v2", "Ship v3"])
    }).pipe(
      Effect.provide(
        ThreadChart.toLayer({ timers: { Escalate: () => "30 seconds" } }).pipe(
          Layer.provideMerge(StatechartEngine.layerMemory),
        ),
      ),
      Effect.scoped,
    ),
  )
})

it("publishes both experiments as searchable prose with readable Markdown outcomes", () => {
  const { lesson } = chooseAnEngine
  expect(lesson.pageLayout).toBe("hub")
  expect(lesson.exercises).toEqual([])
  expect(lesson.beats).toEqual([])
  const catalog = createSiteCatalog()
  const href = "/docs/" + lesson.id
  const records = buildSearchIndex(catalog).records.filter((record) => record.href.startsWith(href))
  const { summary, full } = generateLlmsTxt(catalog)
  expect(summary).toContain(href)
  expect(full).toContain("[Open Thread in the Playground](/playground?example=choose-an-engine-01)")
  expect(records.some((record) => record.kind === "beat")).toBe(false)
  for (const lab of [split, wire]) {
    expect(records.some((record) => record.body.includes(lab.title))).toBe(true)
    expect(full).toContain(lab.outcome)
  }
  for (const name of [
    "Conflict",
    "ReceiptExpired",
    "GenerationOutcomeUnknown",
    "StoreLost",
    "StaleProviderEpoch",
  ]) {
    expect(records.some((record) => record.diagnostics.includes(name))).toBe(true)
  }
  expect(JSON.stringify(lesson.proseSections)).not.toContain("\u2014")
})
