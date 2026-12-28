import assert from "node:assert/strict"

/** Spread adjacent cases across runners, keeping each control, fault and restoration together. */
export function shard<T>(cases: readonly T[], args: readonly string[]) {
  if (!args.length) return cases
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(args[1] ?? "")
  assert(args.length === 2 && args[0] === "--shard" && match, "Expected --shard index/count")
  const index = Number(match[1])
  const count = Number(match[2])
  assert(index <= count && count <= cases.length, "Invalid or empty shard")
  return cases.filter((_, i) => i % count === index - 1)
}
