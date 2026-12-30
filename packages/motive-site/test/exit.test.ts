import { readFileSync } from "node:fs"
import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { expect, it } from "vitest"
import { checkRule, inspect, send, start } from "../src/demos/exit/model.js"
import * as visits from "../src/lessons/wave2b/charts/exit01.js"
import * as departures from "../src/lessons/wave2b/charts/exit02.js"
import { exit } from "../src/lessons/wave2b/museum.js"

it("displays the exact simulated Museum and preserves both Playground programs", () => {
  const blocks = exit.lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  expect(blocks.filter((b) => b._tag === "Code").map((b) => b.code)).toEqual([
    readFileSync(new URL("../src/demos/exit/museum.ts", import.meta.url), "utf8").trimEnd(),
  ])
  for (const model of [visits, departures]) {
    for (const event of [model.ReturnToLobby, model.StepOutside]) {
      let run = Effect.runSync(Simulator.make(model.MuseumChart))
      for (const input of [
        model.EnterGallery.make({}),
        model.WriteNote.make({ note: "Blue vase" }),
        event.make({}),
      ])
        run = Result.getOrThrow(run.send(input))
      expect(Option.isNone(run.snapshot.at(model.Gallery))).toBe(true)
      expect(Option.getOrThrow(run.snapshot.at(model.Museum))).toMatchObject(
        model === departures
          ? { galleryExits: 1, lastNote: "Blue vase" }
          : { galleryExits: 0, lastNote: "" },
      )
    }
  }
})

it("keeps Wing across sibling moves and re-entry, then exits inside out on either path out", () => {
  const birth = start()
  const note = "Ink & paper"
  expect(send(birth, "WriteNote", note)).toBe(birth)
  const gallery = send(birth, "EnterGallery", note)
  expect(inspect(gallery)).toMatchObject({
    entries: ["Wing", "Gallery"],
    retained: ["Museum"],
    museum: { galleryEntries: 1, wingEntries: 1 },
  })
  const written = send(gallery, "WriteNote", note)
  expect(inspect(written)).toMatchObject({
    note,
    entries: [],
    exits: [],
    museum: { galleryExits: 0, wingExits: 0, lastNote: "" },
  })
  const archive = send(written, "MoveToArchive", note)
  expect(inspect(archive)).toMatchObject({
    exits: ["Gallery"],
    entries: ["Archive"],
    retained: ["Museum", "Wing"],
    note: undefined,
    museum: { galleryExits: 1, wingExits: 0, lastNote: note },
  })
  expect(inspect(send(archive, "EnterGallery", note))).toMatchObject({
    note: "",
    museum: { galleryEntries: 2, wingEntries: 1 },
  })
  expect(inspect(send(written, "ReenterGallery", note))).toMatchObject({
    exits: ["Gallery"],
    entries: ["Gallery"],
    retained: ["Museum", "Wing"],
    note: "",
    museum: { galleryExits: 1, galleryEntries: 2, wingExits: 0, lastNote: note },
  })
  for (const command of ["StepOutside", "ReturnToLobby"])
    expect(inspect(send(written, command, note))).toMatchObject({
      exits: ["Gallery", "Wing"],
      retained: ["Museum"],
      note: undefined,
      museum: { galleryExits: 1, wingExits: 1, lastNote: note },
    })
})

it("rejects a departing transition update but lets an entry producer see an exit patch", () => {
  expect(checkRule("bare")).toEqual({ result: "EntryExitNeedsActions" })
  expect(checkRule("edge")).toEqual({ result: "UpdateTargetMustRemainActive" })
  expect(checkRule("self")).toStrictEqual({
    result: "Accepted",
    saw: "Bronze lamp",
    lastNote: "",
    note: undefined,
  })
  expect(checkRule("ancestor")).toStrictEqual({
    result: "Accepted",
    saw: "Blue vase",
    lastNote: "Blue vase",
    note: undefined,
  })
})
