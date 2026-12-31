import { evidence as sanitize, Identity } from "@radiantops/motive/driver"
import { Cause, Option, Predicate, Result } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, control, Run, type Chart } from "./lab.js"
import * as modeled01 from "./charts/modeled01.js"
import * as modeled02 from "./charts/modeled02.js"
import * as activity01 from "./charts/activity01.js"
import * as activity02 from "./charts/activity02.js"
import * as childDefect01 from "./charts/childDefect01.js"
import * as childDefect02 from "./charts/childDefect02.js"
import * as causes01 from "./charts/causes01.js"
import * as causes02 from "./charts/causes02.js"
import * as retry01 from "./charts/retry01.js"
import * as retry02 from "./charts/retry02.js"
import * as retry03 from "./charts/retry03.js"
import * as dispositions01 from "./charts/dispositions01.js"
import * as dispositions02 from "./charts/dispositions02.js"

function describe(value: unknown) {
  if (Predicate.hasProperty(value, "_tag")) return String(value._tag)
  return typeof value === "string" ? value : "—"
}
function review(m: typeof modeled01 | typeof modeled02 | typeof causes01 | typeof causes02) {
  return demonstration(
    m.ReviewChart,
    lab(m.ReviewChart, (run) => {
      const message = "Review unavailable"
      const unavailable = m.ReviewUnavailable.make({ message })
      const fail = Cause.makeFailReason(unavailable)
      const die = Cause.makeDieReason(message)
      let sent: Cause.Cause<typeof unavailable> | undefined
      const reject = (cause: Cause.Cause<typeof unavailable>) => {
        sent = cause
        run.accept(
          run.sim.reject(m.ReviewOrder, cause),
          Cause.hasDies(cause) || !Cause.hasFails(cause) ? "ReviewOrder.Defect" : "ReviewOrder.Error",
        )
      }
      return () => {
        const checking = run.frame.activities.length > 0
        const modeled = Option.getOrUndefined(run.frame.at(m.NeedsReview))
        const halted = "Halted" in m ? Option.getOrUndefined(run.frame.at(m.Halted)) : undefined
        const projected = sent && "inspect" in m ? m.inspect(sent) : undefined
        return {
          rows: [
            readout("Channel", modeled ? "ReviewOrder.Error" : halted ? "ReviewOrder.Defect" : "—"),
            readout("Message", modeled?.error.message ?? describe(halted?.defect)),
            ...("Halted" in m
              ? [
                  readout("Incident", halted?.incident.incidentId ?? "—"),
                  readout("Origin", halted?.incident.origin ?? "—"),
                  readout(
                    "Incident cause",
                    halted?.incident.cause.reasons.map((r) => r._tag).join(" + ") ?? "—",
                  ),
                  readout("Defect", describe(halted?.defect)),
                ]
              : []),
            ...("inspect" in m
              ? [
                  readout(
                    "Cause.findErrorOption",
                    projected ? describe(Option.getOrUndefined(projected.first)) : "—",
                  ),
                  readout("Cause.hasFails", projected ? String(projected.fails) : "—"),
                  readout("Cause.hasDies", projected ? String(projected.dies) : "—"),
                  readout(
                    "Evidence",
                    sent
                      ? sanitize(sent)
                          .map((r) => r.index + " " + r.kind)
                          .join(" · ")
                      : "—",
                  ),
                ]
              : []),
          ],
          controls: [
            control("fail", "Fail review", checking, () => reject(Cause.fail(unavailable)), "reject"),
            ...("Halted" in m
              ? [
                  control(
                    "die",
                    "Die with same message",
                    checking,
                    () => reject(Cause.die(message)),
                    "reject",
                  ),
                ]
              : []),
            ...("Cancel" in m
              ? [
                  control(
                    "mixed",
                    "Fail then die",
                    checking,
                    () => reject(Cause.fromReasons([fail, die])),
                    "reject",
                  ),
                  control(
                    "reverse",
                    "Die then fail",
                    checking,
                    () => reject(Cause.fromReasons([die, fail])),
                    "reject",
                  ),
                  control(
                    "interrupt",
                    "Interrupt handler",
                    checking,
                    () => reject(Cause.interrupt()),
                    "reject",
                  ),
                  control("cancel", "Cancel through owner", checking, () =>
                    run.accept(run.sim.send(m.Cancel.make({}))),
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

function activity(m: typeof activity01 | typeof activity02) {
  return demonstration(
    m.InvoiceChart,
    lab(m.InvoiceChart, (run) => {
      const original = run.frame.activities[0]!
      let failure = "—"
      return () => {
        const member = run.frame.activities[0]
        return {
          rows: [
            readout("Render", member?.status ?? "Retired"),
            readout("Reference", member?.ref ?? "—"),
            readout("Occurrence", member ? (member.ref === original.ref ? "Original" : "Fresh") : "Absent"),
            readout("Producer", failure),
          ],
          controls: [
            control(
              "die",
              "Fail inside Render",
              !!member,
              () => run.accept(run.sim.reject(m.Render, Cause.die("No font")), "Render.Defect"),
              "reject",
            ),
            control("refresh", "Refresh invoice", run.state === "Rendering", () =>
              run.accept(run.sim.send(m.Refresh.make({}))),
            ),
            control("restart", "Reenter Rendering", run.state === "Rendering", () =>
              run.accept(run.sim.send(m.Restart.make({}))),
            ),
            ...("Recalculate" in m
              ? [
                  control(
                    "throw",
                    "Throw in producer",
                    !!member,
                    () => {
                      const result = run.sim.send(m.Recalculate.make({ divisor: 0 }))
                      if (Result.isFailure(result)) failure = result.failure._tag
                      else run.accept(result)
                    },
                    "reject",
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

function related(m: typeof childDefect01 | typeof childDefect02): Chart[] {
  const list: Chart[] = []
  if ("WorkspaceChart" in m) list.push(m.PublicationChart)
  list.push(m.RenderJobChart)
  return list
}

function childDefect(m: typeof childDefect01 | typeof childDefect02) {
  const chart = "WorkspaceChart" in m ? m.WorkspaceChart : m.PublicationChart
  const createRuntime = lab(chart, (root) => {
    const publication = "WorkspaceChart" in m ? new Run(m.PublicationChart, root) : root
    const job = new Run(m.RenderJobChart, publication)
    const activity = job.frame.activities[0]!
    const renderer = publication.frame.children[0]!
    return () => {
      const halted = "Halted" in m ? Option.getOrUndefined(root.frame.at(m.Halted)) : undefined
      return {
        relatedActivePaths: {
          [m.PublicationChart.name]: root.childPaths(publication),
          [m.RenderJobChart.name]: publication.childPaths(job),
        },
        rows: [
          readout("RenderJob", job.frame._tag),
          readout("Publication", publication.frame._tag),
          readout("Renderer", publication.frame.children[0]?.status ?? "Retired"),
          readout("Cause", job.frame.cause?.reasons[0]?._tag ?? "—"),
          readout("RenderEdition ref", job.frame.cause ? activity.ref : "—"),
          readout("Renderer ref", publication.frame.seq > 1 ? renderer.ref : "—"),
          ...("WorkspaceChart" in m
            ? [
                readout("Publisher incident", halted?.incidentId ?? "—"),
                readout("Origin", halted?.origin ?? "—"),
              ]
            : []),
        ],
        controls: [
          control(
            "die",
            "Break RenderEdition",
            job.frame._tag === "Running",
            () => job.accept(job.sim.reject(m.RenderEdition, Cause.die("No font"))),
            "reject",
          ),
          control(
            "renderer",
            "Deliver Renderer.Defect",
            !!job.frame.cause && publication.frame.children[0]?.status === "Running",
            () => publication.deliver(job, "Renderer.Defect"),
            "reject",
          ),
          ...(root === publication
            ? []
            : [
                control(
                  "publisher",
                  "Deliver Publisher.Defect",
                  !!publication.frame.cause && root.frame.children[0]?.status === "Running",
                  () => root.deliver(publication, "Publisher.Defect"),
                  "reject",
                ),
              ]),
        ],
      }
    }
  })
  return {
    ...demonstration(chart, createRuntime),
    relatedCharts: related(m),
  }
}

function payment(m: typeof retry01 | typeof retry02 | typeof retry03) {
  return demonstration(
    m.PaymentChart,
    lab(m.PaymentChart, (run) => {
      const activityLabel = `ChargeCard · gen ${run.frame.activities[0]!.revision}`
      const attempts: Array<{ attempt: number; key: string }> = []
      const record = (attempt: number, key: string) => attempts.push({ attempt, key })
      let retired: { attempt: number; ref: string; evaluations: number } | undefined
      const keyOf = (ref: string | undefined, attempt?: number) =>
        ref === undefined
          ? "—"
          : Identity.digest(attempt === undefined ? ref : JSON.stringify([ref, attempt]))
      return () => {
        const member = run.frame.activities[0]
        const last = attempts.at(-1)
        const failure = Option.getOrUndefined(run.frame.at(m.Declined))
        const waiting = member?.status === "Retrying"
        const active = member?.status === "Running"
        const attempt = member?.attempt ?? retired?.attempt ?? last?.attempt ?? 1
        const ref = member?.ref ?? retired?.ref
        return {
          rows: [
            readout("ChargeCard", member?.status ?? "Retired"),
            readout("Attempt", attempt),
            readout("idempotencyKey", ref === undefined ? (last?.key ?? "—") : keyOf(ref)),
            readout("includeAttempt", `${activityLabel} · attempt ${attempt}`),
            readout("Wire key with attempt", keyOf(ref, attempt)),
            readout("Handler calls", attempts.map((a) => a.attempt).join(" → ") || "—"),
            readout(
              "Policy evaluations",
              member?.retryJournal?.evaluations.length ??
                retired?.evaluations ??
                (last?.attempt === 2 ? 1 : 0),
            ),
            readout("Last failure", failure?.lastFailure ?? "—"),
          ],
          controls: [
            control(
              "charge",
              attempt === 1 ? "Charge card" : "Run attempt 2",
              active,
              () => {
                if ("paymentBindings" in m) {
                  const registration =
                    "Halted" in m
                      ? retry03.PaymentChart.registration(m.paymentBindings(record))
                      : retry02.PaymentChart.registration(m.paymentBindings(record))
                  run.execute(member!, registration)
                } else {
                  record(member!.attempt, member!.ref)
                  run.accept(run.sim.reject(m.ChargeCard, Cause.fail("busy")), "ChargeCard.Error")
                }
              },
              "resolve",
            ),
            ...("RetryOnce" in m
              ? [
                  control(
                    "retry",
                    "Start retry",
                    waiting,
                    () => run.step({ ...member!, _tag: "Retry" }),
                    "advance",
                  ),
                ]
              : []),
            ...("Halted" in m
              ? [
                  control(
                    "defect",
                    "Die inside handler",
                    active,
                    () => {
                      if (member)
                        retired = {
                          attempt: member.attempt,
                          ref: member.ref,
                          evaluations: member.retryJournal?.evaluations.length ?? 0,
                        }
                      run.accept(
                        run.sim.reject(m.ChargeCard, Cause.die("Broken adapter")),
                        "ChargeCard.Defect",
                      )
                    },
                    "reject",
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

function release(m: typeof dispositions01 | typeof dispositions02) {
  return demonstration(
    m.ReleaseChart,
    lab(m.ReleaseChart, (run) => () => {
      const live = run.frame.activities.length > 0
      return {
        rows: [
          readout("Mounted activities", run.frame.activities.length),
          readout("Disposition", run.trace.at(-1)?.op ?? "—"),
        ],
        controls: [
          control(
            "done",
            "Publish release",
            live,
            () => run.accept(run.sim.resolve(m.Publish, "v1"), "Publish.Done"),
            "resolve",
          ),
          control(
            "typo",
            "Reject a typo",
            live,
            () => run.accept(run.sim.reject(m.Publish, Cause.fail("typo")), "Publish.Error"),
            "reject",
          ),
          control(
            "other",
            "Reject missing rights",
            live,
            () => run.accept(run.sim.reject(m.Publish, Cause.fail("rights")), "Publish.Error"),
            "reject",
          ),
          ...("Index" in m
            ? [
                control(
                  "die",
                  "Break Publish",
                  live,
                  () =>
                    run.accept(run.sim.reject(m.Publish, Cause.die("Broken publisher")), "Publish.Defect"),
                  "reject",
                ),
                control(
                  "index",
                  "Break Index",
                  live,
                  () => run.accept(run.sim.reject(m.Index, Cause.die("Broken index")), "Index.Defect"),
                  "reject",
                ),
              ]
            : []),
        ],
      }
    }),
  )
}

export const supervision = {
  modeled01: review(modeled01),
  modeled02: review(modeled02),
  activity01: activity(activity01),
  activity02: activity(activity02),
  childDefect01: childDefect(childDefect01),
  childDefect02: childDefect(childDefect02),
  causes01: review(causes01),
  causes02: review(causes02),
  retry01: payment(retry01),
  retry02: payment(retry02),
  retry03: payment(retry03),
  dispositions01: release(dispositions01),
  dispositions02: release(dispositions02),
}
