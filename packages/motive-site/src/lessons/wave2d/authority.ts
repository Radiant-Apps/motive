import { Exit, Option, Schema } from "effect"
import { compile, Delivery, Identity, Kernel, type Decision } from "@radiantops/motive/driver"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import * as scope from "./charts/scope01.js"
import * as relay from "./charts/scope02.js"
import * as use from "./charts/scope03.js"

function child(parent: Decision, chart: Chart) {
  const m = parent.snapshot.children[0]!
  return Kernel.boot(compile(chart), m.input, {
    book: parent.book,
    delegations: m.bindings!,
    instanceId: Identity.child(m),
    ancestors: parent.snapshot.ancestry,
    beginOnArm: true,
  })
}
const scope01 = lab(
  scope.chart,
  () => {
    const run = new Run(scope.chart)
    const binding = Object.values(run.snapshot.children[0]!.bindings!)[0]!
    let active = false
    return () => ({
      run,
      controls: [
        control("inspect", "Inspect delegation", !active, () => {
          active = true
        }),
      ],
      rows: [
        readout("Provider", binding.provider),
        readout("Root scope", active ? JSON.stringify(binding.scope) : "Hidden"),
        readout(
          "Reader",
          active ? child(run.trace[0]!.step!, scope.reader).snapshot.activities[0]!.status : "Pending",
        ),
      ],
    })
  },
  [scope.reader],
)
const scope02 = lab(
  relay.chart,
  () => {
    const run = new Run(relay.chart)
    const parent = run.trace[0]!.step!
    const [key, binding] = Object.entries(parent.snapshot.children[0]!.bindings!)[0]!
    const base = relay.narrower
    let attempt = "None",
      result = "Pending"
    const choices = {
      narrow: base,
      prefix: { ...base, prefix: "other/" },
      permits: { ...base, max: 3 },
      tier: { ...base, tier: "urgent" },
      missing: base,
      damaged: base,
    }
    return () => ({
      run,
      controls: Object.entries(choices).map(([id, value], i) =>
        control(
          id,
          ["Delegate public", "Try other/", "Try 3 permits", "Try urgent", "Drop scope", "Damage scope"][
            i
          ]!,
          true,
          () => {
            const grant =
              id === "missing"
                ? { provider: binding.provider }
                : id === "damaged"
                  ? { ...binding, scope: {} }
                  : binding
            attempt = JSON.stringify({ scope: grant.scope, child: value })
            result = law(() =>
              Kernel.boot(compile(relay.middle), value, {
                book: parent.book,
                delegations: { [key]: grant },
              }),
            )
          },
        ),
      ),
      rows: [readout("Delegation", attempt), readout("Middle boot", result)],
    })
  },
  [relay.middle, relay.reader],
)
const scope03 = lab(
  use.chart,
  () => {
    const base = use.handbook
    const choices = {
      read: base,
      path: { ...base, path: "acme/payroll.md" },
      permits: { ...base, permits: 2 },
      tier: { ...base, serviceClass: "urgent" },
    }
    let run = new Run(use.chart, base)
    let result = "Pending",
      failure = "None",
      claim = "None"
    return () => ({
      run,
      controls: Object.entries(choices).map(([id, input], i) =>
        control(id, ["Read handbook", "Read payroll", "Ask for 2", "Ask for urgent"][i]!, true, () => {
          run = new Run(use.chart, input)
          const middle = child(run.trace[0]!.step!, use.middle)
          const reader = child(middle, use.reader)
          const activity = reader.snapshot.activities[0]!
          claim = JSON.stringify(input)
          const refusal = activity.refusal
          failure = refusal
            ? Schema.decodeUnknownSync(Schema.Struct({ _tag: Schema.String }))(refusal)._tag
            : "None"
          const next = Kernel.step(
            reader.snapshot.program,
            reader.snapshot,
            {
              ...activity,
              _tag: "Outcome",
              exit: refusal ? Exit.fail(refusal) : Exit.succeed("Handbook"),
              finish: Delivery.finish(activity.delivery!),
            },
            { book: reader.book },
          )
          result = Option.getOrThrow(next.snapshot.at(use.Reader)).result!
        }),
      ),
      rows: [
        readout("Reader scope", JSON.stringify(use.narrower)),
        readout("Claim", claim),
        readout("Failure", failure),
        readout("Reader result", result),
      ],
    })
  },
  [use.middle, use.reader],
)
export const authority = { scope01, scope02, scope03 }
