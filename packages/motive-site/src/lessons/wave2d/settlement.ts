import { Effect, Exit, Option } from "effect"
import { ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { readout } from "../runtime.js"
import { control, lab, operation, request, Run } from "./lab.js"
import * as retain from "./charts/voucher01.js"
import * as spend from "./charts/voucher02.js"
import * as fail from "./charts/voucher03.js"

function redemption(example: typeof retain | typeof spend | typeof fail) {
  return lab(example.chart, () => {
    const run = new Run(example.chart)
    const grant = request(run.snapshot)
    const { hooks, calls, credits } = example.wallet()
    let decision: Decision | undefined
    let consume: ReturnType<typeof operation> | undefined
    let replays = 0
    function settle() {
      Effect.runSync(hooks.settle({ ...consume! }))
    }
    function redeem(mode: "redeem" | "fail" | "cancel") {
      const value = Effect.runSync(hooks.acquire({ ...grant }))
      const exit =
        mode === "cancel"
          ? Exit.interrupt()
          : mode === "fail"
            ? Exit.fail(fail.RedemptionFailed.make({}))
            : Exit.succeed({ ...value, ...(example === spend ? { receipt: "receipt-1" } : {}) })
      Effect.runSync(hooks.release({ ...grant, value, exit }))
      const step =
        mode === "cancel"
          ? run.step({ _tag: "Event", event: fail.Cancel.make({}) }, "Cancel")
          : run.finish(exit)
      decision = step
      for (const [index, item] of step.plan.entries()) {
        if (item._tag === "Release") {
          Effect.runSync(
            hooks.releaseGrant({
              ...grant,
              disposition: item.disposition,
              commit: ResourceProtocol.commit(step.snapshot, step.snapshot.seq, index),
            }),
          )
        }
        if (item._tag === "Settle" && item.operation._tag === "Consume") {
          consume = operation(step, index)
          settle()
        }
      }
    }
    return () => {
      const state = Option.getOrUndefined(run.snapshot.at(example.Redeeming))
      const publish = run.member?.publications?.[0]
      return {
        run,
        controls:
          example === fail
            ? [
                control("fail", "Reject redemption", !decision, () => redeem("fail"), "reject"),
                control("cancel", "Cancel attempt", !decision, () => redeem("cancel")),
              ]
            : [
                control("redeem", "Redeem voucher", !decision, () => redeem("redeem")),
                ...(example === spend
                  ? [
                      control("replay", "Replay Consume", !!consume, () => {
                        settle()
                        replays++
                      }),
                      control(
                        "publish",
                        "Confirm receipt",
                        !!publish,
                        () => run.confirm(publish!),
                        "resolve",
                      ),
                    ]
                  : []),
              ],
        rows: [
          readout("Credit", state?.credit ?? "Pending"),
          readout("Voucher", credits.has("voucher-1") ? "Intact" : "Consumed"),
          readout("Local releases", calls.filter((c) => c === "release").length),
          readout("releaseGrant", calls[1] ?? "Pending"),
          readout("Consume commits", new Set(calls.slice(2)).size),
          readout("Consume", consume ? JSON.stringify(consume) : "None"),
          readout("Replays", replays),
          readout("Receipt", publish ? String(publish.key) : "None"),
          readout("Activity", run.member?.status ?? (state ? "Delivered" : "Cancelled")),
          readout("Failure", state && "failure" in state ? String(state.failure) : "None"),
        ],
      }
    }
  })
}
export const settlement = {
  voucher01: redemption(retain),
  voucher02: redemption(spend),
  voucher03: redemption(fail),
}
