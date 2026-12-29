import type { Argument, CallExpression, Expression, Node, Statement } from "oxc-parser"

export const unwrap = (input: Expression): Expression => {
  let node = input
  while (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSTypeAssertion" ||
    node.type === "TSInstantiationExpression"
  )
    node = node.expression
  return node
}

export const argument = (arg: Argument | null | undefined): Expression | undefined =>
  arg && arg.type !== "SpreadElement" ? unwrap(arg) : undefined

export const identifier = (arg: Argument | null | undefined): string | undefined => {
  const node = argument(arg)
  return node?.type === "Identifier" ? node.name : undefined
}

export const literal = (node: Node | undefined): string | undefined =>
  node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined

/** Resolve only a syntactically known member chain. Dynamic keys are opaque. */
export const qualifiedName = (expression: Expression): string | undefined => {
  const node = unwrap(expression)
  if (node.type === "Identifier") return node.name
  if (node.type !== "MemberExpression" || node.computed || node.property.type !== "Identifier")
    return undefined
  const owner = qualifiedName(node.object)
  return owner === undefined ? undefined : `${owner}.${node.property.name}`
}

export const callName = (call: CallExpression): string => qualifiedName(call.callee) ?? ""

export const declarationOf = (statement: Statement): Node => {
  if (statement.type === "ExportNamedDeclaration") return statement.declaration ?? statement
  if (statement.type === "ExportDefaultDeclaration") return statement.declaration
  return statement
}
