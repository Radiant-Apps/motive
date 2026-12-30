// Mutate the same complete programs readers can copy, once per diagnostic.
export function facetDiagnostics(files: ReadonlyMap<string, string>) {
  const seeds = files.get("parallel-init.ts")!
  const entry = files.get("rollout-producers.ts")!
  const single = files.get("promote-canary.ts")!
  const telemetry = "new Telemetry({ dashboardUrl: input.dashboardUrl }),"
  const pair = "[Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],"
  return {
    InitiallyEnteredStatesNeedSeeds: seeds.replace(telemetry, ""),
    SeedMustBeInitiallyEntered: seeds.replace(
      telemetry,
      telemetry + ' new RolledBack({ reason: "none" }),',
    ),
    DuplicateSeed: seeds.replace(
      telemetry,
      telemetry + " new Canary({ minPercent: 0, maxPercent: 10, maxErrorBps: 5 }),",
    ),
    SeedTupleMustBeFixed: seeds.replace("instanceId }) =>", "instanceId }): [Deployment, ...object[]] =>"),
    InitRequiresInput: single.replace("accepts: [Promote]", "accepts: [Promote], init: () => []"),
    SeedMustBelongToChart:
      seeds.replace(telemetry, telemetry + " new Foreign(),") +
      '\nclass Foreign extends State.Atomic<Foreign>()("Foreign") {}',
    EnteredStatesNeedProducers: entry.replace(pair, ""),
    TransitionPropsTargetMustBeEntered: single.replace(
      "({ event }) => ({ promotedBy: event.promotedBy })",
      '[[Full, () => ({ promotedBy: "sam" })], [Traffic, () => ({})]]',
    ),
    DuplicateEntryProducer: single.replace(
      "({ event }) => ({ promotedBy: event.promotedBy })",
      '[[Full, () => ({ promotedBy: "sam" })], [Full, () => ({ promotedBy: "sam" })]]',
    ),
    ExactConstructorInputRequired: single.replace(
      "promotedBy: event.promotedBy",
      "promotedBy: event.promotedBy, extra: true",
    ),
    ParallelTargetsNeedProducerPairs: entry.replace(
      /on\(StartRollout, Rollout, \[[\s\S]+?\]\),\n  \]\)/u,
      "on(StartRollout, [Canary, Telemetry], () => ({})),\n  ])",
    ),
  }
}
