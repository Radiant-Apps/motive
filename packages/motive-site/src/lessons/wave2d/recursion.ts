import { Query, type Frame } from "@radiantops/motive"
import { Identity, type ResourceProtocol } from "@radiantops/motive/driver"
import { Exit } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import * as handle from "./charts/contract01.js"
import * as closure from "./charts/contract02.js"
import * as base from "./charts/contract03.js"
import * as returned from "./charts/contract04.js"

export function enact(
  parent: Frame,
  chart: Chart,
  index = 0,
  book: ResourceProtocol.LedgerTable = parent.facets.providers,
) {
  const member = parent.children[index]!
  if (member.refusal || member.status !== "Running") throw new Error("No child to enact")
  return new Run(chart, member.input, {
    book,
    instanceId: Identity.child(member),
    depth: member.depth!,
    ancestors: parent.ancestry,
    delegations: member.bindings!,
  })
}
export function generation(m: Frame["children"][number]) {
  return [m.revision, m.microstep, m.ordinal].join(" · ")
}
const contract01 = lab(handle.chart, () => {
  const run = new Run(handle.chart)
  let closed = false
  return () => ({
    run,
    controls: [
      control("close", "Inspect the closed chart", !closed, () => {
        closed = true
      }),
      control("begin", "Begin", closed && run.snapshot._tag === "Running", () =>
        run.step({ _tag: "Event", event: handle.Begin.make({}) }, "Begin"),
      ),
    ],
    rows: [
      readout("Sites", handle.sites.map((s) => s.name + " · " + s.mode).join(" / ")),
      readout(
        "Before closure",
        ["as", "batch", "each", "events", "depth", "client"].filter((k) => k in handle.Self).join(", "),
      ),
      readout(
        "After closure",
        closed
          ? ["client", "register", "at", "paths"].filter((k) => k in handle.chart).join(", ")
          : "Hidden",
      ),
      readout("Accepted event", handle.Self.events.Begin.address !== undefined ? "Begin" : "None"),
    ],
  })
})
export function probeClosure(site: object, root: unknown, options?: object) {
  const make: unknown = Reflect.get(site, "make")
  if (typeof make !== "function") throw new Error("Expected a contract handle")
  return law(() => Reflect.apply(make, site, [root, options]))
}
const contract02 = lab(closure.chart, () => {
  const run = new Run(closure.chart)
  let result = "Unchecked"
  const attempts = { name: closure.wrongName, output: closure.wrongOutput, twice: closure.Self }
  return () => ({
    run,
    controls: Object.entries(attempts).map(([id, site], i) =>
      control(id, ["Change root name", "Promise a string", "Close again"][i]!, true, () => {
        // Model an untyped caller at the runtime boundary.
        result = probeClosure(site, closure.WorkNode)
      }),
    ),
    rows: [readout("Early family", closure.familyName), readout("Closure", result)],
  })
})

function lineage(example: typeof base | typeof returned) {
  return lab(example.chart, () => {
    const run = new Run(example.chart)
    const chain = [run]
    const pending: Run[] = []
    let done = 0
    function descend() {
      const parent = chain.at(-1)!
      if (!pending.length) parent.step({ _tag: "Event", event: example.Begin.make({}) }, "Begin")
      const child = enact(parent.snapshot, example.chart)
      pending.push(parent)
      chain.push(child)
      if (child.snapshot._tag === "Done") done++
    }
    function deliver() {
      const parent = pending.pop()!
      const child = chain[pending.length + 1]!
      parent.step(
        {
          ...parent.snapshot.children[0]!,
          _tag: "ChildOutcome",
          through: 0,
          exit: Exit.succeed(child.snapshot.value),
        },
        "MemberDone",
      )
      if (parent.snapshot._tag === "Done") done++
    }
    return () => {
      const leaf = chain.at(-1)!.snapshot
      const read = Query.snapshotArgs(example.chart, leaf)
      return {
        run,
        controls: [
          control("next", chain.length === 1 ? "Begin and spawn" : "Spawn next", !done, descend),
          control("return", "Deliver MemberDone", done > 0 && pending.length > 0, deliver),
        ],
        rows: [
          readout("Depth", chain.map((r) => r.snapshot.facets.depth).join(" → ")),
          readout("Next keys", JSON.stringify(Query.evaluateSnapshot(example.descendants, read))),
          readout("Completed", done),
          readout("Refusals", chain.flatMap((r) => r.snapshot.children).filter((m) => m.refusal).length),
          readout("Root", run.snapshot._tag),
          readout("Leaf ancestry", JSON.stringify(leaf.value ?? [])),
          readout("Returned to root", JSON.stringify(run.snapshot.value ?? [])),
        ],
      }
    }
  })
}
export const recursion = {
  contract01,
  contract02,
  contract03: lineage(base),
  contract04: lineage(returned),
}
