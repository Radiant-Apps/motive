/** Wait until the browser has drawn what the page shows now, however long that takes. */
export function afterPaint(signal: AbortSignal): Promise<void> {
  if (typeof requestAnimationFrame !== "function") return Promise.resolve()
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      cancelAnimationFrame(raf)
      if (timer !== undefined) clearTimeout(timer)
      resolve()
    }
    signal.addEventListener("abort", onAbort, { once: true })
    const raf = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort)
        resolve()
      }, 0)
    })
  })
}
