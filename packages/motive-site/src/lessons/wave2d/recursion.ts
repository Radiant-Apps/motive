import { Query, Statechart, type Frame } from "@radiantops/motive"
import { Identity, type ResourceProtocol } from "@radiantops/motive/driver"
import { Exit, Option } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import * as handle from "./charts/contract01.js"
import * as closure from "./charts/contract02.js"
import * as base from "./charts/contract03.js"
import * as returned from "./charts/contract04.js"
import * as wrapped from "./charts/depth01.js"
import * as bounded from "./charts/depth02.js"
import * as fence from "./charts/depth03.js"
import * as pair from "./charts/mutual01.js"
import * as detour from "./charts/mutual02.js"
import * as loop from "./charts/mutual03.js"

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
function names(frame: Frame) {
  return frame.ancestry.map((a) => a.chartName).join(" → ")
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

function lineage(example: typeof base | typeof returned | typeof bounded) {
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
const depth01 = lab(
  wrapped.chart,
  () => {
    const run = new Run(wrapped.chart)
    let focus = run.snapshot
    return () => {
      const read = Query.snapshotArgs(focus.program.chart, focus)
      const optional = Query.evaluateSnapshot(wrapped.optional, read)
      return {
        run,
        controls: [
          control("enter", "Enter WorkNode", focus === run.snapshot, () => {
            focus = enact(run.snapshot, wrapped.worker).snapshot
          }),
          control("out", "Read on Wrapper", focus !== run.snapshot, () => {
            focus = run.snapshot
          }),
        ],
        rows: [
          readout("Lineage", names(focus)),
          readout("Ancestry depth", Query.evaluateSnapshot(wrapped.total, read)),
          readout("Optional depth", Option.isSome(optional) ? "Some(" + optional.value + ")" : "None"),
          readout(
            "Strict depth",
            Option.isSome(optional)
              ? Query.evaluateSnapshot(wrapped.Self.depth, read)
              : law(() => Query.evaluateSnapshot(wrapped.Self.depth, read)),
          ),
        ],
      }
    }
  },
  [wrapped.worker],
)

const depth03 = lab(fence.chart, () => {
  const run = new Run(fence.chart)
  let parent = run
  return () => {
    const f = parent.snapshot
    const member = f.children[0]!
    const state = Option.getOrThrow(f.at(fence.WorkNode))
    const birth = parent.trace[0]!.step!.plan.some((p) => p._tag === "Start" && p.member.ref === member.ref)
    return {
      run,
      controls: [
        control("next", "Enact child", birth, () => {
          parent = enact(f, fence.chart)
        }),
      ],
      rows: [
        readout("Parent depth", f.facets.depth),
        readout("Member", member.status),
        readout("Outcome", state.fault ? "MemberDefect" : "Pending"),
        readout("Child birth", birth ? "Scheduled" : "None"),
        readout(
          "Aggregate Done",
          state.aggregate ? "Delivered" : member.refusal ? "Suppressed" : "Pending",
        ),
        readout("Generation", generation(member)),
        readout("Reference", member.ref),
        readout("Defect", JSON.stringify(state.fault ?? null)),
        readout("Exit", member.exit ? JSON.stringify(member.exit) : "Open"),
      ],
    }
  }
})
const mutual01 = lab(
  pair.chart,
  () => {
    const run = new Run(pair.chart)
    let result = "Unchecked"
    const cases: Record<string, unknown[]> = {
      empty: [{ recursive: pair.recursive, members: {} }, () => ({})],
      omit: [{ recursive: pair.recursive, members: pair.members }, () => ({})],
      swap: [
        { recursive: pair.recursive, members: pair.members },
        () => ({ Planner: pair.group.Executor, Executor: pair.group.Planner }),
      ],
      negative: [{ recursive: { maximumDepth: -1 }, members: pair.members }, () => ({})],
    }
    return () => ({
      run,
      controls: Object.entries(cases).map(([id, args], i) =>
        control(id, ["Empty group", "Omit closures", "Swap charts", "Set depth to −1"][i]!, true, () => {
          result = law(() => Reflect.apply(Statechart.contract, Statechart, args))
        }),
      ),
      rows: [
        readout("Members", Object.keys(pair.members).join(" ↔ ")),
        readout("Shared limit", pair.recursive.maximumDepth),
        readout("Group check", result),
      ],
    })
  },
  [pair.group.Executor],
)
const mutual02 = lab(
  detour.chart,
  () => {
    const run = new Run(detour.chart)
    let child: Frame | undefined
    return () => ({
      run,
      controls: [
        control("direct", "Direct edge", true, () => {
          child = enact(run.snapshot, detour.group.Executor, 1).snapshot
        }),
        control("wrap", "Via Wrapper", true, () => {
          child = enact(enact(run.snapshot, detour.wrapper).snapshot, detour.group.Executor).snapshot
        }),
      ],
      rows: [
        readout("Route", names(child ?? run.snapshot)),
        readout("Group depth", child?.facets.depth ?? 0),
        readout("Ancestry depth", child?.facets.ancestors.length ?? 0),
      ],
    })
  },
  [detour.group.Executor, detour.wrapper],
)

const mutual03 = lab(
  loop.chart,
  () => {
    const run = new Run(loop.group.Planner)
    const chain = [run.snapshot]
    return () => {
      const last = chain.at(-1)!
      return {
        run,
        controls: [
          control(
            "next",
            "Enact " + (chain.length === 1 ? "Executor" : "Planner"),
            !!last.children.length,
            () => {
              chain.push(
                enact(last, chain.length === 1 ? loop.group.Executor : loop.group.Planner).snapshot,
              )
            },
          ),
        ],
        rows: [
          readout("Lineage", names(last)),
          readout("Group depth", chain.map((f) => f.facets.depth).join(" → ")),
          readout("Instances", new Set(chain.map((f) => f.instanceId)).size),
        ],
      }
    }
  },
  [loop.group.Executor],
)
export const recursion = {
  contract01,
  contract02,
  contract03: lineage(base),
  contract04: lineage(returned),
  depth01,
  depth02: lineage(bounded),
  depth03,
  mutual01,
  mutual02,
  mutual03,
}
