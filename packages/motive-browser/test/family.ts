import { Effect } from "effect"
import type { Target } from "../src/index.js"

/** Every child that this machine, or one below it, has ever started. */
export const births = (store: DatabaseService, root: Target) =>
  Effect.map(store.migration!.family(root), (family) => family.births)

type DatabaseService = typeof import("../src/index.js").IndexedDbStorageService.Service
