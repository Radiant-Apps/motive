import {
  Activity,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Simulator,
  type Frame,
} from "@radiantops/motive"
import { activation, ActivityHost, Kernel, type Decision, type Stimulus } from "@radiantops/motive/driver"
import { Cause, Effect, Exit, Result, Schema, Scope } from "effect"

export const RateLimited = Schema.TaggedStruct("RateLimited", { retryAfterMs: Schema.Int })
export const CardDeclined = Schema.TaggedStruct("CardDeclined", { code: Schema.String })
export const ChargeError = Schema.Union([RateLimited, CardDeclined])

export const PaymentSession = Resource.make("PaymentSession", {
  key: Schema.String,
  resource: Schema.Struct({ token: Schema.String }),
})

export const Charge = Activity.make("Charge", {
  input: Schema.Struct({
    amountCents: Schema.Int,
    session: PaymentSession.Input,
  }),
  success: Schema.Struct({ receiptId: Schema.String }),
  error: ChargeError,
})

export const ChargeRetry = Retry.make("ChargeRetry")
const rules = Rules.of<typeof Payment>()

export class Payment extends State.Compound<Payment>()("Payment", {
  sessionKey: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("sess-42"))),
  amountCents: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(4900))),
}) {
  static states = States.make(() => [Charging, Paid, Cooldown, NeedsNewCard, Halted])
  static rules = rules(this, ({ provide }) => [provide(PaymentSession)])
}

export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Charge,
      Query.gen(function* () {
        const payment = yield* Payment
        return {
          amountCents: payment.amountCents,
          session: PaymentSession.acquire(payment.sessionKey),
        }
      }),
    ).retry(ChargeRetry),
    on(Charge.Done, Paid, ({ event }) => ({ receiptId: event.value.receiptId })),
    on(Charge.Error, ({ match }) =>
      match
        .tag("RateLimited", (then) =>
          then(Cooldown, ({ event }) => ({
            retryAfterMs: event.error.retryAfterMs,
            reasonCount: event.cause.reasons.length,
          })),
        )
        .tag("CardDeclined", (then) => then(NeedsNewCard, ({ event }) => ({ code: event.error.code })))
        .tag("ResourceUnavailable", (then) => then.escalate())
        .exhaustive(),
    ),
    on(Charge.Defect, Halted, ({ event }) => ({ incidentId: event.incident.incidentId })),
  ])
}

export class Paid extends State.Atomic<Paid>()("Paid", { receiptId: Schema.String }) {}
export class Cooldown extends State.Atomic<Cooldown>()("Cooldown", {
  retryAfterMs: Schema.Int,
  reasonCount: Schema.Int,
}) {}
export class NeedsNewCard extends State.Atomic<NeedsNewCard>()("NeedsNewCard", {
  code: Schema.String,
}) {}
export class Halted extends State.Atomic<Halted>()("Halted", { incidentId: Schema.String }) {}

export const PaymentChart = Statechart.make(Payment)

const limited = RateLimited.make({ retryAfterMs: 1500 })
const declined = CardDeclined.make({ code: "insufficient_funds" })
const defect = "SDK TypeError: missing header"
export const Unavailable = Resource.Unavailable(PaymentSession)
const unavailable = Unavailable.make({
  resource: "PaymentSession",
  key: "sess-42",
  permits: 1,
  path: ["session"],
  reason: "Busy",
})

const failures = {
  "rate-limited": Cause.fail(limited),
  "card-declined": Cause.fail(declined),
  "multi-fail": Cause.fromReasons<typeof ChargeError.Type>([
    Cause.makeFailReason(limited),
    Cause.makeFailReason(declined),
  ]),
  die: Cause.die(defect),
  mixed: Cause.fromReasons([Cause.makeFailReason(limited), Cause.makeDieReason(defect)]),
}
type Trigger = keyof typeof failures | "resource-unavailable"
export type Action = Trigger | "retry" | "off" | "on" | "Reset"

export interface PaymentState {
  readonly sim: Simulator.Simulator<typeof PaymentChart>
  readonly retryEnabled: boolean
  readonly evaluations: number
  readonly attempt: number
  readonly trigger?: Trigger
  readonly cause?: Cause.Cause<unknown>
  readonly decision: Decision
}

export function startPayment(retryEnabled = false): PaymentState {
  const sim = Effect.runSync(Simulator.make(PaymentChart))
  return {
    sim,
    retryEnabled,
    evaluations: 0,
    attempt: sim.snapshot.activities[0]!.attempt,
    decision: sim.trace[0]!.step!,
  }
}

const sessions = PaymentSession.toLayer(
  PaymentSession.of({
    acquire: ({ key }) => Effect.succeed({ token: key }),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)

// Each click gets a scoped activation. On the second attempt the host reconstructs
// the policy from the committed journal, replaying the first predicate check.
function runAttempt(initial: Decision, trigger: Trigger): PaymentState {
  const head = initial.snapshot
  const member = head.activities[0]!
  const owner = { chartName: head.chartName, instanceId: head.instanceId }
  let evaluations = 0
  let decision = initial
  let cause: Cause.Cause<unknown> | undefined
  const registration = PaymentChart.registration({
    activities: {
      Charge: Charge.of(() =>
        trigger === "resource-unavailable"
          ? Effect.die("A refused claim cannot enter the handler")
          : Effect.failCause(failures[trigger]),
      ),
    },
    retries: {
      ChargeRetry: () => ({
        times: 1,
        while: (error) => {
          evaluations++
          return error._tag === "RateLimited"
        },
      }),
    },
  })
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Scope.fork(yield* Effect.scope, "sequential")
        const act = yield* activation(yield* registration, owner, scope)
        yield* ActivityHost.run({
          act,
          scope,
          member: trigger === "resource-unavailable" ? { ...member, refusal: unavailable } : member,
          mount: head.program.mounts[member.mount]!,
          meta: initial.meta,
          provenance: { _tag: "CommittedIntent", owner, seq: initial.meta.seq, actionIndex: member.mount },
          providers: () => decision.snapshot.facets.providers,
          bindings: () => act,
          current: () => decision.snapshot.activities[0] === member,
          submit: (packet) =>
            Effect.sync(() => {
              if (packet._tag === "Outcome" && Exit.isFailure(packet.exit)) cause = packet.exit.cause
              decision = commit(decision.snapshot, packet, initial.meta.receivedAt)
              return decision
            }),
        })
      }).pipe(Effect.provide(sessions)),
    ),
  )
  const sim = Effect.runSync(Simulator.fromSnapshot(PaymentChart, decision.snapshot))
  return {
    sim,
    retryEnabled: true,
    trigger,
    evaluations,
    attempt: member.attempt,
    decision,
    ...(cause && { cause }),
  }
}

function commit(frame: Frame, packet: Stimulus, now: number) {
  const decision = Kernel.step(frame.program, frame, packet, { trace: true, beginOnArm: true, now })
  if (!decision.committed) throw new Error(packet._tag + " was " + decision.outcome)
  return decision
}

export function triggerPayment(state: PaymentState, action: Action): PaymentState {
  if (action === "Reset") return startPayment(state.retryEnabled)
  if (action === "on" || action === "off")
    return (action === "on") === state.retryEnabled ? state : startPayment(action === "on")
  const frame = state.sim.snapshot
  const member = frame.activities[0]
  if (action === "retry") {
    if (member?.status !== "Retrying" || !state.trigger) return state
    return runAttempt(commit(frame, { ...member, _tag: "Retry" }, member.deadline!), state.trigger)
  }
  if (member?.status === "Retrying") return state
  const ready = member ? state : startPayment(state.retryEnabled)
  if (ready.retryEnabled) return runAttempt(ready.decision, action)
  // Simulator.reject injects the final outcome directly, skipping the host policy.
  const cause = action === "resource-unavailable" ? Cause.fail(unavailable) : failures[action]
  const sim = Result.getOrThrow(ready.sim.reject(Charge, cause))
  return { ...ready, sim, trigger: action, cause, decision: sim.trace.at(-1)!.step! }
}
