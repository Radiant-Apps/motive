import { Simulator, State, Statechart, States, Violation } from "@radiantops/motive"
import { Effect, Option, Result, Schema, SchemaIssue } from "effect"
import {
  Canary,
  DeploymentEvent,
  Live,
  RolledBack,
  Rollout,
  Telemetry,
} from "../../lessons/wave2a/charts/deployment.js"

export const ParallelInput = Schema.Struct({
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.Finite,
  dashboardUrl: Schema.NonEmptyString,
  changeTicket: Schema.NonEmptyString,
})

export class Deployment extends State.Compound<Deployment>()("Deployment", {
  deploymentId: Schema.NonEmptyString,
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Rollout, Live, RolledBack])
}

export function props(input: typeof ParallelInput.Type): State.PropsOf<typeof Canary> {
  const { minPercent, maxPercent, maxErrorBps } = input
  return { minPercent, maxPercent, maxErrorBps }
}

export function init({ input, instanceId }: { input: typeof ParallelInput.Type; instanceId: string }) {
  return [
    new Deployment({ deploymentId: instanceId, service: input.service, commitSha: input.commitSha }),
    new Rollout({ channel: input.channel, startedBy: input.startedBy }),
    new Canary(props(input)),
    new Telemetry({ dashboardUrl: input.dashboardUrl }),
  ] as const
}

const { BumpCanary, Promote } = DeploymentEvent.cases
const options = { accepts: [BumpCanary, Promote] as const, input: ParallelInput, init }
export const parallelChart = Statechart.make(Deployment, options)

export const presets = {
  "api-v42": {
    service: "checkout-api",
    commitSha: "9f3a1c2",
    channel: "eu-west",
    startedBy: "maya",
    minPercent: 10,
    maxPercent: 50,
    maxErrorBps: 25,
    dashboardUrl: "https://metrics/eu",
    changeTicket: "CHG-812",
  },
  "billing-v19": {
    service: "billing-worker",
    commitSha: "4c8e0b1",
    channel: "us-east",
    startedBy: "devon",
    minPercent: 5,
    maxPercent: 20,
    maxErrorBps: 10,
    dashboardUrl: "https://metrics/us",
    changeTicket: "CHG-904",
  },
}
export type Preset = keyof typeof presets
export function start(name: Preset) {
  return Effect.runSync(Simulator.make(parallelChart, { name, input: presets[name] }))
}
export type Run = ReturnType<typeof start>
export const faults = [
  "Drop Telemetry seed",
  "Seed RolledBack",
  "Duplicate Canary",
  "Omit input schema",
] as const
export type Fault = (typeof faults)[number]

// Assembly without init reports all required paths. Compare those paths with
// the actual tuple, independently of the constructor error returned at boot.
function missingSeed(seeds: readonly object[]) {
  try {
    Statechart.make(Deployment, { input: ParallelInput } as typeof options)
  } catch (error) {
    if (!(error instanceof Violation) || !Array.isArray(error.context)) throw error
    const missing = error.context.find(
      (issue) =>
        issue._tag === "InitiallyEnteredStatesNeedSeeds" &&
        !seeds.some(
          (seed) =>
            State.isClass(seed.constructor) && parallelChart.paths.get(seed.constructor) === issue.path,
        ),
    )
    if (missing) return { law: String(missing._tag), path: [parallelChart.name, missing.path].join(".") }
  }
  return undefined
}

export function probe(name: Preset, fault: Fault) {
  const input = presets[name]
  const seeds: Array<ReturnType<typeof init>[number] | RolledBack> = [...init({ input, instanceId: name })]
  if (fault === "Drop Telemetry seed") seeds.pop()
  if (fault === "Seed RolledBack") seeds.push(new RolledBack({ reason: "none" }))
  if (fault === "Duplicate Canary") seeds.push(seeds[2]!)
  const tuple = seeds.map((seed) => seed._tag)
  const missing = fault === "Drop Telemetry seed" ? missingSeed(seeds) : undefined
  // Only this boundary bypasses the tuple check, so we can inspect boot failures too.
  const broken = {
    accepts: options.accepts,
    ...(fault === "Omit input schema" ? {} : { input: ParallelInput }),
    init: () => seeds,
  }
  try {
    const chart = Statechart.make(Deployment, broken as unknown as typeof options)
    const result = Effect.runSync(Effect.result(Simulator.make(chart, { name, input })))
    if (Result.isFailure(result)) return { tuple, missing, error: result.failure }
  } catch (error) {
    if (error instanceof Violation) return { tuple, missing, error }
    throw error
  }
  throw new Error("Unexpected boot with " + fault)
}

const format = SchemaIssue.makeFormatterStandardSchemaV1()
export function validationIssues(error: Violation | Schema.SchemaError) {
  if (Schema.isSchemaError(error)) return format(error.issue).issues
  // Effect class constructors throw an Error whose cause is the Schema issue.
  const cause = error.context instanceof Error ? error.context.cause : undefined
  return SchemaIssue.isIssue(cause) ? format(cause).issues : []
}

export function shapes(run: Run, preset: Preset) {
  return Option.map(run.snapshot.at(Canary), (facet: State.DataOf<typeof Canary>) => ({
    props: props(presets[preset]),
    facet,
    encoded: Schema.encodeSync(Canary)(facet),
  }))
}

export const windows = {
  "10..50%": { minPercent: 10, maxPercent: 50 },
  "80..20%": { minPercent: 80, maxPercent: 20 },
}
export function update(run: Run, action: keyof typeof windows | "Promote") {
  return run.send(
    action === "Promote" ? Promote.make({ promotedBy: "sam" }) : BumpCanary.make(windows[action]),
  )
}
