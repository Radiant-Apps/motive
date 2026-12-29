import { AssertionError } from "node:assert"
import { setTimeout as delay } from "node:timers/promises"

/** How long a browser check waits for a page on a busy machine. A page that never gets there still fails. */
export const patience = 30_000

/** Fail with `name` unless the operation ends in time. */
export async function bounded<T>(name: string, operation: Promise<T>, ms = patience) {
  let timer
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout after ${ms} ms waiting for ${name}`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Read until the answer is true. A failure adds what `saw` reports. */
export async function until<T>(
  name: string,
  read: () => Promise<T> | T,
  ms = patience,
  saw?: () => Promise<string>,
) {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value as Exclude<Awaited<T>, false | 0 | "" | null | undefined>
    if (performance.now() >= deadline) break
    await delay(20)
  }
  throw new Error(`Timeout after ${ms} ms waiting for ${name}${saw ? "\n" + (await saw()) : ""}`)
}

/**
 * Retry only the page assertions in a read-only check. The page may need a
 * moment to show what the last action did. The last failure is thrown, so it says what was there.
 */
export async function soon<T>(check: () => Promise<T> | T, ms = patience) {
  const deadline = performance.now() + ms
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (
        !(error instanceof AssertionError) ||
        ("fatal" in error && Boolean(error.fatal)) ||
        performance.now() >= deadline
      )
        throw error
      await delay(50)
    }
  }
}
