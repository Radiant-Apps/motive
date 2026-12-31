import type { Explorable } from "../../contracts.js"
import { AttemptLifetimesCutaway } from "./AttemptLifetimesCutaway.js"
import { BoundaryCrossingPlate } from "./BoundaryCrossingPlate.js"

export const boundaryCrossingPlate: Explorable = {
  _tag: "Explorable",
  title: "Durable keys vs live provider values",
  outcome:
    "Interactive Resource boundary diagram showing Thread transitioning across Idle, Appending, Publishing, and Blocked while keeping private submission payloads and staged revisions on the provider host, committing only keys, and erasing only the acknowledged submission.",
  render: (h, key) =>
    BoundaryCrossingPlate(h, {
      key,
      props: {
        title: boundaryCrossingPlate.title,
        caption:
          "Only keys, permits, and grant ledgers enter the checkpoint on the left. Private submission payloads, live handles, and staged revisions remain on the provider host until commit and settlement authorize publication or erasure.",
      },
    }),
}

export const attemptLifetimesCutaway: Explorable = {
  _tag: "Explorable",
  title: "Two lifetimes per attempt across a crash",
  outcome:
    "Static architectural cutaway separating process-scoped Input acquire/release and pre-commit Output prepare/abandon from post-commit durable releaseGrant and settle obligations across the atomic commit boundary.",
  render: (h, key) =>
    AttemptLifetimesCutaway(h, {
      key,
      props: {
        label: attemptLifetimesCutaway.outcome,
        caption:
          "Process-scoped release and pre-commit abandon stay left of the commit plane and can be skipped or retried if a runner dies. Once a decision commits, releaseGrant and settle become durable outbox obligations.",
      },
    }),
}
