import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"

export const storageKey = "motive-site:theme"

export function savedTheme(): ResolvedPolarity | null {
  try {
    const value = window.localStorage.getItem(storageKey)
    if (value === "light" || value === "dark") return value
  } catch {
    // A document may be interactive even when storage is unavailable.
  }
  return null
}
