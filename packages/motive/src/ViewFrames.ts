import { Effect, Stream } from "effect"
import * as Engine from "./Engine.js"
import type { Frame, Identity } from "./Snapshot.js"

export function readAfterTimeout(millis = 30_000) {
  if (!Number.isSafeInteger(millis) || millis < 1) throw new RangeError("InvalidReadAfterTimeoutMillis")
  return millis
}

/** Only unary reads have a deadline. Stop the clock before authorization and
 * projection, even if they suspend. Earlier commits do not reset the wait. */
export function viewFrames(
  frames: Stream.Stream<Frame, Engine.ViewError>,
  who: Identity,
  floor: Engine.Position | undefined,
  timeout: number | undefined,
) {
  if (!floor) return frames
  const mismatch = () =>
    new Engine.PositionMismatch({
      ...who,
      ...(Number.isSafeInteger(floor.seq) && { floor: floor.seq }),
    })
  if (
    floor.chart !== who.chartName ||
    floor.instance !== who.instanceId ||
    !Number.isSafeInteger(floor.seq) ||
    floor.seq < 1
  )
    return Stream.fail(mismatch())
  const eligible = Stream.filterEffect(frames, (snapshot) =>
    snapshot.seq >= floor.seq
      ? Effect.succeed(true)
      : snapshot._tag === "Running"
        ? Effect.succeed(false)
        : Effect.fail(mismatch()),
  )
  if (timeout === undefined) return eligible
  return Stream.fromEffect(
    Stream.runHead(eligible).pipe(
      Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(mismatch()) }),
      Effect.flatMap((head) => Effect.fromOption(head, mismatch)),
    ),
  )
}
