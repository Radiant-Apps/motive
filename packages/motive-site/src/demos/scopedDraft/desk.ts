import { Simulator, type Frame } from "@radiantops/motive"
import { Publication, ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { Cause, Effect, Option, Result, Schema } from "effect"
import {
  Blocked,
  EditorialDesk,
  EditorialDeskChart,
  Publishing,
  Recheck,
  SubmitDraft,
} from "../../lessons/charts/acknowledgeDraftStep.js"
import {
  Evidence,
  PublishedRevision,
  PublishDraft,
} from "../../lessons/charts/draftPublicationResources.js"
import { draftSettlement, makeRevisionProvider } from "../../lessons/charts/revisionProvider.js"
import { operation, request } from "../../lessons/wave2d/lab.js"

function settlement(step: Decision, tag: "Publish" | "Acknowledge") {
  const index = step.plan.findIndex((i) => i._tag === "Settle" && i.operation._tag === tag)
  const intent = step.plan[index]
  if (!step.committed || intent?._tag !== "Settle") throw new Error("Missing " + tag)
  return { op: operation(step, index), evidence: intent.operation.evidence }
}

function preparation(frame: Frame, path: readonly (string | number)[]) {
  const member = frame.activities[0]!
  const provider = Object.values(frame.facets.providers).find(
    (p) => p.resource.tag === PublishedRevision.tag,
  )!
  return {
    ...ResourceProtocol.operation(provider, member, path),
    provenance: { _tag: "ExternalAdmission" as const, admissionId: member.ref },
    profile: undefined,
  }
}

export class Desk {
  run = Effect.runSync(
    Simulator.make(EditorialDeskChart, { input: { headRevision: 0 }, publication: "manual" }),
  )
  readonly drafts = new Map([
    ["draft-42", "First draft"],
    ["draft-43", "Next draft"],
  ])
  readonly provider: ReturnType<typeof makeRevisionProvider> = makeRevisionProvider()
  readonly trace: string[] = []
  lastAction?: string
  private readonly archive: ReturnType<typeof operation>[] = []
  constructor() {
    for (const draftKey of this.drafts.keys())
      this.run = Result.getOrThrow(this.run.send(SubmitDraft.make({ draftKey, editId: draftKey + "-v1" })))
  }
  get desk() {
    return Option.getOrThrow(this.run.snapshot.at(EditorialDesk))
  }
  get blocked() {
    return Option.getOrUndefined(this.run.snapshot.at(Blocked))
  }
  get primaryAction() {
    if (this.blocked) return "publish"
    if (!this.archive.length) return "reject"
    return this.archive.length > 1 && !this.provider.ignored ? "stale" : "reset"
  }
  get actions() {
    const active = Option.isSome(this.run.snapshot.at(Publishing))
    return [
      ["reject", "Publish rejection", active],
      ["publish", "Publish revision", active || !!this.blocked],
      ["stage", "Stage & crash before commit", active],
      ["stale", "Replay older settlement", this.archive.length > 1],
    ] as const
  }
  dispatch(id: string) {
    if (!this.actions.some(([key, , enabled]) => key === id && enabled)) return
    this.lastAction = id
    const { hooks } = this.provider
    if (id === "stale") {
      const older = this.archive[0]!
      Effect.runSync(hooks.settle({ ...older }))
      this.trace.splice(
        0,
        this.trace.length,
        "settle (Publish, order " + older.order + ")",
        "older write ignored",
      )
      return
    }
    this.trace.length = 0
    if (this.blocked) this.run = Result.getOrThrow(this.run.send(Recheck.make({})))
    const frame = this.run.snapshot
    const failure = id === "reject"
    const path = failure ? Publication.pathFor(["rejection"], 0) : Publication.pathFor(["revision"])
    const material = {
      body: failure ? "Changes requested" : this.drafts.get(request(frame).key)!,
      baseRevision: this.desk.headRevision,
    }
    const key = Effect.runSync(hooks.prepare({ ...preparation(frame, path), material }))
    this.trace.push("prepare (" + key + ")")
    if (id === "stage") {
      // Losing the worker alone doesn't retire an attempt. Re-entry does.
      const recovered = Result.getOrThrow(this.run.crash())
      this.run = Result.getOrThrow(recovered.send(Recheck.make({})))
      Effect.runSync(hooks.abandon(preparation(frame, [])))
      this.trace.push("crash", "Recheck", "abandon")
      return
    }
    this.run = Result.getOrThrow(
      failure
        ? this.run.reject(PublishDraft, Cause.fail({ rejection: key }))
        : this.run.resolve(PublishDraft, { revision: key }),
    )
    const publish = settlement(this.run.trace.at(-1)!.step!, "Publish").op
    this.trace.push("commit #" + this.run.snapshot.seq)
    Effect.runSync(hooks.settle({ ...publish }))
    this.archive.push(publish)
    this.trace.push("Publish (" + publish.order + ")")
    this.run = Result.getOrThrow(this.run.confirmPublication(this.run.pendingPublications[0]!))
    this.trace.push(failure ? "PublishDraft.Error" : "PublishDraft.Done")
    if (failure) return
    const { op, evidence } = settlement(this.run.trace.at(-1)!.step!, "Acknowledge")
    Effect.runSync(
      draftSettlement(this.drafts).settle({
        ...op,
        evidence: Schema.decodeUnknownSync(Evidence)(evidence),
      }),
    )
    this.trace.push("Acknowledge " + op.key)
  }
}
