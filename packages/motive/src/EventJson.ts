/** Omit undefined object fields after encoding. Preserve null and reject
 * non-JSON array elements, holes, accessors and cycles. Never invoke toJSON.
 * The caller reads envelope metadata separately from the original event. */
export function eventJson(value: unknown, metadata?: symbol): unknown {
  return frozenJson(value, new Set(), metadata)
}
function frozenJson(value: unknown, seen: Set<object>, metadata?: symbol): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value
  if (typeof value !== "object" || seen.has(value)) throw new TypeError("Expected JSON")
  seen.add(value)
  const array = Array.isArray(value)
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    throw new TypeError("Expected plain JSON")
  const entries: [string, unknown][] = []
  for (const key of Reflect.ownKeys(value)) {
    if (key === metadata || (array && key === "length")) continue
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (
      typeof key !== "string" ||
      !field?.enumerable ||
      !("value" in field) ||
      (array && key !== String(entries.length))
    )
      throw new TypeError("Expected own data")
    if (!array && field.value === undefined) continue
    entries.push([key, frozenJson(field.value, seen)])
  }
  if (array && entries.length !== value.length) throw new TypeError("Sparse array")
  seen.delete(value)
  return Object.freeze(array ? entries.map(([, item]) => item) : Object.fromEntries(entries))
}
