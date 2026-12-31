import { Exit, Option, Schema } from "effect"
import {
  compile,
  Delivery,
  Identity,
  Kernel,
  type Decision,
  type Requirement,
} from "@radiantops/motive/driver"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import * as leaf from "./charts/provider01.js"
import * as topology from "./charts/provider02.js"
import * as pool from "./charts/provider03.js"
import * as scope from "./charts/scope01.js"
import * as relay from "./charts/scope02.js"
import * as use from "./charts/scope03.js"

function requirement(r: Requirement) {
  const { source, direction, mount, path, reason, slot, candidatePaths } = r
  return JSON.stringify({ source: source.tag, direction, mount, path, reason, slot, candidatePaths })
}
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
const provider01 = lab(
  leaf.preview,
  () => {
    let status = "Not started"
    return () => ({
      controls: [
        control("start", "Start as root", true, () => {
          status = law(() => new Run(leaf.chart))
        }),
      ],
      rows: [
        readout("chart.resourceRequirements", requirement(leaf.chart.resourceRequirements[0]!)),
        readout("Start", status),
      ],
    })
  },
  [leaf.chart],
)
const provider02 = lab(
  topology.chart,
  () => {
    const run = new Run(topology.chart)
    const parent = run.trace[0]!.step!
    const worker = child(child(parent, topology.relay), topology.worker)
    let mode = "sibling"
    const choices: Record<string, { resourceRequirements: readonly Requirement[] } | string> = {
      sibling: topology.implicit(0),
      double: law(() => topology.implicit(2)),
      single: topology.implicit(1),
      bind: topology.chart,
    }
    return () => {
      const current = choices[mode]!
      const r = typeof current === "string" ? undefined : current.resourceRequirements[0]
      const grant = worker.snapshot.activities[0]!.claims![0]!
      return {
        run,
        controls: Object.keys(choices).map((id, i) =>
          control(
            id,
            ["Sibling only", "Two dominating providers", "One dominating provider", "Bind the slot"][i]!,
            mode !== id,
            () => {
              mode = id
            },
          ),
        ),
        rows: [
          readout("Implicit or named", mode),
          readout("Resolution", typeof current === "string" ? current : (r?.reason ?? "Closed")),
          readout(
            "Requirements",
            typeof current === "string" ? "Assembly failed" : r ? requirement(r) : "[]",
          ),
          readout(
            "Forwarding",
            topology.worker.resourceRequirements[0]!.slot +
              " → " +
              topology.relay.resourceRequirements[0]!.slot,
          ),
          readout("Pinned provider", mode === "bind" ? worker.book[grant.provider]!.id : "Select the slot"),
        ],
      }
    }
  },
  [topology.relay, topology.worker],
)
const provider03 = lab(
  pool.chart,
  () => {
    const run = new Run(pool.chart)
    const owner = Kernel.boot(compile(pool.PoolChart), undefined, { instanceId: "pool" })
    const p = Object.values(owner.book)[0]!
    let root = "None",
      claimant = "None",
      result = "None"
    function route(sandbox: boolean, foreignRoot = false) {
      const program = compile(pool.jobChart)
      const delegations = Object.fromEntries(
        program.requirements.map((r) => [
          JSON.stringify([r.source.tag, r.slot, r.direction]),
          { provider: p.id, foreign: { chartName: p.chartName, instanceId: p.instanceId, mount: p.mount } },
        ]),
      )
      const consumerRoot = { chartName: foreignRoot ? "Other" : pool.jobChart.name }
      const authorize: NonNullable<Kernel.Options["authorize"]> = (_, who) => {
        root = consumerRoot.chartName
        claimant = who.chartName
        return pool.permitted(consumerRoot, who)
      }
      const job = Kernel.boot(program, undefined, { delegations, book: owner.book, authorize })
      const m = job.snapshot.children[0]!
      const decision = sandbox
        ? Kernel.boot(compile(pool.sandboxChart), m.input, {
            book: job.book,
            delegations: m.bindings!,
            authorize,
            instanceId: Identity.child(m),
          })
        : job
      const activity = decision.snapshot.activities[0]!
      result = activity.refusal
        ? Schema.decodeUnknownSync(Schema.Struct({ reason: Schema.String }))(activity.refusal).reason
        : decision.book[p.id]!.ledger.entries.find((e) => e.id === activity.claims![0]!.id)!.status
    }
    return () => ({
      run,
      controls: [
        control("job", "Request as Job", true, () => route(false)),
        control("sandbox", "Request as Sandbox", true, () => route(true)),
        control("other", "Change consumer root", true, () => route(false, true)),
      ],
      rows: [
        readout("Local requirements", JSON.stringify(pool.chart.resourceRequirements)),
        readout("Pool", p.instanceId),
        readout("consumerRoot", root),
        readout("claimant", claimant),
        readout("Authorization", result),
      ],
    })
  },
  [pool.jobChart, pool.sandboxChart],
)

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
export const authority = { provider01, provider02, provider03, scope01, scope02, scope03 }
