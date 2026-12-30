import { checkoutSource, totalRoute } from "../src/demos/always/source.js"

// Compile both fragments with the same state tree, guards and producers as the lab.
export function alwaysSnippet(code: string) {
  if (checkoutSource.includes(code)) return checkoutSource
  if (code !== totalRoute) throw new Error("Unknown checkout excerpt")
  const from = checkoutSource.indexOf("always(Ready).when(isStandardOrder)")
  const to = checkoutSource.indexOf("on(VerifyAddress)", from)
  if (from < 0 || to <= from) throw new Error("Missing automatic checkout routes")
  return checkoutSource.slice(0, from) + code + ",\n    " + checkoutSource.slice(to)
}
