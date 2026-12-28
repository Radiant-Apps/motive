import type { Frame } from "@radiantops/motive"
import { TicketChart, banner, Assigned, Paused } from "@radiantops/motive-proof-cases/Ticket"
declare const frame: Frame
if (TicketChart.at(Paused).isPresent(frame)) banner(frame)
