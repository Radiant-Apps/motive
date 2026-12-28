import { JsonSchema, Predicate, Result, Schema, SchemaIssue, SchemaRepresentation } from "effect"
import type { ManualSendRequest } from "../Contracts.js"

export type EventSchema = JsonSchema.JsonSchema | JsonSchema.Document<"draft-2020-12">
export type EventSchemas = Readonly<Record<string, EventSchema>>
export interface FormField {
  readonly name: string
  readonly label: string
  readonly required: boolean
  readonly kind: "string" | "integer" | "number" | "boolean"
  readonly options: readonly string[]
}
export interface EventForm {
  readonly tag: string
  readonly fields: readonly FormField[]
  readonly raw: boolean
  readonly decode?: (input: unknown) => Result.Result<unknown, Schema.SchemaError>
  readonly tagged: boolean
  readonly schemaError?: string
  readonly allowedKeys?: ReadonlySet<string>
}
export interface FormIssue {
  readonly field?: string
  readonly message: string
}

const isString = (input: unknown): input is string => typeof input === "string"

function documentOf(schema: EventSchema): JsonSchema.Document<"draft-2020-12"> {
  if (
    schema.dialect === "draft-2020-12" &&
    Predicate.isReadonlyObject(schema.schema) &&
    Predicate.isReadonlyObject(schema.definitions)
  ) {
    return {
      dialect: schema.dialect,
      schema: schema.schema,
      definitions: Object.fromEntries(
        Object.entries(schema.definitions).flatMap(([key, value]) =>
          Predicate.isReadonlyObject(value) ? [[key, value]] : [],
        ),
      ),
    }
  }
  return JsonSchema.fromSchemaDraft2020_12({ ...schema })
}

function rootOf(doc: JsonSchema.Document<"draft-2020-12">) {
  const ref = doc.schema.$ref
  if (typeof ref === "string" && ref.startsWith("#/$defs/")) {
    const name = ref.slice(8).replaceAll("~1", "/").replaceAll("~0", "~")
    return doc.definitions[name] ?? doc.schema
  }
  return doc.schema
}

/** Use controls for flat product types. Records, arrays and combinators keep
 * one lossless JSON editor and still pass through the whole event schema. */
export function eventForm(tag: string, schema?: EventSchema): EventForm {
  const fallback = { tag, fields: [], raw: true, tagged: false }
  if (schema === undefined) return fallback
  try {
    const doc = documentOf(schema)
    const root = rootOf(doc)
    const properties = Predicate.isReadonlyObject(root.properties) ? root.properties : undefined
    const tagged = properties !== undefined && Object.hasOwn(properties, "_tag")
    const required = new Set(Array.isArray(root.required) ? root.required.filter(isString) : [])
    const fields: FormField[] = []
    // Effect emits additionalProperties: true even for a fixed TaggedStruct.
    // A fixed field list is closed at the manual-send boundary. A record
    // with an explicit value schema still uses the JSON editor.
    let raw =
      !properties ||
      Predicate.isReadonlyObject(root.additionalProperties) ||
      root.oneOf !== undefined ||
      root.anyOf !== undefined ||
      root.allOf !== undefined ||
      root.patternProperties !== undefined
    for (const [name, spec] of Object.entries(properties ?? {})) {
      if (name === "_tag") continue
      if (!Predicate.isReadonlyObject(spec)) {
        raw = true
        break
      }
      const kind = spec.type
      if (kind !== "string" && kind !== "number" && kind !== "integer" && kind !== "boolean") {
        raw = true
        break
      }
      fields.push({
        name,
        label: typeof spec.title === "string" ? spec.title : name,
        required: required.has(name),
        kind,
        options:
          kind === "boolean"
            ? ["true", "false"]
            : Array.isArray(spec.enum) && spec.enum.every(isString)
              ? spec.enum
              : [],
      })
    }
    const compiled = SchemaRepresentation.fromJsonSchemaDocument(doc, { patterns: "apply" })
    const decode = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown, unknown>>(compiled.ast), {
      errors: "all",
      onExcessProperty: "error",
    })
    return {
      tag,
      tagged,
      raw,
      fields: raw ? [] : fields,
      decode,
      ...(properties &&
        !Predicate.isReadonlyObject(root.additionalProperties) &&
        root.patternProperties === undefined && { allowedKeys: new Set(Object.keys(properties)) }),
    }
  } catch {
    return { ...fallback, schemaError: "This event schema cannot be validated in the browser." }
  }
}

const format = SchemaIssue.makeFormatterStandardSchemaV1()
const parseObject = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.JsonObject))
export type DraftValues = Readonly<Record<string, string>>

export function validateDraft(
  form: EventForm,
  values: DraftValues,
): Result.Result<ManualSendRequest, readonly FormIssue[]> {
  if (form.schemaError) return Result.fail([{ message: form.schemaError }])
  const issues: FormIssue[] = []
  let fields: Readonly<Record<string, unknown>>
  if (form.raw) {
    const parsed = parseObject(values.json ?? "{}")
    if (Result.isFailure(parsed))
      return Result.fail([{ field: "json", message: "Enter a valid JSON object." }])
    fields = parsed.success
  } else {
    const entries: Array<[string, unknown]> = []
    for (const field of form.fields) {
      const value = Object.hasOwn(values, field.name) ? values[field.name] : undefined
      if (value === undefined || value === "" || (field.kind !== "string" && value.trim() === "")) {
        if (field.required) issues.push({ field: field.name, message: "Required" })
        continue
      }
      if (field.options.length && !field.options.includes(value)) {
        issues.push({ field: field.name, message: "Choose a listed value." })
        continue
      }
      if (field.kind === "integer" || field.kind === "number") {
        const number = Number(value)
        if (
          !Number.isFinite(number) ||
          !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ||
          (field.kind === "integer" && !Number.isSafeInteger(number))
        ) {
          issues.push({ field: field.name, message: `Expected a finite ${field.kind}.` })
          continue
        }
        entries.push([field.name, number])
      } else entries.push([field.name, field.kind === "boolean" ? value === "true" : value])
    }
    fields = Object.fromEntries(entries)
  }
  for (const key of Object.keys(form.raw ? fields : values)) {
    if (key === "_tag" || (form.allowedKeys && !form.allowedKeys.has(key)))
      issues.push({ ...(form.raw && { field: "json" }), message: `Unexpected field “${key}”.` })
  }
  if (issues.length) return Result.fail(issues)
  const checked = form.decode?.(form.tagged ? { ...fields, _tag: form.tag.split("/").at(-1) } : fields)
  if (checked && Result.isFailure(checked)) {
    for (const issue of format(checked.failure.issue).issues) {
      const field = form.raw ? "json" : issue.path?.[0]
      issues.push({ ...(typeof field === "string" && { field }), message: issue.message })
    }
    return Result.fail(issues)
  }
  return Result.succeed({ tag: form.tag, fields })
}
