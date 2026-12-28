/** What `maxRequestSize` and `maxMessageSize` accept. PostgreSQL has no larger
 * text, and less leaves no room for Motive's own requests and rows. */
export const isSize = (value: unknown, max = 2 ** 30): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2 ** 16 && value <= max
export const sizeRange = "Expected a number of bytes between 65,536 and 1,073,741,824"
/** A Cloudflare Worker closes the connection of a larger WebSocket message itself. */
export const workerMax = 2 ** 25
export const workerRange =
  "Expected a number of bytes between 65,536 and 33,554,432, the most that a Cloudflare Worker receives"

export const allowedOriginsMessage = "Expected HTTP or HTTPS origins without paths"

export function isAllowedOrigin(origin: unknown): origin is string {
  return typeof origin === "string" && /^https?:\/\//.test(origin) && URL.parse(origin)?.origin === origin
}

export function parseAllowedOriginsEnv(raw: string): readonly string[] | undefined {
  if (raw === "") return []
  const origins = raw.split(",").map((part) => part.trim())
  return origins.some((origin) => !isAllowedOrigin(origin)) ? undefined : origins
}
