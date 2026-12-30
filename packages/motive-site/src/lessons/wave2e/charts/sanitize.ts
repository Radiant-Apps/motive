import { Schema } from "effect"

export class RiskDeclined extends Schema.TaggedError<RiskDeclined, { readonly brand: unique symbol }>()(
  "RiskDeclined",
  {
    code: Schema.Literal("DECLINED"),
  },
) {}

export class SafeRiskDefect extends Schema.TaggedError<SafeRiskDefect, { readonly brand: unique symbol }>()(
  "SafeRiskDefect",
  {
    code: Schema.Literals(["UPSTREAM_502", "UNKNOWN"]),
    status: Schema.optionalKey(Schema.Int),
  },
) {}

export function sanitize(raw: unknown) {
  if (raw instanceof Error && "status" in raw && raw.status === 502) {
    return new SafeRiskDefect({ code: "UPSTREAM_502", status: 502 })
  }
  return new SafeRiskDefect({ code: "UNKNOWN" })
}
