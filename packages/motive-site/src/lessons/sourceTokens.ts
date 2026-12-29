// A token record is a base-36 length/role pair. Consecutive structural keys
// are implicit. An absolute key follows a colon only at the start of a run.
export const roles = [
  "plain",
  "keyword",
  "type",
  "fn",
  "number",
  "string",
  "comment",
  "punct",
  "operator",
  "bracket-1",
  "bracket-2",
  "bracket-3",
  "bracket-4",
  "bracket-5",
  "bracket-6",
] as const

export type SourceRole = (typeof roles)[number]
export interface SourceTokenIdentity {
  readonly key: string
  readonly start: number
  readonly end: number
  readonly kind: SourceRole
}
export interface SourceFoldIdentity {
  readonly key: string
  readonly start: number
  readonly end: number
}
export function decodeSource(source: string, encoded: string) {
  const [body, ...ranges] = encoded.split("/")
  const folds = ranges.map((range): SourceFoldIdentity => {
    const [key, start, end] = range.split(":")
    return { key: key!, start: Number(start), end: Number(end) }
  })
  let cursor = 0
  let next = 0
  const tokens = body
    ? body.split(".").map((item): SourceTokenIdentity => {
        const [pair, id] = item.split(":")
        if (id !== undefined) next = parseInt(id, 36)
        const n = parseInt(pair!, 36)
        while (cursor < source.length && /\s/u.test(source[cursor]!)) cursor++
        const start = cursor
        cursor += Math.floor(n / roles.length)
        return { key: (next++).toString(36), kind: roles[n % roles.length]!, start, end: cursor }
      })
    : []
  return { tokens, folds }
}
