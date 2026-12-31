import { type Snapshot } from "@radiantops/motive"
import { Identity, type Intent } from "@radiantops/motive/driver"
import { Cause, Exit, Option, Result, Schema } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, Run, childRows, control, type Chart } from "./lab.js"
import * as spawn01 from "./charts/spawn01.js"
import * as spawn02 from "./charts/spawn02.js"
import * as spawn03 from "./charts/spawn03.js"
import * as inputs01 from "./charts/inputs01.js"
import * as inputs02 from "./charts/inputs02.js"
import * as done01 from "./charts/done01.js"
import * as done02 from "./charts/done02.js"
import * as error01 from "./charts/error01.js"
import * as error02 from "./charts/error02.js"
import * as mail01 from "./charts/mail01.js"
import * as mail02 from "./charts/mail02.js"
import * as mail03 from "./charts/mail03.js"
import * as emissions01 from "./charts/emissions01.js"
import * as emissions02 from "./charts/emissions02.js"

function pair(chart: Chart, worker: Chart, setup: Parameters<typeof lab>[1]) {
  return { ...demonstration(chart, lab(chart, setup)), relatedCharts: [worker] }
}
function onboarding(m: typeof spawn02 | typeof spawn03) {
  return pair(m.OnboardingChart, m.IdentityCheckChart, (parent) => {
    const child = new Run(m.IdentityCheckChart, parent)
    return () => ({
      relatedActivePaths: { 0: parent.childPaths(child) },
      rows: [
        readout("Occurrence", parent.frame.children.length ? "Verification" : "None"),
        ...childRows(parent, child),
      ],
      controls: [
        control("verify", "Verify record", child.frame._tag === "Running", () =>
          child.accept(child.sim.send(m.Verify.make({ record: "Ada" }))),
        ),
        control(
          "deliver",
          "Deliver Verification.Done",
          child.frame._tag === "Done" && parent.frame.children[0]?.status === "Running",
          () => parent.deliver(child, "Verification.Done"),
          "resolve",
        ),
      ],
    })
  })
}

function document(m: typeof inputs01 | typeof inputs02) {
  return pair(m.DocumentChart, m.ExportJobChart, (parent) => {
    let child: Run | undefined
    let retired: Snapshot.Member | undefined
    let result = "No delivery"
    const begin = (revision: number, documentId = "guide") => {
      const command = { _tag: "BeginExport", revision, documentId }
      const decoded = Schema.decodeUnknownResult(m.BeginExport)(command)
      if (Result.isFailure(decoded)) {
        result = decoded.failure._tag
        return
      }
      const response = parent.sim.send(decoded.success)
      if (Result.isFailure(response)) {
        result = Schema.isSchemaError(response.failure) ? "SchemaError" : response.failure._tag
        return
      }
      parent.accept(response)
      child = new Run(m.ExportJobChart, parent)
      result = "Started"
    }
    return () => {
      const member = parent.frame.children[0]
      const exporting = Option.getOrUndefined(parent.frame.at(m.Exporting))
      const revision = (input: unknown) =>
        input ? Schema.decodeUnknownSync(m.ExportInput)(input).revision : "—"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          readout("Parent revision", exporting?.revision ?? "—"),
          readout("Birth revision", revision(member?.input)),
          readout(
            "Uploading revision",
            child ? Option.getOrThrow(child.frame.at(m.Uploading)).revision : "—",
          ),
          readout("Activity revision", revision(child?.frame.activities[0]?.input)),
          readout("Result", result),
          readout("Worker", child?.frame.instanceId ?? "Absent"),
          readout("Previous worker", retired ? Identity.child(retired) : "—"),
        ],
        controls: [
          control("begin", retired ? "Start revision 2" : "Start revision 1", !child, () =>
            begin(retired ? 2 : 1),
          ),
          control("edit", "Edit parent revision", !!child, () =>
            parent.accept(parent.sim.send(m.Edit.make({ revision: exporting!.revision + 1 }))),
          ),
          ...("CancelExport" in m
            ? [
                control("cancel", "Cancel export", !!child, () => {
                  retired = member
                  parent.accept(parent.sim.send(m.CancelExport.make({})))
                  child!.step({ _tag: "Cancel" })
                  result = child!.frame._tag
                  child = undefined
                }),
                control(
                  "late",
                  "Deliver old result",
                  !!retired && !!child,
                  () => {
                    result = parent.step({
                      ...retired!,
                      _tag: "ChildOutcome",
                      through: 0,
                      exit: Exit.succeed("old.pdf"),
                    })
                  },
                  "resolve",
                ),
                control("invalid", "Try an empty document ID", !child, () => begin(1, ""), "reject"),
                control("zero", "Try revision zero", !child, () => begin(0), "reject"),
              ]
            : []),
        ],
      }
    }
  })
}

function publication(m: typeof done01 | typeof done02) {
  return pair(m.PublicationChart, m.RenderJobChart, (parent) => {
    const child = new Run(m.RenderJobChart, parent)
    const output = { artifact: "guide.pdf", pages: 12 }
    return () => {
      const published = "Published" in m ? Option.getOrUndefined(parent.frame.at(m.Published)) : undefined
      const pending = child.frame._tag === "Done" && parent.frame.children[0]?.status === "Running"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          ...childRows(parent, child),
          readout("Delivery", pending ? "Held" : child.frame._tag === "Done" ? "Committed" : "Waiting"),
          readout(
            "Child result",
            child.frame._tag === "Done"
              ? Schema.decodeSync(m.RenderResult)(child.frame.value).artifact
              : "—",
          ),
          readout(
            "Published",
            published ? published.artifact + " · " + published.pages + " pages" : "Absent",
          ),
        ],
        controls: [
          control(
            "render",
            "Finish rendering",
            child.frame._tag === "Running",
            () => child.accept(child.sim.resolve(m.RenderEdition, output)),
            "resolve",
          ),
          control(
            "deliver",
            "Deliver Renderer.Done",
            pending,
            () => parent.deliver(child, "Renderer.Done"),
            "resolve",
          ),
        ],
      }
    }
  })
}

function missing(m: typeof error01 | typeof error02) {
  return pair(m.PublicationChart, m.RenderJobChart, (parent) => {
    const child = new Run(m.RenderJobChart, parent)
    const cause = Cause.fromReasons(
      ["cover.svg", "map.png"].map((file) => Cause.makeFailReason(m.MissingAsset.make({ file }))),
    )
    const fail = () => child.accept(child.sim.reject(m.RenderEdition, cause))
    return () => {
      const saved =
        "NeedsRevision" in m ? Option.getOrUndefined(parent.frame.at(m.NeedsRevision)) : undefined
      const running = child.frame._tag === "Running"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          ...childRows(parent, child),
          readout("Activity reasons", running ? "—" : cause.reasons.length),
          readout("Boundary reasons", child.frame.cause?.reasons.length ?? "—"),
          readout("Saved error", saved?.error.file ?? "—"),
          readout("Saved reasons", saved?.cause.reasons.length ?? "—"),
        ],
        controls: [
          control("translate", "Translate missing assets", running, fail, "reject"),
          ...("Forward" in m
            ? [
                control(
                  "escalate",
                  "Escalate both failures",
                  running,
                  () => {
                    child.accept(child.sim.send(m.Forward.make({})))
                    fail()
                  },
                  "reject",
                ),
              ]
            : []),
          control(
            "deliver",
            "Deliver Renderer.Error",
            !running && parent.frame.children[0]?.status === "Running",
            () => parent.deliver(child, "Renderer.Error"),
            "reject",
          ),
        ],
      }
    }
  })
}

function mail(m: typeof mail01 | typeof mail02 | typeof mail03) {
  return pair(m.ExportJobChart, m.RenderJobChart, (parent) => {
    let child = new Run(m.RenderJobChart, parent)
    let envelope: Extract<Intent, { _tag: "Send" }> | undefined
    let result = "Waiting"
    return () => {
      const running = parent.frame.children[0]?.status === "Running"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          ...childRows(parent, child),
          readout(
            "Envelope",
            envelope
              ? envelope.address + " · " + Schema.decodeUnknownSync(m.Render)(envelope.event).documentId
              : "None",
          ),
          readout("Recipient", envelope?.member.ref ?? "—"),
          readout("Mail", result),
        ],
        controls: [
          control("export", "Export document", running && !envelope && child.state === "Waiting", () => {
            parent.accept(parent.sim.send(m.ExportDocument.make({ documentId: "guide-42" })))
            envelope = parent.plan.find((item) => item._tag === "Send")
            result = envelope ? "Held" : "Parent only"
          }),
          ...("Replace" in m
            ? [
                control("replace", "Replace renderer", !!envelope, () => {
                  parent.accept(parent.sim.send(m.Replace.make({})))
                  child.step({ _tag: "Cancel" })
                  child = new Run(m.RenderJobChart, parent)
                }),
              ]
            : []),
          ...(m === mail01
            ? []
            : [
                control("release", "Deliver Render", !!envelope, () => {
                  if (Identity.child(envelope!.member) === child.frame.instanceId) {
                    child.accept(child.sim.send(Schema.decodeUnknownSync(m.Render)(envelope!.event)))
                    result = child.trace.at(-1)!.step!.outcome
                  } else result = "Retired recipient"
                  envelope = undefined
                }),
                control(
                  "finish",
                  "Finish and deliver Done",
                  running && child.state === "Rendering",
                  () => {
                    child.accept(child.sim.send(m.Finish.make({})))
                    parent.deliver(child, "Renderer.Done")
                  },
                  "resolve",
                ),
              ]),
        ],
      }
    }
  })
}

function emissions(m: typeof emissions01 | typeof emissions02) {
  return pair(m.ExportJobChart, m.RenderJobChart, (parent) => {
    let child = new Run(m.RenderJobChart, parent)
    const facts: Extract<Intent, { _tag: "Emit" }>[] = []
    let result = "—"
    const send = (n: number) => {
      const fact = facts[n - 1]!
      result = parent.step(
        { ...parent.frame.children[0]!, _tag: "ChildEmit", n, address: fact.address, event: fact.event },
        "RenderProgress #" + n,
      )
    }
    return () => {
      const member = parent.frame.children[0]!
      const last = facts.at(-1)
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          readout(
            "External observer",
            last ? Schema.decodeUnknownSync(m.RenderProgress)(last.event).percent + "%" : "—",
          ),
          readout("Parent progress", Option.getOrThrow(parent.frame.at(m.ExportJob)).progress + "%"),
          readout("childThrough", member.childThrough!),
          readout("Attempt", member.attempt),
          readout("Delivery", result),
          ...childRows(parent, child),
        ],
        controls: [
          control("emit", facts.length ? "Emit 80%" : "Emit 40%", facts.length < 2, () => {
            child.accept(
              child.sim.send(m.Render.make({ documentId: "guide-42", percent: facts.length ? 80 : 40 })),
            )
            facts.push(child.plan.find((item) => item._tag === "Emit")!)
          }),
          ...("Restart" in m
            ? [
                control("first", "Deliver #1", facts.length >= 1, () => send(1)),
                control("second", "Deliver #2", facts.length >= 2, () => send(2)),
                control(
                  "retry",
                  "Disconnect and retry",
                  member.attempt === 1 && facts.length > 0 && member.childThrough === facts.length,
                  () => {
                    child.accept(child.sim.send(m.Disconnect.make({})))
                    parent.execute(
                      member,
                      m.ExportJobChart.registration({ retries: { RetryRender: m.retryRender } }),
                      child.frame.cause!,
                    )
                    result = parent.step({ ...member, _tag: "Retry" })
                    child = new Run(m.RenderJobChart, parent)
                    facts.length = 0
                  },
                  "advance",
                ),
                control("restart", "Replace renderer", facts.length > 0, () => {
                  parent.accept(parent.sim.send(m.Restart.make({})))
                  child.step({ _tag: "Cancel" })
                  child = new Run(m.RenderJobChart, parent)
                  facts.length = 0
                  result = "Replaced"
                }),
              ]
            : []),
        ],
      }
    }
  })
}

export const children = {
  spawn01: demonstration(
    spawn01.OnboardingChart,
    lab(spawn01.OnboardingChart, (run) => () => ({
      rows: [
        readout("Activities", run.frame.activities.length),
        readout("Child charts", run.frame.children.length),
      ],
      controls: [
        control(
          "verify",
          "Verify record",
          run.frame.activities.length > 0,
          () => run.accept(run.sim.resolve(spawn01.CheckRecord, "Ada"), "CheckRecord.Done"),
          "resolve",
        ),
      ],
    })),
  ),
  spawn02: onboarding(spawn02),
  spawn03: onboarding(spawn03),
  inputs01: document(inputs01),
  inputs02: document(inputs02),
  done01: publication(done01),
  done02: publication(done02),
  error01: missing(error01),
  error02: missing(error02),
  mail01: mail(mail01),
  mail02: mail(mail02),
  mail03: mail(mail03),
  emissions01: emissions(emissions01),
  emissions02: emissions(emissions02),
}
