import { Simulator, type Frame } from "@radiantops/motive"
import { ResourceScheduling, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, Option, Result } from "effect"
import { readout } from "../runtime.js"
import { control, lab } from "./lab.js"
import * as weight from "./charts/capacity01.js"
import * as queue from "./charts/capacity02.js"
import * as fast from "./charts/capacity03.js"

function ledger(frame: Frame) {
  return Object.values(frame.facets.providers)[0]!.ledger
}
function held(book: ResourceScheduling.Ledger) {
  return book.entries.reduce((n, e) => n + (e.status === "Granted" ? e.permits : 0), 0)
}
const capacity01 = lab(weight.chart, () => {
  let run = Effect.runSync(Simulator.make(weight.chart, { input: 2 }))
  let result = "None"
  function probe(permits: number) {
    const claim = weight.probe(permits)
    const request = {
      ...claim,
      id: "probe",
      owner: "probe",
      path: [],
      keyId: "$" + ResourceProtocol.canonical(claim.key),
      contention: "FailFast" as const,
    }
    result = ResourceScheduling.acquire(ledger(run.snapshot), request).status
  }
  return () => {
    const book = ledger(run.snapshot)
    return {
      run,
      controls: [
        control("large", "Probe 3 permits", true, () => probe(3)),
        control("grow", "Grow to 4", book.capacity === 2, () => {
          run = Result.getOrThrow(run.send(weight.Resize.make({ capacity: 4 })))
          result = "None"
        }),
        control("same", "Probe gpu again", true, () => probe(1)),
      ],
      rows: [
        readout("Held", held(book) + " of " + book.capacity),
        readout("Exclusive key", book.exclusive ? String(book.entries[0]!.key) : "No"),
        readout("Probe", result),
      ],
    }
  }
})
/** The permits that each class got since the start, beside its weight. */
function shares(run: Simulator.Simulator) {
  const { policy } = ledger(run.snapshot)
  if (policy._tag !== "weightedFair") return []
  const claims = run.trace
    .flatMap((t) => t.step?.plan ?? [])
    .flatMap((i) => (i._tag === "Start" && i.member.status === "Running" ? (i.member.claims ?? []) : []))
  return Object.entries(policy.weights).map(([name, weight]) => {
    const got = claims.reduce((n, c) => n + (c.serviceClass === name ? c.permits : 0), 0)
    return `${name} got ${got}, weight ${weight}`
  })
}
function describe(run: Simulator.Simulator) {
  return ledger(run.snapshot)
    .entries.map((e) => [e.order, String(e.key), e.status, "passes " + e.overtakes].join(" · "))
    .concat(shares(run))
    .join(" | ")
}
const capacity02 = lab(queue.chart, () => {
  const branches: Simulator.Simulator[] = queue.policies.map((p, i) =>
    Effect.runSync(Simulator.make(i === 0 ? queue.chart : queue.studio(p), { input: 2 })),
  )
  function resize(capacity: number) {
    for (const [i, run] of branches.entries())
      branches[i] = Result.getOrThrow(run.send(queue.Resize.make({ capacity })))
  }
  return () => {
    const run = branches[0]!
    const current = ledger(run.snapshot)
    return {
      run,
      controls: [
        control("pause", "Pause at 0", current.capacity !== 0, () => resize(0)),
        control("shrink", "Resize to 2", current.capacity !== 2, () => resize(2)),
        control("grow", "Grow to 4", current.capacity !== 4, () => resize(4)),
        control(
          "release",
          "Release holder",
          current.entries.some((e) => e.key === "holder"),
          () => {
            for (const [i, branch] of branches.entries())
              branches[i] = Result.getOrThrow(branch.resolve(queue.Hold, undefined))
          },
          "resolve",
        ),
      ],
      rows: [
        readout("Capacity", current.capacity),
        readout("FIFO permits held", held(current)),
        ...branches.map((b) => readout(ledger(b.snapshot).policy._tag, describe(b))),
      ],
    }
  }
})
const capacity03 = lab(fast.chart, () => {
  let run = Effect.runSync(Simulator.make(fast.chart, { input: 1 }))
  let withdrew = false
  return () => {
    const book = ledger(run.snapshot)
    const waiting = book.entries.filter((e) => e.status === "Waiting").length
    const state = Option.getOrThrow(run.snapshot.at(fast.Studio))
    const starts = run.trace
      .flatMap((t) => t.step?.plan ?? [])
      .filter(
        (i) =>
          i._tag === "Start" &&
          run.snapshot.program.mounts[i.member.mount]!.name === "FailFast" &&
          !i.member.refusal,
      )
    return {
      run,
      controls: [
        control("pause", "Pause at 0", book.capacity > 0, () => {
          run = Result.getOrThrow(run.send(fast.Pause.make({})))
        }),
        control("try", "Try FailFast", !waiting, () => {
          run = Result.getOrThrow(run.send(fast.Try.make({})))
        }),
        control("wait", "Queue Wait", !waiting, () => {
          run = Result.getOrThrow(run.send(fast.Queue.make({})))
          withdrew = false
        }),
        control("cancel", "Leave Queued", !!waiting, () => {
          run = Result.getOrThrow(run.send(fast.Cancel.make({})))
          withdrew = true
        }),
      ],
      rows: [
        readout("Capacity", book.capacity),
        readout("FailFast", state.reason ?? "Pending"),
        readout("Admitted handlers", starts.length),
        readout("Waiting", waiting),
        readout("Withdrawn", withdrew ? "Yes" : "No"),
        readout(
          "Grants released",
          run.trace.flatMap((t) => t.step?.plan ?? []).filter((i) => i._tag === "Release").length,
        ),
      ],
    }
  }
})
export const capacity = { capacity01, capacity02, capacity03 }
