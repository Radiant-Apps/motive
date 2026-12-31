import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Start = Schema.TaggedStruct("Start", { sha: Schema.NonEmptyString })
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const FileChecked = Schema.TaggedStruct("FileChecked", { checked: Schema.Int })
export const ScanMetric = Schema.TaggedStruct("ScanMetric", {
  sha: Schema.NonEmptyString,
  files: Schema.Int,
})
export const RateLimited = Schema.TaggedStruct("RateLimited", { reason: Schema.NonEmptyString })

export const RunScan = Activity.make("RunScan", {
  input: Schema.Struct({ prId: Schema.NonEmptyString, sha: Schema.NonEmptyString }),
  success: Schema.Struct({ findings: Schema.Int }),
  error: RateLimited,
  sends: [FileChecked],
  emits: [ScanMetric],
})

const rules = Rules.of<typeof CodeScan>()

export class CodeScan extends State.Compound<CodeScan>()("CodeScan", {
  prId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Queued, Scanning, Failed, Reviewed])
}

export class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on }) => [
    on(Start, Scanning, ({ event }) => ({ sha: event.sha, checked: 0 })),
  ])
}

export class Scanning extends State.Atomic<Scanning>()("Scanning", {
  sha: Schema.NonEmptyString,
  checked: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      RunScan,
      Query.gen(function* () {
        return { prId: (yield* CodeScan).prId, sha: (yield* Scanning).sha }
      }),
    ),
    on(FileChecked).update(Scanning, ({ event }) => ({ checked: event.checked })),
    on(RunScan.Done, Reviewed, ({ event }) => event.value),
    on(RunScan.Error, Failed, ({ event }) => ({ reason: event.error.reason })),
    on(Cancel, Queued),
  ])
}

export class Failed extends State.Atomic<Failed>()("Failed", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Start, Scanning, ({ event }) => ({ sha: event.sha, checked: 0 })),
  ])
}

export class Reviewed extends State.Done<Reviewed>()("Reviewed", Schema.Struct({ findings: Schema.Int })) {}

export const CodeScanChart = Statechart.make(CodeScan, {
  input: Schema.Struct({ prId: Schema.NonEmptyString }),
  init: ({ input }) => [new CodeScan(input)],
  accepts: [Start, Cancel],
})
