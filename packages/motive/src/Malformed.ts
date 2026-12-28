import { Cause, PrimaryKey, Schema, SchemaAST, SchemaIssue } from "effect"
import { MalformedEvent, MalformedInput } from "./Errors.js"
import type { Identity } from "./Snapshot.js"

/** Where a value is not valid, in names that its schema declares and positions
 * in an array. A record's key, or one that the schema does not know, can be
 * private, so the path stops there. It also stops where a union has no single
 * failing member, and at an issue from another schema. A check, a transform or a
 * declared type can return one of those, from a schema built out of the input. */
function pathOf(issue: SchemaIssue.Issue, schema?: Schema.Constraint): string | undefined {
  const path: string[] = []
  let ast: SchemaAST.AST | undefined
  // The schemas that can make the next issue. The first one is always the
  // value's own for an event, because an event has to declare its fields. The
  // input of a chart can be a declared type that returns an issue of another
  // schema, so that one starts with what can parse, construct or encode it.
  let makers: readonly SchemaAST.AST[] | undefined =
    schema && [schema.ast, SchemaAST.toType(schema.ast), SchemaAST.flip(schema.ast)].flatMap(makersOf)
  for (;;) {
    if (makers && "ast" in issue && !makers.includes(issue.ast)) break
    if (issue._tag === "Pointer") {
      for (const key of issue.path) {
        ast = declared(ast, key)
        if (!ast) return path.join(".") || undefined
        path.push(String(key))
        makers = makersOf(ast)
      }
      issue = issue.issue
    } else if (issue._tag === "Filter") {
      // A check gives its own path, or several. A number in it can be a value
      // instead of a position, so follow only the names of a struct.
      const own = issue.issue._tag === "Composite" ? issue.issue.issues[0]! : issue.issue
      for (const key of own._tag === "Pointer" ? own.path : []) {
        ast = ast && SchemaAST.isObjects(ast) ? declared(ast, key) : undefined
        if (!ast) break
        path.push(String(key))
      }
      break
    } else if (issue._tag === "Encoding") {
      ast = undefined
      makers = (issue.ast.encoding ?? []).flatMap((link) => makersOf(link.to))
      issue = issue.issue
    } else if (issue._tag === "AnyOf" && issue.issues.length === 1) {
      ast = undefined
      makers = issue.ast.types.flatMap(makersOf)
      issue = issue.issues[0]!
    } else if (issue._tag === "Composite") {
      ast = issue.ast
      issue = issue.issues[0]!
    } else break
  }
  return path.join(".") || undefined
}
function declared(ast: SchemaAST.AST | undefined, key: PropertyKey) {
  if (!ast) return undefined
  if (SchemaAST.isObjects(ast)) return ast.propertySignatures.find((p) => p.name === key)?.type
  return SchemaAST.isArrays(ast) && typeof key === "number" ? (ast.elements[key] ?? ast.rest[0]) : undefined
}
/** A class is a declared type that parses its fields with its type parameter. */
function makersOf(type: SchemaAST.AST): readonly SchemaAST.AST[] {
  const ast = SchemaAST.isSuspend(type) ? type.thunk() : type
  return SchemaAST.isDeclaration(ast) ? [ast, ...ast.typeParameters] : [ast]
}

/** Keep the values and the schema's own message out of an error, because both
 * can be private. */
function fieldOf(error: unknown, schema?: Schema.Constraint) {
  const failure = Cause.isCause(error) ? error.reasons.find(Cause.isFailReason)?.error : error
  const issue = Schema.isSchemaError(failure) ? failure.issue : failure
  const field = SchemaIssue.isIssue(issue) ? pathOf(issue, schema) : undefined
  return field === undefined ? {} : { field }
}

/** @internal The one error for an event that its schema does not accept. */
export function malformedEvent({ chartName, instanceId }: Identity, address: string, error: unknown) {
  return new MalformedEvent({ chartName, instanceId, address, ...fieldOf(error) })
}

/** @internal The one error for an event whose key is not the one that its sender gives. One of
 * them can also have no key for it. */
export function keyMismatch({ chartName, instanceId }: Identity, address: string) {
  return new MalformedEvent({ chartName, instanceId, address, field: PrimaryKey.symbol })
}

/** @internal The one error for input that the chart's schema does not accept. */
export function malformedInput(
  { chartName, instanceId }: Identity,
  schema: Schema.Constraint,
  error: unknown,
) {
  return new MalformedInput({ chartName, instanceId, ...fieldOf(error, schema) })
}
