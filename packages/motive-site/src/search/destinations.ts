import { Option } from "effect"
import { SiteRoute } from "../contracts.js"
import { buildExcerpt, type ExcerptSegment } from "./excerpt.js"
import type { SearchIndex } from "./index.js"
import { groupFor, querySearchIndex, type DestinationGroup } from "./query.js"

export interface PaletteResult {
  readonly group: DestinationGroup
  readonly title: string
  readonly detail: string
  readonly route: SiteRoute
  readonly href: string
  readonly excerpt: readonly ExcerptSegment[]
}

export function destinations(index: SearchIndex, query: string): PaletteResult[] {
  const results: PaletteResult[] = []
  for (const hit of querySearchIndex(index, query)) {
    if (!hit.href.startsWith("/") || hit.href.startsWith("//")) continue
    const route = SiteRoute.parse(hit.href)
    if (Option.isNone(route) || route.value._tag === "NotFound") continue
    const group = groupFor(hit.kind)
    const prefix = hit.context ? hit.context + " · " : ""
    results.push({
      group,
      title: hit.title.startsWith(prefix) ? hit.title.slice(prefix.length) : hit.title,
      detail: prefix + group,
      route: route.value,
      href: hit.href,
      excerpt: query.trim() ? buildExcerpt(hit.body, query) : [],
    })
  }
  return results
}
