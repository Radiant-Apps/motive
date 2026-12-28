import { States } from "@radiantops/motive"
import { LegalWaiting, EditorialWaiting } from "@radiantops/motive-proof-cases"
States.make(() => [LegalWaiting, EditorialWaiting])
