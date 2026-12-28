import type { SchemaAST } from "effect"
import type { Mount, Node } from "./Compile.js"
import { definition } from "./State.js"

// Only required decoded tags establish exhaustion. Do not infer facts about a
// transformed value from its wire representation, or run a user refinement.
function collect(
  ast: SchemaAST.AST,
  tags: Set<string>,
  field = false,
  seen = new Set<SchemaAST.AST>(),
): boolean {
  if (seen.has(ast) || ast.context?.isOptional) return false
  switch (ast._tag) {
    case "Never":
      return true
    case "Union":
      return ast.types.every((child) => collect(child, tags, field, seen))
    case "Suspend": {
      seen.add(ast)
      const known = collect(ast.thunk(), tags, field, seen)
      seen.delete(ast)
      return known
    }
    case "Declaration":
      return (
        typeof ast.annotations?.["~constructor"] === "function" &&
        ast.typeParameters.length === 1 &&
        collect(ast.typeParameters[0]!, tags, field, seen)
      )
    case "Objects": {
      const tag = ast.propertySignatures.find((p) => p.name === "_tag")
      return !field && !!tag && collect(tag.type, tags, true, seen)
    }
    case "Literal":
      if (!field || typeof ast.literal !== "string") return false
      tags.add(ast.literal)
      return true
    default:
      return false
  }
}

export function domain(nodes: readonly Node[], mounts: readonly Mount[], keys: readonly string[]) {
  const tags = new Set<string>()
  for (const key of keys) {
    if (key.startsWith("e:")) {
      tags.add(key.slice(2).split("/").at(-1)!)
      continue
    }
    const [kind, index, channel] = key.split(":")
    if (kind === "s") {
      const source = nodes[Number(index)]!
      if (source.kind !== "Compound") return
      for (const i of source.children) {
        const n = nodes[i]!
        if (n.kind !== channel) continue
        const schema = definition(n.ref).result
        if (!schema || !collect(schema.ast, tags)) return
      }
    } else if (kind === "w") {
      const m = mounts[Number(index)]!
      if (m.mode === "batch" && channel === "Done") return
      const error = channel === "Error" || channel === "MemberError"
      if (!error && channel !== "Done" && channel !== "MemberDone") return
      const schema =
        m.site.kind === "Activity"
          ? error
            ? m.failure
            : m.successPlan?.durable
          : m.site.kind === "Child"
            ? error
              ? m.site.spec.error
              : m.site.spec.output
            : undefined
      if (!schema || !collect(schema.ast, tags)) return
    } else return
  }
  return tags
}
