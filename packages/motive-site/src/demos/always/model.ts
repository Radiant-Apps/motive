import { Simulator } from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { Effect, Option, Result, Schema } from "effect"
import { Begin, CheckoutChart, VerifyAddress } from "./checkout.js"
import { CyclicCheckoutChart } from "./cycle.js"

export interface Settings {
  readonly totalCents: number
  readonly addressVerified: boolean
  readonly loop: boolean
}

const limit = Schema.Struct({ limit: Schema.Int, trigger: Schema.String })
type Failure = { tag: string; limit: number; trigger: string }
export type Session = {
  readonly settings: Settings
  readonly error?: Failure
} & (
  | { readonly cyclic: false; readonly run: Simulator.Simulator<typeof CheckoutChart> }
  | { readonly cyclic: true; readonly run: Simulator.Simulator<typeof CyclicCheckoutChart> }
)

export function start(
  settings: Settings = { totalCents: 12000, addressVerified: true, loop: false },
): Session {
  return settings.loop
    ? { settings, cyclic: true, run: Effect.runSync(Simulator.make(CyclicCheckoutChart)) }
    : { settings, cyclic: false, run: Effect.runSync(Simulator.make(CheckoutChart)) }
}

export function dispatch(session: Session, command: string): Session {
  const { run, settings } = session
  const { totalCents, addressVerified } = settings
  const leaf = run.snapshot.configuration.at(-1)
  if (command === "Reset") return start(settings)
  if (command === "standard" || command === "high") {
    const cents = command === "standard" ? 12000 : 85000
    return cents === totalCents ? session : start({ ...settings, totalCents: cents })
  }
  if (command === "verified" || command === "missing") {
    const verified = command === "verified"
    return verified === addressVerified ? session : start({ ...settings, addressVerified: verified })
  }
  if (command === "normal" || command === "cycle") {
    const loop = command === "cycle"
    return loop === settings.loop ? session : start({ ...settings, loop })
  }
  if (command === "VerifyAddress" && !session.cyclic && leaf === "Validating")
    return { ...session, run: Result.getOrThrow(session.run.send(VerifyAddress.make({}))) }
  if (command !== "Begin" || leaf !== "Idle") return session
  const event = Begin.make({ totalCents, addressVerified })
  if (!session.cyclic) return { ...session, run: Result.getOrThrow(session.run.send(event)) }
  const result = session.run.send(event)
  if (Result.isSuccess(result)) return { ...session, run: result.success }
  const failure = result.failure
  if (
    failure._tag !== "MicrostepLimitExceeded" ||
    !("context" in failure) ||
    !Schema.is(limit)(failure.context)
  )
    throw failure
  return {
    ...session,
    error: {
      tag: failure._tag,
      limit: failure.context.limit,
      trigger: failure.context.trigger || "always",
    },
  }
}

export function inspect({ run, settings, error }: Session) {
  const root = settings.loop ? CyclicCheckoutChart.root : CheckoutChart.root
  const commits = run.trace.flatMap(({ step }) => {
    if (!step?.committed) return []
    const { snapshot } = step
    const { prepared, addressVerified, stampedIn } = Option.getOrThrow(snapshot.at(root))
    return [
      { seq: snapshot.seq, leaf: snapshot.configuration.at(-1)!, prepared, addressVerified, stampedIn },
    ]
  })
  const nodes = run.snapshot.program.nodes
  const tag = (i: number) => nodes[i]!.tag
  const trace = run.trace.at(-1)!.step!.trace!
  const exits = new Set(trace.flatMap((row) => row.exits))
  // The only raise here is on entry. Follow the compiled actions until the
  // corresponding trigger appears, including across eventless transitions.
  let queued: string | undefined
  const rows = error
    ? []
    : trace.map((row, index) => {
        const trigger = row.trigger.replace(/^e:/u, "") || "always"
        const delivered = queued === trigger
        if (delivered) queued = undefined
        for (const i of row.entries) {
          for (const action of nodes[i]!.actions.entry)
            if (action.kind === "raise" && action.event) queued = eventName(action.event)
        }
        const entered = row.entries.at(-1)
        const leaf = tag(entered ?? row.winners[0]!.source)
        // Validating has exactly two ordered automatic exits. The next winner
        // proves which guard passed, or both declined if the queue ran instead.
        const next = trace[index + 1]
        const target = next?.trigger === "" ? next.entries.map(tag).at(-1) : undefined
        const guards =
          leaf === "Validating" && (entered !== undefined || trigger === "VerifyAddress")
            ? [
                {
                  name: "isStandardOrder",
                  target: "Ready",
                  result: target === "Ready" ? "passed" : "declined",
                },
                {
                  name: "isHighValueOrder",
                  target: "ManualReview",
                  result:
                    target === "Ready" ? "skipped" : target === "ManualReview" ? "passed" : "declined",
                },
              ]
            : []
        return {
          index: row.index,
          trigger: row.trigger === "boot" ? "start" : trigger,
          exited: row.exits.map(tag).at(-1),
          leaf,
          transient: entered !== undefined && exits.has(entered),
          guards,
          queued,
          delivered,
        }
      })
  return { commits, rows, error, transient: rows.filter((row) => row.transient).map((row) => row.leaf) }
}
