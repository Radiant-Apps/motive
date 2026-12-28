import { Context, type Stream } from "effect"
import type { Router } from "effect/ui"

// Share the host's one history writer. The project's approved experimental
// API includes Services and Location, but not the Router accessor.
export const routerService =
  Context.Service<Extract<Router.Services, { readonly changes: Stream.Stream<Router.Location> }>>(
    "effect/ui/Router",
  )
