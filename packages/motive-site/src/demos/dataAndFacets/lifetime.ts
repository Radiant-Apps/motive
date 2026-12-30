import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import {
  DeploymentChart,
  DeploymentEvent,
  Deployment,
  Preflight,
  Rollout,
  Traffic,
  Canary,
  Full,
  Telemetry,
  Live,
  RolledBack,
} from "../../lessons/wave2a/charts/deployment.js"

const rollout = {
  channel: "eu-west",
  startedBy: "maya",
  minPercent: 10,
  maxPercent: 25,
  maxErrorBps: 25,
  dashboardUrl: "https://metrics/eu",
}
const events = DeploymentEvent.cases
export const commands = {
  RecordCheck: events.RecordCheck.make({}),
  StartRollout: events.StartRollout.make(rollout),
  BumpCanary: events.BumpCanary.make({ minPercent: 25, maxPercent: 50 }),
  MuteAlerts: events.MuteAlerts.make({}),
  Promote: events.Promote.make({ promotedBy: "sam" }),
  Rollback: events.Rollback.make({ reason: "p99 latency spike" }),
  RetryRollout: events.RetryRollout.make(rollout),
  Complete: events.Complete.make({ finishedBy: "sam" }),
}
export type Command = keyof typeof commands
export function start() {
  return Effect.runSync(
    Simulator.make(DeploymentChart, {
      name: "dep-204",
      input: {
        service: "checkout-api",
        commitSha: "9f3a1c2",
        requestedBy: "maya",
        changeTicket: "CHG-812",
      },
    }),
  )
}
export type Run = ReturnType<typeof start>
export function available({ snapshot }: Run) {
  const preflight = Option.isSome(snapshot.at(Preflight))
  const canary = Option.isSome(snapshot.at(Canary))
  const telemetry = snapshot.at(Telemetry)
  return {
    RecordCheck: preflight,
    StartRollout: preflight,
    BumpCanary: canary,
    MuteAlerts: Option.isSome(telemetry) && !telemetry.value.alertsMuted,
    Promote: canary,
    Rollback: Option.isSome(snapshot.at(Rollout)),
    RetryRollout: Option.isSome(snapshot.at(RolledBack)),
    Complete: Option.isSome(snapshot.at(Full)),
  }
}
export function send(run: Run, command: Command) {
  return Result.getOrThrow(run.send(commands[command]))
}

const tree = [Deployment, Preflight, Rollout, Traffic, Canary, Full, Telemetry, Live, RolledBack] as const
export function inspect(run: Run, previous?: Run["snapshot"]) {
  return tree.map((state) => {
    const path = DeploymentChart.paths.get(state)!
    const name = path.split(".").at(-1) || DeploymentChart.name
    const depth = path ? path.split(".").length : 0
    const current = Option.getOrUndefined(run.snapshot.at(state))
    const before = previous && Option.getOrUndefined(previous.at(state))
    const badge = !current
      ? before
        ? "Exited → None"
        : ""
      : !previous
        ? "Seeded"
        : !before
          ? "Entered fresh"
          : before === current
            ? "Survived"
            : "Updated"
    const fields = current && Object.entries(current).filter(([key]) => key !== "_tag")
    if (current instanceof Canary) fields?.push(["span", current.span])
    return { name, depth, badge, fields }
  })
}
