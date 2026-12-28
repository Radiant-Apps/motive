import type * as Layout from "@radiantops/motive-ui/Layout"

const maxEntries = 256

function cacheKey(
  signature: string,
  bounds: { readonly width: number; readonly height: number; readonly padding?: number },
) {
  return `${signature}|${bounds.width}|${bounds.height}|${bounds.padding ?? 12}`
}

/** Per-Layout-service synchronous LRU cache so repeat and pre-warmed chart
 * transitions settle on the same frame with zero worker pause or DOM unmount. */
class ServiceLayoutCache {
  readonly #entries = new Map<string, Layout.LayoutResult>()

  get(
    signature: string,
    bounds: { readonly width: number; readonly height: number; readonly padding?: number },
  ): Layout.LayoutResult | undefined {
    const key = cacheKey(signature, bounds)
    const hit = this.#entries.get(key)
    if (!hit) return undefined
    this.#entries.delete(key)
    this.#entries.set(key, hit)
    return hit
  }

  set(
    bounds: { readonly width: number; readonly height: number; readonly padding?: number },
    layout: Layout.LayoutResult,
  ): void {
    const key = cacheKey(layout.anatomySignature, bounds)
    this.#entries.delete(key)
    this.#entries.set(key, layout)
    if (this.#entries.size > maxEntries) {
      const oldest = this.#entries.keys().next().value
      if (oldest !== undefined) this.#entries.delete(oldest)
    }
  }
}

const caches = new WeakMap<object, ServiceLayoutCache>()
let activeService: WeakRef<object> | undefined

export function bindActiveLayoutService(service: object | undefined): void {
  activeService = service ? new WeakRef(service) : undefined
}

export function layoutCacheFor(service: object): ServiceLayoutCache {
  let cache = caches.get(service)
  if (!cache) {
    cache = new ServiceLayoutCache()
    caches.set(service, cache)
  }
  return cache
}

export function getActiveCachedLayout(
  signature: string,
  bounds: { readonly width: number; readonly height: number; readonly padding?: number },
): Layout.LayoutResult | undefined {
  const service = activeService?.deref()
  return service ? caches.get(service)?.get(signature, bounds) : undefined
}
