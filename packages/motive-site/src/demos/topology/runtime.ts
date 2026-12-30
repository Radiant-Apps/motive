import { Simulator, type Frame } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import * as draft from "../../lessons/wave2f/charts/draftSession.js"
import * as desk from "../../lessons/wave2f/charts/releaseDesk.js"

export const routes = ["Ordinary", "Shallow", "Deep"] as const
export type Route = (typeof routes)[number]
export type Boot = keyof typeof desk.desks

export function evidence(trace: readonly Simulator.TraceEntry[]) {
  const step = trace.at(-1)!.step!
  const { snapshot } = step
  const tag = (i: number) => snapshot.program.nodes[i]!.tag
  const microsteps = step.trace ?? []
  const emit = step.plan.find((item) => item._tag === "Emit")
  return {
    active: snapshot.active.map(tag),
    exits: microsteps.flatMap((m) => m.exits.map(tag)),
    entries: microsteps.flatMap((m) => m.entries.map(tag)),
    saved: Object.keys(snapshot.history).length > 0,
    emit: emit && { address: emit.address, phase: emit.origin.phase },
    stopped: step.plan.flatMap((item) => (item._tag === "Stop" ? [item.member.ref] : []))[0],
  }
}

export function fields(snapshot: Frame) {
  const { editingEntries, fallbackRuns } = Option.getOrThrow(snapshot.at(draft.Editor))
  return {
    branch: Option.getOrUndefined(snapshot.at(draft.Workspace))?.branch,
    title: Option.getOrUndefined(snapshot.at(draft.Editing))?.draftTitle,
    paragraph: Option.getOrUndefined(snapshot.at(draft.Body))?.paragraph,
    timer: snapshot.timers[0],
    editingEntries,
    fallbackRuns,
  }
}

const { SwitchBranch, BeginEditing, RenameDraft, FocusBody, Pause, OpenOrdinary } = draft.Events.cases
const edits = {
  SwitchBranch: SwitchBranch.make({}),
  BeginEditing: BeginEditing.make({}),
  RenameDraft: RenameDraft.make({}),
  FocusBody: FocusBody.make({ paragraph: "Saved before pause" }),
  Pause: Pause.make({}),
}
const { DraftSession, timers } = draft

export function startDraft() {
  return Effect.runSync(Simulator.make(DraftSession, { timers }))
}
type Draft = ReturnType<typeof startDraft>

export function edit(run: Draft, action: keyof typeof edits) {
  return Result.getOrThrow(run.send(edits[action]))
}

export function editAndPause() {
  let run = Result.getOrThrow(startDraft().send(OpenOrdinary.make({})))
  for (const event of Object.values(edits)) run = Result.getOrThrow(run.send(event))
  return run
}

// All alternatives start at the same committed Standby frame. A preview
// never advances the session, even when the fallback changes the root.
export function open(run: Draft, route: Route) {
  const fork = Effect.runSync(
    Simulator.fromSnapshot(DraftSession, run.snapshot, { timers, startAt: run.now }),
  )
  return Result.getOrThrow(fork.send(draft.Events.cases[`Open${route}`].make({})))
}

export function startDesk(boot: Boot): Desk {
  return Effect.runSync(Simulator.make(desk.desks[boot]))
}
type Desk = Simulator.Simulator<(typeof desk.desks)[Boot]>
export function resume(run: Desk, route: Route): Desk {
  return Result.getOrThrow(run.send(desk.Events.cases[`Resume${route}`].make({})))
}
export function advance(run: Desk, command: "AdvanceLegal" | "AdvanceSecurity" | "Pause"): Desk {
  return Result.getOrThrow(run.send(desk.Events.cases[command].make({})))
}

export function regions(snapshot: Frame) {
  const leaf = (region: string) =>
    snapshot.configuration
      .find((path) => path.startsWith("Reviewing." + region + "."))
      ?.split(".")
      .at(-1)
  return [
    {
      name: "Legal",
      field: "reviewer",
      value: Option.getOrUndefined(snapshot.at(desk.Legal))?.reviewer,
      leaf: leaf("Legal"),
      detail: Option.getOrUndefined(snapshot.at(desk.LegalReview))?.note,
    },
    {
      name: "Security",
      field: "profile",
      value: Option.getOrUndefined(snapshot.at(desk.Security))?.profile,
      leaf: leaf("Security"),
      detail: Option.getOrUndefined(snapshot.at(desk.SecurityAudit))?.ticket,
    },
  ] as const
}
