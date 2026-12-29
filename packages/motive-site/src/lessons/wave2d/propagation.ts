import { readout } from "../runtime.js"
import { control, lab, Run, type Chart } from "./lab.js"
import { enact } from "./recursion.js"
import * as tree from "./charts/tree01.js"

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

export const propagation = { tree01 }
