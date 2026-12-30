import { Violation } from "@radiantops/motive"
import { Identity, type Intent } from "@radiantops/motive/driver"
import { Option, Schema } from "effect"
import { Run } from "../../lessons/wave2c/lab.js"
import { ExportDocument, ExportJobChart, Finish, Render, RenderJobChart, Replace } from "./export-mail.js"
import { BatchExportChart, Batching, Dispatch, Drop, ParentOnly } from "./variants.js"

const fenced = "Fenced · Retired recipient"
type Mail = Extract<Intent, { _tag: "Send" }>

// Hold the committed intent until the reader chooses delivery. The kernel decides
// both machines independently. As in the memory driver, the host checks ownership.
function deliver(parent: Run, child: Run, mail: Mail) {
  if (
    child.frame._tag !== "Running" ||
    Identity.child(mail.member) !== child.frame.instanceId ||
    !parent.frame.children.some(
      (m) => m.status === "Running" && m.ref === mail.member.ref && m.attempt === mail.member.attempt,
    )
  )
    return fenced
  return child.step({ _tag: "Event", address: mail.address, event: mail.event })
}
function finish(parent: Run, child: Run) {
  child.step({ _tag: "Event", event: Finish.make({}) })
  return parent.deliver(child, "ChildOutcome")
}

export class EnvelopeRun {
  readonly parent
  child: Run
  retired?: Run
  held: Mail | undefined
  result = ""
  constructor(readonly forward = true) {
    this.parent = new Run(forward ? ExportJobChart : ParentOnly)
    this.child = new Run(RenderJobChart, this.parent)
  }
  get slot() {
    return this.parent.frame.children[0]
  }
  get dropped() {
    return this.result === fenced
  }
  get envelope() {
    const mail = this.held
    if (!mail) return
    const id = Identity.child(mail.member)
    return {
      id,
      matches: id === this.child.frame.instanceId,
      address: mail.address,
      documentId: Schema.decodeUnknownSync(Render)(mail.event).documentId,
      ref: mail.member.ref,
      attempt: mail.member.attempt,
    }
  }
  dispatch(command: string) {
    if (command === "reset") return new EnvelopeRun(this.forward)
    if (command === "local" || command === "send")
      return (command === "send") === this.forward ? this : new EnvelopeRun(!this.forward)
    if (!this.slot) return this
    if (command === "export" && !this.held && this.child.state === "Waiting") {
      const outcome = this.parent.step({
        _tag: "Event",
        event: ExportDocument.make({ documentId: "guide-42" }),
      })
      this.held = this.parent.plan.find((intent) => intent._tag === "Send")
      this.result = outcome + (this.held ? " · Render held for delivery" : " · Parent only")
    } else if (command === "replace" && this.forward) {
      this.parent.step({ _tag: "Event", event: Replace.make({}) })
      this.child.step({ _tag: "Cancel" })
      this.retired = this.child
      this.child = new Run(RenderJobChart, this.parent)
      this.result = this.held ? "Replaced · Stale recipient (fenced)" : "Replaced · New renderer waiting"
    } else if (command === "deliver" && this.held) {
      const outcome = deliver(this.parent, this.child, this.held)
      this.result = outcome === "Handled" ? "Handled · Render delivered" : outcome
      this.held = undefined
    } else if (command === "finish" && this.child.state === "Rendering") {
      this.result = finish(this.parent, this.child) + " · Renderer.Done"
    }
    return this
  }
}

export class FamilyRun {
  readonly parent = new Run(BatchExportChart)
  readonly pdf = new Run(RenderJobChart, this.parent, "pdf")
  readonly epub = new Run(RenderJobChart, this.parent, "epub")
  verdict?: { before: number; after: number; result: string; detail: string; committed: boolean }
  get queue() {
    return Option.getOrThrow(this.parent.frame.at(Batching)).queue
  }
  dispatch(command: string) {
    if (command === "reset") return new FamilyRun()
    if (command === "pdf" && this.pdf.state !== "Waiting") return this
    if (command === "settled" && this.pdf.state !== "Rendered") return this
    const before = this.parent.frame.seq
    if (command === "settle" && this.pdf.state === "Rendering") {
      finish(this.parent, this.pdf)
      this.verdict = {
        before,
        after: this.parent.frame.seq,
        result: "Committed",
        detail: 'Workers.MemberDone · "pdf"',
        committed: true,
      }
      return this
    }
    if (command !== "pdf" && command !== "settled" && command !== "missing" && command !== "drop")
      return this
    const event =
      command === "drop" ? Drop.make({}) : Dispatch.make({ format: command === "missing" ? "docx" : "pdf" })
    try {
      this.parent.step({ _tag: "Event", event })
    } catch (e) {
      if (!(e instanceof Violation)) throw e
      this.verdict = {
        before,
        after: this.parent.frame.seq,
        result: e._tag,
        detail:
          command === "drop"
            ? 'Committed: false · "epub" stays in the queue'
            : command === "missing"
              ? 'Committed: false · "docx" not mounted'
              : 'Committed: false · "pdf" is settled',
        committed: false,
      }
      return this
    }
    const mail = this.parent.plan.find((intent) => intent._tag === "Send")!
    const { documentId } = Schema.decodeUnknownSync(Render)(mail.event)
    const delivered = deliver(this.parent, this.pdf, mail)
    this.verdict = {
      before,
      after: this.parent.frame.seq,
      result: "Committed",
      detail: `Send · ${mail.address} · to("${mail.member.key}", { documentId: "${documentId}" }) · ${delivered}`,
      committed: true,
    }
    return this
  }
}
