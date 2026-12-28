import { timingSafeEqual } from "node:crypto"
import type { RequestHeaders } from "@radiantops/motive-alchemy"
import { AccessDenied } from "@radiantops/motive-rpc"
import { Effect, Redacted } from "effect"

const format = /^[0-9a-f]{64}$/

export function authorize(
  headers: RequestHeaders,
  secret: Redacted.Redacted<string>,
  distinctFrom?: Redacted.Redacted<string>,
) {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(headers.authorization ?? "")?.[1]
  const expected = Redacted.value(secret)
  if (!token || !format.test(expected)) return Effect.fail(new AccessDenied())

  const bytes = Buffer.from(expected)
  if (distinctFrom) {
    const other = Redacted.value(distinctFrom)
    if (!format.test(other) || timingSafeEqual(bytes, Buffer.from(other)))
      return Effect.fail(new AccessDenied())
  }
  return timingSafeEqual(bytes, Buffer.from(token)) ? Effect.void : Effect.fail(new AccessDenied())
}
