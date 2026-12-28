import { Simulator } from "@radiantops/motive"
import { Kernel, type ResourceProtocol } from "@radiantops/motive/driver"
import { DateTime, Effect, Option, Result } from "effect"
import { readout } from "../runtime.js"
import { control, lab, operation } from "./lab.js"
import * as issue from "./charts/expiry01.js"
import * as lifetime from "./charts/expiry02.js"
import * as admission from "./charts/expiry03.js"
import * as late from "./charts/expiry04.js"

function expiration(example: typeof issue | typeof lifetime | typeof admission) {
  return lab(example.chart, () => {
    let run: Simulator.Simulator = Effect.runSync(Simulator.make(example.chart, { ...example.options }))
    let prior: ResourceProtocol.Retention | undefined
    let stale = "None"
    let first: ResourceProtocol.Retention | undefined
    const provider = () => Object.values(run.snapshot.facets.providers)[0]!
    const retained = () => Object.values(provider().retention)[0]
    function publish() {
      if (run.snapshot.configuration.includes("Open.Ready"))
        run = Result.getOrThrow(
          run.send((example === lifetime ? lifetime.Again : admission.Again).make({})),
        )
      run = Result.getOrThrow(run.resolve(example.Issue, example.prepared))
      first ??= retained()
    }
    return () => {
      const item = retained()
      const now = DateTime.toEpochMillis(run.now)
      const ready = run.snapshot.configuration.includes("Open.Ready")
      const reading = run.snapshot.configuration.includes("Open.Reading")
      const log = run.trace.flatMap((t) => t.step?.plan ?? []).filter((i) => i._tag === "Settle")
      const winner = log.find((i) => i.operation._tag !== "Publish")
      const status =
        example === lifetime ? Option.getOrUndefined(run.snapshot.at(lifetime.Open))?.result : undefined
      return {
        run,
        controls: [
          control(
            "publish",
            ready ? "Republish code-1" : "Publish code-1",
            (ready && example !== issue) || run.snapshot.configuration.includes("Open.Issuing"),
            publish,
            "resolve",
          ),
          control(
            "tick",
            "Advance 40 ms",
            !!item && now + 40 < item.deadline!,
            () => {
              run = Result.getOrThrow(run.advance(40))
            },
            "advance",
          ),
          control(
            "expire",
            "Reach deadline",
            !!item,
            () => {
              run = Result.getOrThrow(run.advance(item!.deadline! - now))
            },
            "advance",
          ),
          ...(example === lifetime
            ? [
                control("read", "Request reader", ready, () => {
                  run = Result.getOrThrow(run.send(lifetime.Read.make({})))
                }),
                control(
                  "finish",
                  "Finish read",
                  reading,
                  () => {
                    run = Result.getOrThrow(run.resolve(lifetime.Check, "Read complete"))
                  },
                  "resolve",
                ),
                control("close", "Exit Open", ready, () => {
                  run = Result.getOrThrow(run.send(lifetime.Close.make({})))
                }),
                control("interrupt", "Interrupt venue", ready, () => {
                  run = Result.getOrThrow(run.interrupt())
                }),
              ]
            : []),
          ...(example === admission
            ? [
                control("ack", "Admit at gate A", !!item, () => {
                  prior = item
                  run = Result.getOrThrow(
                    run.send(admission.CodeAdmitted.make({ key: "code-1", evidence: { gate: "A" } })),
                  )
                }),
                control(
                  "stale",
                  "Inject old alarm",
                  !!prior && !!item && prior.generation !== item.generation,
                  () => {
                    const frame = run.snapshot
                    const step = Kernel.step(
                      frame.program,
                      frame,
                      {
                        _tag: "Expire",
                        provider: provider().id,
                        key: prior!.key,
                        generation: prior!.generation,
                      },
                      { now: item!.deadline! },
                    )
                    if (step.committed || step.snapshot !== frame)
                      throw new Error("Old alarm changed a new generation")
                    stale = step.outcome
                  },
                ),
              ]
            : []),
        ],
        rows: [
          readout("Clock", now),
          readout("Code", typeof item?.key === "string" ? item.key : "None"),
          readout(
            "Generation",
            item ? (item.generation === first?.generation ? "Original" : "New") : "None",
          ),
          readout("Generation ID", item?.generation ?? "None"),
          readout("Deadline", item?.deadline ?? "None"),
          readout("Provider", provider().open ? "Open" : "Closed"),
          readout("Owner", run.snapshot._tag),
          readout("Detached", item?.detached ? "Yes" : "No"),
          readout("Readers", provider().ledger.entries.length),
          readout("Reader result", status ?? "None"),
          readout("First disposition", winner?.operation._tag ?? "Pending"),
          readout("Settlement", winner ? JSON.stringify(winner.operation) : "None"),
          readout("Expiry count", log.filter((i) => i.operation._tag === "Expire").length),
          readout("Old alarm", stale),
        ],
      }
    }
  })
}
// Holds each Expire call until the reader delivers it. Publish calls arrive at once.
function lateSettlement() {
  return lab(late.chart, () => {
    let run: Simulator.Simulator = Effect.runSync(Simulator.make(late.chart, { ...late.options }))
    const without = late.store(false)
    const checked = late.store(true)
    const held: ReturnType<typeof operation>[] = []
    let last = "None"
    function deliver(call: ReturnType<typeof operation>) {
      for (const { hooks } of [without, checked]) Effect.runSync(hooks.settle({ ...call }))
      last = call._tag + " · order " + call.order
    }
    function advance(next: Simulator.Simulator) {
      const seen = run.trace.length
      run = next
      for (const { step } of run.trace.slice(seen))
        for (const [index, item] of (step?.plan ?? []).entries()) {
          if (item._tag !== "Settle") continue
          const call = operation(step!, index)
          if (call._tag === "Publish") deliver(call)
          else held.push(call)
        }
    }
    return () => {
      const item = Object.values(Object.values(run.snapshot.facets.providers)[0]!.retention)[0]
      const ready = run.snapshot.configuration.includes("Ready")
      const show = ({ codes }: typeof checked) => (codes.size ? "code-1" : "Empty")
      return {
        run,
        controls: [
          control(
            "publish",
            ready ? "Republish code-1" : "Publish code-1",
            true,
            () => {
              if (ready) advance(Result.getOrThrow(run.send(late.Again.make({}))))
              advance(Result.getOrThrow(run.resolve(late.Issue, late.prepared)))
            },
            "resolve",
          ),
          control(
            "expire",
            "Reach deadline",
            !!item,
            () =>
              advance(Result.getOrThrow(run.advance(item!.deadline! - DateTime.toEpochMillis(run.now)))),
            "advance",
          ),
          control("deliver", "Deliver held Expire", !!held.length, () => deliver(held.shift()!)),
        ],
        rows: [
          readout(
            "Held calls",
            held.map((call) => call._tag + " · order " + call.order).join(", ") || "None",
          ),
          readout("Last call", last),
          readout("Without check", show(without)),
          readout("With check", show(checked)),
        ],
      }
    }
  })
}
export const expiry = {
  expiry01: expiration(issue),
  expiry02: expiration(lifetime),
  expiry03: expiration(admission),
  expiry04: lateSettlement(),
}
