import type { Frame } from "@radiantops/motive"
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

/** The host owns access to decoded, retained frames. A serialized inspection
 * alone cannot supply a chart program or its native state instances. */
export interface ForkSource extends Omit<ForkInput, "snapshot" | "baseSeq" | "label"> {
  readonly snapshotAt: (seq: number) => Frame | undefined
  readonly live: () => Frame
}

export function makeForkBridge(source: ForkSource) {
  return Effect.gen(function* () {
    const current = yield* SubscriptionRef.make<ForkSession | null>(null)
    const open = (baseSeq: number, label?: string) =>
      SubscriptionRef.updateEffect(current, () => {
        if (!Number.isSafeInteger(baseSeq) || baseSeq < 1)
          return Effect.fail(new ForkCreationError({ baseSeq: null, reason: "Select a retained step." }))
        const snapshot = source.snapshotAt(baseSeq)
        if (!snapshot)
          return Effect.fail(
            new ForkCreationError({ baseSeq, reason: "The native frame is no longer retained." }),
          )
        const live = source.live()
        if (
          snapshot.instanceId !== live.instanceId ||
          snapshot.program !== live.program ||
          live.seq < baseSeq
        )
          return Effect.fail(
            new ForkCreationError({ baseSeq, reason: "The frame does not belong to the live instance." }),
          )
        return createForkSession({
          ...source,
          snapshot,
          baseSeq,
          ...(label === undefined ? {} : { label }),
        })
      })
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
