import type { RegistrationOptions } from "./Engine.js"

/** Delay in milliseconds after a failed delivery, counting the first failure as zero. */
export const defaultDeliverySchedule = (index: number) => Math.min(30_000, 200 * 2 ** index)

export const outboundKinds = [
  "Emit",
  "Abandon",
  "Release",
  "Publish",
  "Consume",
  "Acknowledge",
  "Expire",
] as const
export const outbound = (job: { kind: string; source: string }) =>
  job.source !== "Held" && outboundKinds.some((kind) => kind === job.kind)

/** Failure budget is separate from the claim counter. A worker restart can
 * change the latter without a handler having run at all. */
export function retryDelay(policy: RegistrationOptions["redelivery"], failures: number) {
  if (failures >= (policy?.maxAttempts ?? 10)) return
  try {
    const delay = (policy?.schedule ?? defaultDeliverySchedule)(failures - 1)
    if (Number.isSafeInteger(delay) && delay >= 0 && delay <= 2_147_483_647) return delay
  } catch {
    // A broken policy must not leave the duty claimed forever.
  }
  return defaultDeliverySchedule(failures - 1)
}
