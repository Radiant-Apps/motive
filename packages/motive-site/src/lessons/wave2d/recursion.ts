import type { Frame } from "@radiantops/motive"
import { Identity, type ResourceProtocol } from "@radiantops/motive/driver"
import { law, Run, type Chart } from "./lab.js"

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
export function probeClosure(site: object, root: unknown, options?: object) {
  const make: unknown = Reflect.get(site, "make")
  if (typeof make !== "function") throw new Error("Expected a contract handle")
  return law(() => Reflect.apply(make, site, [root, options]))
}
