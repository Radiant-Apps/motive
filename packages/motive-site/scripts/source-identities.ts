import ts from "typescript-ts6"
import {
  roles,
  type SourceRole,
  type SourceTokenIdentity,
  type SourceFoldIdentity,
} from "../src/lessons/sourceTokens.ts"
import type { SiteCatalog } from "../src/contracts.js"

function descriptor(node: ts.Node) {
  if (ts.isVariableStatement(node) || ts.isVariableDeclarationList(node)) {
    const list = ts.isVariableStatement(node) ? node.declarationList : node
    return list.declarations[0]?.name.getText()
  }
  if (ts.isImportDeclaration(node)) return node.moduleSpecifier.getText()
  if (ts.isCallExpression(node)) {
    const first = node.arguments[0]
    if (
      first &&
      (ts.isIdentifier(first) ||
        ts.isPrivateIdentifier(first) ||
        ts.isStringLiteralLike(first) ||
        ts.isNumericLiteral(first) ||
        ts.isBigIntLiteral(first) ||
        ts.isPropertyAccessExpression(first) ||
        first.kind === ts.SyntaxKind.ThisKeyword)
    )
      return "call:" + first.getText()
  }
  if (
    ts.isDeclarationStatement(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isEnumMember(node) ||
    ts.isImportSpecifier(node) ||
    ts.isParameter(node) ||
    ts.isClassExpression(node) ||
    ts.isFunctionExpression(node)
  )
    return node.name?.getText()
  if (ts.isIdentifier(node) || ts.isLiteralExpression(node)) return node.getText()
  // Modifiers, heritage, generics and members can all be sibling syntax
  // lists. Inserting the first modifier must not renumber the member list.
  if (node.kind === ts.SyntaxKind.SyntaxList) {
    const first = node.getChildren()[0]
    if (first && ts.isModifier(first)) return "modifiers"
    if (first && ts.isHeritageClause(first)) return "heritage"
    if (first && ts.isTypeParameterDeclaration(first)) return "parameters"
  }
  return ""
}

function role(node: ts.Node): SourceRole {
  const { kind, parent } = node
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
    if (
      (ts.isCallExpression(parent) && parent.expression === node) ||
      (ts.isPropertyAccessExpression(parent) &&
        node === parent.name &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression === parent) ||
      ((ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name === node)
    )
      return "fn"
    return ts.isTypeNode(parent) || /^\p{Lu}/u.test(node.text) ? "type" : "plain"
  }
  if (
    ts.isStringLiteralLike(node) ||
    ts.isTemplateLiteralToken(node) ||
    ts.isRegularExpressionLiteral(node)
  )
    return "string"
  if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) return "number"
  if (kind >= ts.SyntaxKind.FirstKeyword && kind <= ts.SyntaxKind.LastKeyword) return "keyword"
  if (
    (kind === ts.SyntaxKind.LessThanToken || kind === ts.SyntaxKind.GreaterThanToken) &&
    !ts.isBinaryExpression(parent)
  )
    return "punct"
  return /^[=+*/%<>!&|?:^~-]/u.test(node.getText()) ? "operator" : "punct"
}

const pairs = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["<", ">"],
])
function unique(counts: Map<string, number>, name: string) {
  const index = counts.get(name) ?? 0
  counts.set(name, index + 1)
  return name + ":" + index
}

export function sourceIdentities(source: string) {
  const file = ts.createSourceFile("lesson.ts", source, ts.ScriptTarget.Latest, true)
  const tokens: SourceTokenIdentity[] = []
  const folds: SourceFoldIdentity[] = []
  const brackets: string[] = []
  const comments = new Map<string, number>()
  const declarations = new Map<string, number>()
  const rules = new Map<string, number>()
  let cursor = 0
  // Scan trivia in the gaps between actual parser tokens. A scanner over
  // the entire file would need to re-parse regexes and template literals.
  function trivia(until: number) {
    if (until <= cursor) return
    const scanner = ts.createScanner(
      ts.ScriptTarget.Latest,
      false,
      ts.LanguageVariant.Standard,
      source,
      undefined,
      cursor,
      until - cursor,
    )
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      if (kind === ts.SyntaxKind.WhitespaceTrivia || kind === ts.SyntaxKind.NewLineTrivia) continue
      const text = scanner.getTokenText()
      tokens.push({
        start: scanner.getTokenStart(),
        end: scanner.getTextPos(),
        kind: "comment",
        key: unique(comments, "comment:" + text),
      })
    }
    cursor = until
  }
  function walk(node: ts.Node, path: string) {
    if (ts.isJSDoc(node)) return
    if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings) && bindings.getText().includes("\n"))
        folds.push({ key: path, start: bindings.getStart() + 1, end: bindings.end - 1 })
    }
    if (ts.isToken(node)) {
      const start = node.getStart(file)
      trivia(start)
      if (node.end <= start) return
      const text = source.slice(start, node.end)
      let kind = role(node)
      if (kind === "punct") {
        const close = pairs.get(text)
        if (close) brackets.push(close)
        if (close || text === brackets.at(-1)) {
          kind = roles[roles.indexOf("bracket-1") + ((brackets.length - 1) % 6)]!
          if (!close) brackets.pop()
        }
      }
      tokens.push({ start, end: node.end, kind, key: path + "=" + text })
      cursor = node.end
      return
    }
    const counts = new Map<string, number>()
    for (const child of node.getChildren(file)) {
      const name = child.kind + JSON.stringify(descriptor(child))
      let key = path + "/" + unique(counts, name)
      if (
        ts.isClassDeclaration(child) ||
        ts.isInterfaceDeclaration(child) ||
        ts.isEnumDeclaration(child) ||
        ts.isTypeAliasDeclaration(child) ||
        ts.isFunctionDeclaration(child)
      )
        key = unique(declarations, name)
      // A rule may move to a shared parent. Keep copies in document
      // order so the first survives a many-to-one consolidation.
      if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === "on")
        key = unique(rules, "on/" + name)
      walk(child, key)
    }
  }
  walk(file, "")
  trivia(source.length)
  return { tokens, folds }
}

export function encodeSource(source: string, keys: Map<string, number>) {
  const { tokens, folds } = sourceIdentities(source)
  function intern(key: string) {
    if (!keys.has(key)) keys.set(key, keys.size)
    return keys.get(key)!
  }
  let next = 0
  const body = tokens
    .map(({ start, end, kind, key }) => {
      const id = intern(key)
      const suffix = id === next ? "" : ":" + id.toString(36)
      next = id + 1
      return ((end - start) * roles.length + roles.indexOf(kind)).toString(36) + suffix
    })
    .join(".")
  return (
    body +
    folds.map(({ key, start, end }) => "/" + intern(key).toString(36) + ":" + start + ":" + end).join("")
  )
}

export function sourceFiles(catalog: SiteCatalog) {
  const files = new Map<string, string>()
  const header = "// Generated by source-identities.ts. Refresh with lesson-motion.test.ts --update.\n"
  const all: string[] = []
  const loads: string[] = []
  for (const { id } of catalog.curriculum) {
    const rows: string[] = []
    for (const lesson of catalog.lessons.filter((item) => item.sectionId === id)) {
      const keys = new Map<string, number>()
      for (const beat of lesson.beats) {
        const name = beat.playgroundExampleId
        const source = catalog.getPlaygroundExample(name)!.sourceCode
        if (!source.includes(beat.sourceCode)) throw new Error("Missing source excerpt in " + name)
        rows.push('  "' + name + '": "' + encodeSource(source, keys) + '",')
      }
      for (const example of catalog.playgroundExamples) {
        if (example.lessonId !== lesson.id || !example.lessonAnchor) continue
        const anchor = example.lessonAnchor
        if (
          !lesson.proseSections.some(
            ({ id, headingAlias, blocks }) =>
              id === anchor ||
              headingAlias === anchor ||
              blocks.some(
                (block) =>
                  block._tag === "Subheading" && (block.id === anchor || block.headingAlias === anchor),
              ),
          )
        )
          throw new Error("Missing lesson anchor for " + example.id)
        rows.push('  "' + example.id + '": "' + encodeSource(example.sourceCode, keys) + '",')
      }
    }
    if (!rows.length) continue
    files.set(id, header + "export default {\n" + rows.join("\n") + "\n}\n")
    all.push("import section" + all.length + ' from "./' + id + '.js"')
    loads.push('  "' + id + '": () => import("./' + id + '.js"),')
  }
  files.set(
    "all",
    header +
      all.join("\n") +
      "\n\nexport const identities: Record<string, string> = {\n" +
      all.map((_, i) => "  ...section" + i + ",").join("\n") +
      "\n}\n",
  )
  files.set("load", header + "export const load = {\n" + loads.join("\n") + "\n}\n")
  return files
}
