import { Simulator } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import { ChamberChart, Falling, Open, Recurse, rejoin, Rising } from "./chamber.js"

type Run = Simulator.Simulator<typeof ChamberChart>
export const chamberMs = { Fall: 460, Rise: 250 }

const Refusal = Schema.TaggedStruct("RecursiveDepthExceeded", {
  chart: Schema.String,
  depth: Schema.Int,
  maximumDepth: Schema.Int,
})
export type Refusal = typeof Refusal.Type
/** A chain of live chart instances, one for each open chamber. */
export interface Descent {
  /** The `contract.depth` of the innermost live chamber, and the state it is in. */
  readonly depth: () => number
  readonly state: () => "Level" | "Falling" | "Open" | "Rising"
  /** Whether each chamber's floor is down. */
  readonly open: () => readonly boolean[]
  /** What Motive said when the innermost chamber asked for one more. */
  readonly refusal: () => Refusal | undefined
  readonly refusals: () => number
  readonly running: () => boolean
  readonly recurse: () => boolean
  readonly advance: (now: number) => void
}

export function createDescent(): Descent {
  let now = 0
  let refusal: Refusal | undefined
  let refusals = 0
  const timers = chamberMs
  const startAt = () => DateTime.makeUnsafe(now)
  const root = () => Effect.runSync(Simulator.make(ChamberChart, { timers, startAt: startAt() }))
  const live: Run[] = [root()]
  const nameOf = ({ snapshot }: Run) =>
    Option.isSome(snapshot.at(Falling))
      ? "Falling"
      : Option.isSome(snapshot.at(Open))
        ? "Open"
        : Option.isSome(snapshot.at(Rising))
          ? "Rising"
          : "Level"

  /** Birth each child its parent asked for, and hand each finished child back. */
  function settle() {
    for (;;) {
      const leaf = live.at(-1)!
      if (leaf.snapshot._tag === "Done") {
        if (live.length === 1) live[0] = root()
        else {
          live.pop()
          // A waiting parent's clock stood still. Bring it up before it hears back.
          const parent = Result.getOrThrow(live.at(-1)!.advanceTo(startAt()))
          live[live.length - 1] = Result.getOrThrow(rejoin(parent, leaf.snapshot.value))
          continue
        }
        return
      }
      const child = leaf.snapshot.children[0]
      if (!child || child.refusal || child.status !== "Running") return
      live.push(
        Effect.runSync(
          Simulator.make(ChamberChart, {
            timers,
            startAt: startAt(),
            name: Identity.child(child),
            ancestors: leaf.snapshot.ancestry,
            ...(child.depth !== undefined && { depth: child.depth }),
            ...(child.bindings && { delegations: child.bindings }),
          }),
        ),
      )
    }
  }
  const due = (run: Run) =>
    Math.min(
      ...run.snapshot.timers.flatMap(({ status, deadline }) =>
        status === "Running" && deadline !== undefined ? [deadline] : [],
      ),
    )

  return {
    depth: () => live.at(-1)!.snapshot.facets.depth,
    state: () => nameOf(live.at(-1)!),
    open: () => [0, 1, 2].map((i) => live[i] !== undefined && /Falling|Open/u.test(nameOf(live[i]))),
    refusal: () => refusal,
    refusals: () => refusals,
    running: () => live.length > 1 || nameOf(live[0]!) !== "Level",
    recurse() {
      if (live.length > 1 || nameOf(live[0]!) !== "Level") return false
      refusal = undefined
      // Nothing moved the chamber's clock while it lay level.
      const level = Result.getOrThrow(live[0]!.advanceTo(startAt()))
      live[0] = Result.getOrThrow(level.send(Recurse.make({})))
      return true
    },
    advance(to) {
      for (;;) {
        const at = live.length - 1
        const next = due(live[at]!)
        if (next > to) break
        now = Math.max(now, next)
        const run = Result.getOrThrow(live[at]!.advanceTo(startAt()))
        live[at] = run
        const rising = Option.getOrUndefined(run.snapshot.at(Rising))
        if (rising?.refused && rising.refused !== refusal) {
          refusals++
          refusal = Schema.decodeUnknownSync(Refusal)(rising.refused)
        }
        settle()
      }
      now = to
    },
  }
}
