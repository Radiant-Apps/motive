import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, observed, readout, valueOf } from "../runtime.js"
import * as plain from "./charts/entry01.js"
import * as arrivals from "./charts/entry02.js"
import * as visits from "./charts/exit01.js"
import * as departures from "./charts/exit02.js"
import { sources } from "./sources.js"
import { paths, send, start } from "./trials.js"

function entering(
  model: typeof plain | typeof arrivals,
  chart: Statechart.AnyStatechart,
  source: string,
  focus: string,
) {
  const createRuntime = experiment(
    () => start(chart),
    (run) => {
      const current = Option.getOrThrow(run.snapshot.at(model.Museum))
      const first = Option.getOrThrow(run.trace[0]!.step!.snapshot.at(model.Museum))
      const room = run.snapshot.configuration.at(-1)
      return evidence(
        run,
        [
          action("EnterGallery", "Enter Gallery", "send", room !== "Gallery"),
          action("VisitGiftShop", "Visit Gift Shop", "send", room === "Lobby"),
          action("ReturnToLobby", "Return to Lobby", "send", room === "Gallery"),
        ],
        [
          readout("Lobby entries at start", first.lobbyEntries),
          readout("Lobby entries now", current.lobbyEntries),
          readout("Gallery entries", current.galleryEntries),
          readout("Entered", paths(run, "entries")),
        ],
      )
    },
    (run, id) => send(run, { _tag: id }),
  )
  return { chart, source, focus: [focus], createRuntime }
}

export const entry = defineLesson({
  id: "actions/entry",
  title: "entry",
  examplePrefix: "entry",
  deck: "Run actions automatically whenever a state is entered with entry(), regardless of which transition led there.",
  summary: "Enter Gallery from both Lobby and GiftShop and count every visit with a single entry() action.",
  keywords: ["Museum", "Gallery", "Lobby", "GiftShop", "initial", "lifecycle"],
  symbols: ["entry", ".update", ".reenter"],
  diagnostics: ["EntryExitNeedsActions"],
  beats: [
    {
      ...entering(plain, plain.MuseumChart, sources.entry01, "class Gallery"),
      title: "Two routes with no entry action",
      body: "Enter `Gallery`, return to `Lobby`, visit `GiftShop`, and enter `Gallery` again. Even after two visits, `galleryEntries` stays `0` because nothing increments it.",
    },
    {
      ...entering(arrivals, arrivals.MuseumChart, sources.entry02, "galleryEntries: target.galleryEntries"),
      title: "Count every arrival with entry()",
      body: "Attach `entry().update(Museum, ...)` to `Gallery`. Now both routes increment `galleryEntries`, and `Lobby`’s own `entry()` action already ran during startup.",
      note: "Starting the chart runs initial entry actions before step #1 is published.",
    },
  ],
  proseSections: [
    {
      id: "entry-set",
      heading: "When entry() actions run",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An `entry()` action runs whenever its state is entered, whether via an event, `always`, completion, history, initial entry, or `.reenter()`. Staying in the state skips it.",
        },
        {
          _tag: "Paragraph",
          text: "Because `entry()` has no event or target, it must chain at least one action (`.update`, `.raise`, or `.emit`); a bare `entry()` fails with `EntryExitNeedsActions`. Entering states run outermost to innermost in document order.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Enter from Lobby, return and enter again via Gift Shop.",
      expected: "Gallery counts two visits. Lobby counted its first visit at startup.",
      check: (s) =>
        s.trace
          .slice(1)
          .map((row) => row.trigger)
          .join(",") === "EnterGallery,ReturnToLobby,VisitGiftShop,EnterGallery" &&
        valueOf(s, "Gallery entries") === "2" &&
        valueOf(s, "Lobby entries at start") === "1",
    },
  ],
})

function leaving(
  model: typeof visits | typeof departures,
  chart: Statechart.AnyStatechart,
  source: string,
  focus: string,
) {
  const createRuntime = experiment(
    () => start(chart),
    (run) => {
      const museum = Option.getOrThrow(run.snapshot.at(model.Museum))
      const gallery = run.snapshot.at(model.Gallery)
      const inside = Option.isSome(gallery)
      return evidence(
        run,
        [
          action("EnterGallery", "Enter Gallery", "send", run.snapshot.configuration.includes("Lobby")),
          action("WriteNote", "Write “Blue vase”", "send", inside),
          action("ReturnToLobby", "Return to Lobby", "send", !run.snapshot.configuration.includes("Lobby")),
          action("StepOutside", "Step outside", "send", inside),
        ],
        [
          readout("Gallery entries", museum.galleryEntries),
          readout("Gallery exits", museum.galleryExits),
          readout("Gallery.note", inside ? JSON.stringify(gallery.value.note) : "Absent"),
          readout("Museum.lastNote", JSON.stringify(museum.lastNote)),
          readout("Exited", paths(run, "exits")),
        ],
      )
    },
    (run, id) => send(run, id === "WriteNote" ? model.WriteNote.make({ note: "Blue vase" }) : { _tag: id }),
  )
  return { chart, source, focus: [focus], createRuntime }
}

export const exit = defineLesson({
  id: "actions/exit",
  title: "exit",
  examplePrefix: "exit",
  deck: "Run cleanup or copy local state data to a surviving ancestor with exit() right before a state is left.",
  summary:
    "Read Gallery.note inside exit() and save it onto Museum regardless of whether the visitor returns to Lobby or steps into Courtyard.",
  keywords: ["Museum", "Gallery", "Courtyard", "departure", "facet", "note"],
  symbols: ["exit", ".update", "entry"],
  diagnostics: ["EntryExitNeedsActions", "UpdateTargetMustRemainActive"],
  beats: [
    {
      ...leaving(visits, visits.MuseumChart, sources.exit01, "entry().update"),
      title: "Local fields disappear on exit",
      body: "Enter `Gallery`, click `Write “Blue vase”`, and click `Step outside`. As soon as `Courtyard` replaces `Gallery`, `Gallery.note` is cleared.",
    },
    {
      ...leaving(departures, departures.MuseumChart, sources.exit02, "exit().update"),
      title: "Copy local data to Museum in exit()",
      body: "Write a note and leave via either `Return to Lobby` or `Step outside`. `exit().update(Museum, ...)` reads `state.note` before `Gallery` disappears and saves it on `Museum.lastNote`.",
    },
  ],
  proseSections: [
    {
      id: "leaving-owner",
      heading: "Exit order and readable fields",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Exiting states run inside out (children before parents) right after history capture and before their fields and mounted work are cleared. Bare `exit()` fails with `EntryExitNeedsActions`. Save anything you need to keep on an ancestor like `Museum` that stays active across the transition.",
        },
        {
          _tag: "Paragraph",
          text: "Targetless handlers (such as `WriteNote`) and retained compound parents skip `exit()`. Explicit `.reenter()` runs `exit()` followed by `entry()`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Write Blue vase and carry it out to the courtyard.",
      expected: "Gallery is absent. Museum has one departure and a copy of the note.",
      check: (s) =>
        observed(s, "StepOutside", "Handled") &&
        s.activePaths.includes("Courtyard") &&
        valueOf(s, "Gallery exits") === "1" &&
        valueOf(s, "Gallery.note") === "Absent" &&
        valueOf(s, "Museum.lastNote") === '"Blue vase"',
    },
  ],
})
