import { Schema, SchemaAST as AST } from "effect"
import type { Base, Direction, View } from "./Resource.js"
import { fail, isRecord } from "./Types.js"

export interface Marker {
  readonly resource: Base
  readonly direction: Direction
  readonly contention: "Wait" | "FailFast"
  readonly original: AST.AST
}
export type Path = readonly (string | number)[]
export interface Plan {
  readonly producer: Schema.Top
  readonly durable: Schema.Top
  readonly handler: Schema.Top
  readonly uses: readonly Marker[]
  /** Visit just the occupied paths, including class fields and the selected union member. */
  readonly map: (
    input: unknown,
    from: View,
    to: View,
    replace: (marker: Marker, path: Path, value: unknown) => unknown,
  ) => unknown
}
const annotation = "@radiantops/motive/ResourcePlacement"
const plans = new WeakMap<AST.AST, Plan>()

export function mark(
  original: AST.AST,
  resource: Base,
  direction: Direction,
  contention: Marker["contention"],
): AST.AST {
  const m: Marker = Object.freeze({ original, resource, direction, contention })
  return Schema.make<Schema.Top>(original).annotate({ [annotation]: m }).ast
}

function marker(ast: AST.AST): Marker | undefined {
  const found =
    ast.annotations?.[annotation] ??
    ast.checks?.find((c) => c.annotations?.[annotation])?.annotations?.[annotation]
  return found as Marker | undefined
}

function children(ast: AST.AST): readonly AST.AST[] {
  const links = ast.encoding?.map((l) => l.to) ?? []
  switch (ast._tag) {
    case "Objects":
      return [
        ...ast.propertySignatures.map((p) => p.type),
        ...ast.indexSignatures.flatMap((i) => [i.parameter, i.type]),
        ...links,
      ]
    case "Arrays":
      return [...ast.elements, ...ast.rest, ...links]
    case "Union":
      return [...ast.types, ...links]
    case "Declaration":
      return [...ast.typeParameters, ...links]
    case "Suspend":
      return [ast.thunk(), ...links]
    default:
      return links
  }
}

function withContext(ast: AST.AST, from: AST.AST) {
  const ctx = from.context
  if (!ctx) return ast
  let s = Schema.make<Schema.Top>(ast)
  if (ctx.isOptional) s = Schema.optionalKey(s)
  if (ctx.isMutable) s = Schema.mutableKey(s)
  if (ctx.annotations) s = s.annotateKey(ctx.annotations)
  return s.ast
}

function replacement(m: Marker, view: View): AST.AST {
  const { spec, tag, classification } = m.resource
  if (m.direction === "Output")
    return (view === "durable" ? spec.key : (spec.material ?? spec.resource)).ast
  if (view === "handler") return spec.resource.ast
  const fields = {
    key: spec.key,
    permits: Schema.Int.check(Schema.isGreaterThan(0)),
    ...(classification && { serviceClass: classification.schema }),
  }
  return view === "durable"
    ? Schema.Struct({ ...fields, contention: Schema.Literal(m.contention) }).ast
    : Schema.TaggedStruct("ResourceClaim", { ...fields, resource: Schema.Literal(tag) }).ast
}

function jsonShape(ast: AST.AST) {
  return AST.toEncoded(Schema.toCodecJson(Schema.make<Schema.Top>(ast)).ast)
}

// A claim loses its Resource tag in storage. A material has no tag to
// begin with. Check the shapes on every side that chooses a provider,
// without running user codecs or sampling keys. Recursive back edges do
// not establish a distinction.
function distinct(a: AST.AST, b: AST.AST, path = new Map<AST.AST, Set<AST.AST>>()): boolean {
  if (a._tag === "Never" || b._tag === "Never") return true
  if (a === b || path.get(a)?.has(b)) return false
  const peers = path.get(a) ?? new Set()
  path.set(a, peers)
  peers.add(b)
  const compare = (x: AST.AST, y: AST.AST) => distinct(x, y, path)
  try {
    if (a._tag === "Suspend") return compare(a.thunk(), b)
    if (b._tag === "Suspend") return compare(a, b.thunk())
    if (a._tag === "Union") return a.types.every((x) => compare(x, b))
    if (b._tag === "Union") return b.types.every((y) => compare(a, y))
    if (a._tag === "Declaration" && a.annotations?.["~constructor"] && a.typeParameters[0])
      return compare(a.typeParameters[0], b)
    if (b._tag === "Declaration" && b.annotations?.["~constructor"] && b.typeParameters[0])
      return compare(a, b.typeParameters[0])
    if (a._tag === "Objects" && b._tag === "Objects")
      return a.propertySignatures.some(({ name, type }) => {
        const other = b.propertySignatures.find((p) => p.name === name)?.type
        return !!other && !(type.context?.isOptional && other.context?.isOptional) && compare(type, other)
      })
    if (a._tag === "Arrays" && b._tag === "Arrays") {
      const minimum = (t: AST.Arrays) => t.elements.filter((e) => !e.context?.isOptional).length
      if (
        (!a.rest.length && minimum(b) > a.elements.length) ||
        (!b.rest.length && minimum(a) > b.elements.length)
      )
        return true
      return a.elements.some((x, i) => {
        const y = b.elements[i]
        return !!y && !(x.context?.isOptional && y.context?.isOptional) && compare(x, y)
      })
    }
    if (a._tag === "Literal" && b._tag === "Literal") return a.literal !== b.literal
    function kind(t: AST.AST) {
      switch (t._tag) {
        case "Literal":
          return typeof t.literal
        case "TemplateLiteral":
          return "string"
        case "UniqueSymbol":
          return "symbol"
        case "Objects":
          return t.propertySignatures.length || t.indexSignatures.length ? "object" : undefined
        case "Null":
        case "String":
        case "Number":
        case "BigInt":
        case "Boolean":
        case "Symbol":
        case "Arrays":
        case "Undefined":
          return t._tag.toLowerCase()
        default:
          return undefined
      }
    }
    const left = kind(a),
      right = kind(b)
    return !!left && !!right && left !== right
  } finally {
    peers.delete(b)
  }
}

export function plan(schema: Schema.Constraint, direction?: Direction): Plan {
  let result = plans.get(schema.ast)
  if (!result) {
    result = inspect(schema)
    plans.set(schema.ast, result)
  }
  if (direction) {
    const waiting = new Set<Base>()
    for (const use of result.uses) {
      if (use.direction !== direction) fail("ResourceMarkerWrongDirection", use.resource.tag)
      if (use.contention === "Wait") waiting.add(use.resource)
    }
    if (waiting.size > 1) fail("MultipleWaitingResourceAuthorities")
  }
  return result
}

function inspect(schema: Schema.Constraint): Plan {
  // Propagate facts back from leaves. Caching "no marker" on a DFS back-edge would
  // lose a placement reachable from a shared, mutually recursive schema.
  const parents = new Map<AST.AST, AST.AST[]>()
  const flags = new Map<AST.AST, number>()
  const uses = new Set<Marker>()
  const queue: AST.AST[] = []
  function index(ast: AST.AST, parent?: AST.AST) {
    const list = parents.get(ast)
    if (list) {
      if (parent) list.push(parent)
      return
    }
    parents.set(ast, parent ? [parent] : [])
    const m = marker(ast)
    if (m) {
      if (ast.encoding !== m.original.encoding) fail("OpaqueSchemaTransformCrossesResourceProjection")
      if (ast.checks?.length !== m.original.checks?.length)
        fail("SchemaCheckCrossesResourceProjectionWithoutSemantics")
      uses.add(m)
      flags.set(ast, m.direction === "Input" ? 1 : 2)
      queue.push(ast)
    } else {
      for (const next of children(ast)) index(next, ast)
    }
  }
  index(schema.ast)
  for (let i = 0; i < queue.length; i++) {
    const child = queue[i]!
    for (const parent of parents.get(child)!) {
      const before = flags.get(parent) ?? 0
      const after = before | flags.get(child)!
      if (after !== before) {
        flags.set(parent, after)
        queue.push(parent)
      }
    }
  }
  for (const [ast, mask] of flags) {
    if (mask & 1 && ast.context?.constructorDefault)
      fail("ResourceConstructorDefaultRequiresProjectionSemantics")
    if (marker(ast)) continue
    if (ast.checks) fail("SchemaCheckCrossesResourceProjectionWithoutSemantics")
    if (ast._tag === "Declaration") {
      if (
        typeof ast.annotations?.["~constructor"] !== "function" ||
        ast.typeParameters.length !== 1 ||
        ast.typeParameters[0]?._tag !== "Objects" ||
        ast.encoding?.length !== 1
      )
        fail("OpaqueSchemaTransformCrossesResourceProjection")
    } else if (ast.encoding) fail("OpaqueSchemaTransformCrossesResourceProjection")
    if (ast._tag === "Objects" && ast.indexSignatures.some((i) => flags.has(i.parameter)))
      fail("ResourceMarkerInRecordKey")
  }
  function projector(view: View) {
    const memo = new Map<AST.AST, AST.AST>()
    function project(ast: AST.AST): AST.AST {
      const mask = flags.get(ast)
      if (!mask) return ast
      const cached = memo.get(ast)
      if (cached) return cached
      const m = marker(ast)
      const out = m ? withContext(replacement(m, view), ast) : derive(ast, mask)
      memo.set(ast, out)
      return out
    }
    function derive(ast: AST.AST, mask: number): AST.AST {
      switch (ast._tag) {
        case "Declaration":
          // The original constructor and its methods are correct exactly where the
          // replacement matches the author's field type.
          return (view === "handler" && mask === 1) || (view === "durable" && mask === 2)
            ? ast
            : withContext(project(ast.typeParameters[0]!), ast)
        case "Objects":
          return new AST.Objects(
            ast.propertySignatures.map((p) => new AST.PropertySignature(p.name, project(p.type))),
            ast.indexSignatures.map((i) => new AST.IndexSignature(i.parameter, project(i.type))),
            ast.annotations,
            undefined,
            undefined,
            ast.context,
            ast.encodingChecks,
          )
        case "Arrays":
          return new AST.Arrays(
            ast.isMutable,
            ast.elements.map(project),
            ast.rest.map(project),
            ast.annotations,
            undefined,
            undefined,
            ast.context,
            ast.encodingChecks,
          )
        case "Union":
          return new AST.Union(
            ast.types.map(project),
            ast.options,
            ast.annotations,
            undefined,
            undefined,
            ast.context,
            ast.encodingChecks,
          )
        case "Suspend":
          return new AST.Suspend(
            () => project(ast.thunk()),
            ast.annotations,
            undefined,
            undefined,
            ast.context,
          )
        default:
          return fail("OpaqueSchemaTransformCrossesResourceProjection", ast._tag)
      }
    }
    return project
  }
  const views = {
    producer: projector("producer"),
    durable: projector("durable"),
    handler: projector("handler"),
  }
  for (const [ast, mask] of flags) {
    if (ast._tag !== "Union" || marker(ast)) continue
    for (const [i, a] of ast.types.entries()) {
      for (const [j, b] of ast.types.entries()) {
        if (j <= i || (!flags.has(a) && !flags.has(b))) continue
        // An exclusive union already rejects a value matching both arms.
        if (ast.options?.mode === "oneOf" && (!flags.has(a) || !flags.has(b))) continue
        const source = mask & 1 ? views.producer : views.handler
        const left = views.durable(a)
        const right = views.durable(b)
        if (
          !distinct(source(a), source(b)) ||
          !distinct(left, right) ||
          !distinct(jsonShape(left), jsonShape(right))
        )
          fail(
            "AmbiguousResourceUnion",
            `alternatives ${i + 1} and ${j + 1} need distinct keys, materials or enclosing tags`,
          )
      }
    }
  }
  const original = Schema.isSchema(schema) ? schema : Schema.make<Schema.Top>(schema.ast)
  function build(view: View) {
    const ast = views[view](schema.ast)
    return ast === schema.ast ? original : Schema.make<Schema.Top>(ast)
  }
  const result: Plan = {
    producer: build("producer"),
    durable: build("durable"),
    handler: build("handler"),
    uses: Object.freeze([...uses]),
    map(input, from, to, replace) {
      if (!uses.size) return input
      function walk(ast: AST.AST, value: unknown, path: Path): unknown {
        if (!flags.has(ast)) return value
        const m = marker(ast)
        if (m) return replace(m, path, value)
        switch (ast._tag) {
          case "Suspend":
            return walk(ast.thunk(), value, path)
          case "Declaration":
            return walk(ast.typeParameters[0]!, value, path)
          case "Objects": {
            if (!isRecord(value)) return fail("ResourceObjectExpected")
            const record: Record<string, unknown> = Object.create(null)
            for (const key of Object.keys(value).sort()) {
              const type =
                ast.propertySignatures.find((p) => p.name === key)?.type ??
                ast.indexSignatures.find((i) => Schema.is(Schema.make<Schema.Top>(i.parameter))(key))?.type
              record[key] = type ? walk(type, value[key], [...path, key]) : value[key]
            }
            return record
          }
          case "Arrays": {
            if (!Array.isArray(value)) return fail("ResourceArrayExpected")
            return value.map((item: unknown, i) => {
              const tail = ast.rest.length - (value.length - i)
              const t = ast.elements[i] ?? ast.rest[Math.max(0, tail)]
              return t ? walk(t, item, [...path, i]) : item
            })
          }
          case "Union": {
            const member = ast.types.find((t) => Schema.is(Schema.make<Schema.Top>(views[from](t)))(value))
            return member ? walk(member, value, path) : fail("ResourceUnionMemberRequired")
          }
          default:
            return fail("UnsupportedResourceProjection", ast._tag)
        }
      }
      const mapped = walk(schema.ast, input, [])
      return result[to].make(mapped)
    },
  }
  return Object.freeze(result)
}
