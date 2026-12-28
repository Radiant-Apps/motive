import type { Frame } from "@radiantops/motive"
import { banner } from "@radiantops/motive-proof-cases/Ticket"
declare const frame: Frame
banner.evaluate(frame.states)
