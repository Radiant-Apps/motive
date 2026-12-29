import type { Frame } from "@radiantops/motive"
import type { ReadModel } from "@radiantops/motive-ui"
import { Effect, SubscriptionRef } from "effect"
import type { ManualSendRequest } from "../Contracts.js"
import {
  createForkSession,
  ForkCreationError,
  type ForkInput,
  ForkNotFoundError,
  type ForkResult,
  type ForkSession,
  sendToFork,
} from "./ForkEngine.js"
import { timelineFrame } from "./TimelineFrame.js"

/** Return a native frame or a timeline row addressed with ReadModel.inspectStepRow.
 * Keep the row's identity and rules digest alongside its encoded snapshot.
 * Rows support running roots with no history or Resources and only armed,
 * inputless timers. Family keys must be recoverable from the owning state
 * alone. Supply a native frame when the row cannot prove all active work. */
export interface ForkSource extends Omit<ForkInput, "snapshot" | "baseSeq" | "label"> {
  readonly snapshotAt: (seq: number) => Frame | ReadModel.InspectStepRow | undefined
  readonly live: () => Frame
}

export function makeForkBridge(source: ForkSource) {
  return Effect.gen(function* () {
    const current = yield* SubscriptionRef.make<ForkSession | null>(null)
    const open = (baseSeq: number, label?: string) =>
      SubscriptionRef.updateEffect(current, () =>
        Effect.gen(function* () {
          if (!Number.isSafeInteger(baseSeq) || baseSeq < 1)
            return yield* new ForkCreationError({ baseSeq: null, reason: "Select a retained step." })
          const retained = source.snapshotAt(baseSeq)
          if (!retained)
            return yield* new ForkCreationError({ baseSeq, reason: "The step is no longer retained." })
          const live = source.live()
          const snapshot =
            "snapshot" in retained
              ? yield* Effect.try({
                  try: () => timelineFrame(retained, live),
                  catch: (error) =>
                    new ForkCreationError({
                      baseSeq,
                      reason: error instanceof Error ? error.message : "Cannot decode this step.",
                    }),
                })
              : retained
          if (
            snapshot.instanceId !== live.instanceId ||
            snapshot.program !== live.program ||
            live.seq < baseSeq
          )
            return yield* new ForkCreationError({
              baseSeq,
              reason: "The frame does not belong to the live instance.",
            })
          return yield* createForkSession({
            ...source,
            snapshot,
            baseSeq,
            ...(label === undefined ? {} : { label }),
          })
        }),
      )
    // Atomically check the branch identity and advance the immutable session.
    // An outstanding form on a replaced branch can never retarget its send.
    const send = (branchId: string, request: ManualSendRequest) =>
      SubscriptionRef.modifyEffect(current, (session) =>
        Effect.gen(function* () {
          if (!session || session.branchId !== branchId) return yield* new ForkNotFoundError({ branchId })
          const result = yield* sendToFork(session, { ...request, branchId, live: source.live() })
          return [result, result.session] satisfies readonly [ForkResult, ForkSession]
        }),
      )
    const close = (branchId: string) =>
      SubscriptionRef.updateEffect(current, (session) =>
        session?.branchId === branchId
          ? Effect.succeed(null)
          : Effect.fail(new ForkNotFoundError({ branchId })),
      )
    return {
      open,
      send,
      close,
      current: SubscriptionRef.get(current),
      changes: SubscriptionRef.changes(current),
      source,
    }
  })
}
export type ForkBridge = Effect.Success<ReturnType<typeof makeForkBridge>>
