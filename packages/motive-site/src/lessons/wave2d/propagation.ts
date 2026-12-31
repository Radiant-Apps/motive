import { Statechart } from "@radiantops/motive"
import { Delivery, Publication, ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { Effect, Exit, Schema } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, operation, Run, type Chart } from "./lab.js"
import { enact, probeClosure } from "./recursion.js"
import * as tree from "./charts/tree01.js"
import * as free from "./charts/propagate01.js"
import * as slot from "./charts/propagate02.js"
import * as output from "./charts/propagate03.js"

// Every birth sees the ledger committed by the previous sibling.
function grow(example: { chart: Chart; worker: Chart }) {
  const run = new Run(example.chart)
  let book = run.trace[0]!.step!.book
  const nodes: Run[] = []
  const paths: string[] = []
  function visit(parent: Run, path: string) {
    parent.snapshot.children.forEach((member, i) => {
      const child = enact(parent.snapshot, example.worker, i, book)
      book = child.trace[0]!.step!.book
      const label = path + "/" + (member.key ?? "root")
      paths.push(label)
      nodes.push(child)
      visit(child, label)
    })
  }
  visit(run, "")
  return { run, nodes, paths, book, leaves: nodes.filter((r) => r.member) }
}
const tree01 = lab(
  tree.chart,
  () => {
    const budgets = { depth: 1, width: 1, capacity: 1, scope: 1 }
    return () => {
      const { depth, width, capacity, scope } = budgets
      const { run, nodes, paths, leaves } = grow(
        tree.build(depth, width, capacity, scope === 1 ? "public/" : ""),
      )
      const states = leaves.map((l) => (l.member.refusal ? "Denied" : l.member.status))
      return {
        run,
        controls: (["depth", "width", "capacity", "scope"] as const).map((id, i) =>
          control(
            id,
            [
              "Depth " + (3 - depth),
              "Breadth " + (3 - width),
              "Capacity " + (3 - capacity),
              scope === 1 ? "Allow both keys" : "Public only",
            ][i]!,
            true,
            () => {
              budgets[id] = 3 - budgets[id]
            },
          ),
        ),
        rows: [
          readout("Definition", "Owner → WorkNode ↻"),
          readout(
            "Ownership",
            paths
              .map((p, i) => p + (nodes[i]!.member ? " · " + states[leaves.indexOf(nodes[i]!)] : ""))
              .join("  "),
          ),
          readout("Workers", nodes.length),
          readout("Waiting", states.filter((s) => s === "Waiting").length),
          readout("Denied", states.filter((s) => s === "Denied").length),
          readout("Depth / breadth / permits", [depth, width, capacity].join(" / ")),
          readout("Scope", scope === 1 ? "public/" : "Both keys"),
        ],
      }
    }
  },
  [tree.worker],
)
const propagate01 = lab(
  free.chart,
  () => {
    const run = new Run(free.chart)
    let kind = "Free",
      result = "Unchecked"
    function omit(worker: typeof free.worker | typeof slot.worker) {
      const underspecified = Statechart.contract({
        name: "WorkNode",
        input: Schema.String,
        output: Schema.Never,
        error: Schema.Never,
        recursive: { maximumDepth: 2 },
      })
      result = probeClosure(underspecified, worker.root, {
        init: ({ input }: { input: string }) => worker.initialize(input),
      })
    }
    return () => ({
      run,
      controls: [
        control("free", "Omit free Input", true, () => {
          kind = "Free"
          omit(free.worker)
        }),
        control("slot", "Omit PoolSlot", true, () => {
          kind = "Named"
          omit(slot.worker)
        }),
      ],
      rows: [
        readout("Requirement", kind),
        readout("Closure", result),
        readout(
          "Compiled uses",
          (kind === "Free" ? free.worker.resourceRequirements : slot.worker.resourceRequirements)
            .map((r) => r.path + " · " + (r.slot ?? r.source.tag) + "." + r.direction)
            .join(" / "),
        ),
        readout("Open at Owner", free.chart.resourceRequirements.length),
      ],
    })
  },
  [free.worker],
)
const propagate02 = lab(
  slot.chart,
  () => {
    const { run, nodes } = grow(slot)
    const relay = nodes[1]!.snapshot
    const [key, binding] = Object.entries(relay.children[0]!.bindings!)[0]!
    let route = "Intact",
      result = "Pending"
    function boot(drop: boolean) {
      route = drop ? "Missing" : "Restored"
      result = law(
        () =>
          new Run(slot.worker, relay.children[0]!.input, {
            book: nodes[1]!.trace[0]!.step!.book,
            delegations: drop ? {} : { [key]: binding },
            depth: 2,
            ancestors: relay.ancestry,
            instanceId: nodes[2]!.snapshot.instanceId,
          }),
      )
    }
    return () => ({
      run,
      controls: [
        control("drop", "Drop the leaf binding", route !== "Missing", () => boot(true)),
        control("bind", "Restore PoolSlot", route === "Missing", () => boot(false)),
      ],
      rows: [
        readout("Route", route),
        readout("Leaf boot", result),
        readout(
          "Scope",
          nodes
            .slice(0, 3)
            .map((n) => JSON.stringify(Object.values(n.snapshot.facets.delegations)[0]!.scope))
            .join(" → "),
        ),
        readout("Destination", binding.provider),
        readout("Forwarded requirement", key),
      ],
    })
  },
  [slot.worker],
)

const propagate03 = lab(
  output.chart,
  () => {
    const tree = grow(output)
    const calls: string[] = []
    const store = output.store(calls)
    const published: string[] = []
    let book = tree.book
    let prepared: string | undefined
    const active = () => tree.leaves[published.length]!
    function scope() {
      const m = active().member
      const provider = Object.values(book).find((p) => p.resource === output.Report.source)!
      return {
        ...ResourceProtocol.operation(provider, m, ["report"]),
        provenance: { _tag: "ExternalAdmission" as const, admissionId: m.ref },
        profile: undefined,
      }
    }
    function apply(step: Decision) {
      book = step.book
      for (const duty of step.plan)
        if (duty._tag === "Wake") {
          const leaf = tree.leaves.find((l) => l.snapshot.instanceId === duty.target.instanceId)!
          book = leaf.step({ ...duty.target, _tag: "Ready" }, "Wake", { book }).book
        }
    }
    function publish() {
      const leaf = active()
      const m = leaf.member
      const exit = Exit.succeed({ report: prepared })
      const outputs = Publication.manifest(leaf.snapshot.program.mounts[m.mount]!, m, exit, {})
      const step = leaf.step(
        { ...m, _tag: "Publish", exit, outputs, finish: Delivery.finish(m.delivery!) },
        "Publish",
        { book },
      )
      apply(step)
      const op = operation(
        step,
        step.plan.findIndex((p) => p._tag === "Settle"),
      )
      Effect.runSync(store.settle({ ...op }))
      const row = leaf.member.publications![0]!
      apply(
        leaf.step(
          {
            ...m,
            _tag: "Published",
            confirmation: { provider: row.provider, keyId: row.keyId!, path: row.path },
          },
          "Published",
          { book },
        ),
      )
      published.push(op.key)
      prepared = undefined
    }
    return () => ({
      run: tree.run,
      controls: [
        control("prepare", "Prepare next report", !!active() && !prepared, () => {
          const claim = active().member.claims![0]!
          prepared = Effect.runSync(
            store.prepare({
              ...scope(),
              material: Effect.runSync(
                output.leases.acquire({
                  ...ResourceProtocol.acquisition(book[claim.provider]!, claim),
                  provenance: { _tag: "ExternalAdmission", admissionId: claim.owner },
                  key: Schema.decodeUnknownSync(Schema.String)(claim.key),
                  profile: undefined,
                }),
              ),
            }),
          )
        }),
        control("abandon", "Abandon stage", !!prepared, () => {
          Effect.runSync(store.abandon(scope()))
          prepared = undefined
        }),
        control("publish", "Commit and settle", !!prepared, publish),
      ],
      rows: [
        readout("Leaves", tree.leaves.map((l) => l.member?.status ?? "Published").join(" · ")),
        readout("Prepared", prepared ?? "None"),
        readout("Published", published.join(", ") || "None"),
        readout("Provider calls", calls.join(" → ") || "None"),
        readout(
          "Shared pool",
          tree.leaves[0]!.trace[0]!.step!.snapshot.activities[0]!.claims![0]!.provider,
        ),
      ],
    })
  },
  [output.worker],
)
export const propagation = { tree01, propagate01, propagate02, propagate03 }
