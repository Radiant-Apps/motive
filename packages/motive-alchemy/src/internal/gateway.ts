// These functions are also embedded in the standalone Worker. Keep them closed
// over platform globals only, so both transports enforce the same rules.
export function secureOrigin(value: string, allowInsecureLoopback = false): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\/[^\\/?#@\s]+\/?$/i.test(value)) return
  const parsed = URL.parse(value)
  if (!parsed || parsed.username || parsed.password) return
  if (parsed.protocol === "https:") return parsed.origin
  if (
    allowInsecureLoopback === true &&
    /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/?$/i.test(value)
  )
    return parsed.origin
}

// Effect RPC appends per-call headers to handshake headers, including in a
// batch. Only the event key assertion may come from a browser. Preserve payloads
// and control messages, including the binary representation of JSON frames.
export function browserFrame<T extends string | Uint8Array | ArrayBuffer>(
  data: T,
): T | string | Uint8Array<ArrayBuffer> {
  const text = typeof data === "string" ? data : new TextDecoder().decode(data)
  const decoded: unknown = JSON.parse(text)
  let changed = false
  for (const message of Array.isArray(decoded) ? decoded : [decoded]) {
    if (message?._tag !== "Request") continue
    const headers: unknown = message.headers
    if (Array.isArray(headers) && headers.length === 0) continue
    message.headers = Array.isArray(headers)
      ? headers.filter(
          (pair: unknown) =>
            Array.isArray(pair) &&
            pair.length === 2 &&
            pair[0] === "x-motive-event-primary-key" &&
            typeof pair[1] === "string",
        )
      : []
    changed = true
  }
  if (!changed) return data
  const sanitized = JSON.stringify(decoded)
  return typeof data === "string" ? sanitized : new TextEncoder().encode(sanitized)
}
