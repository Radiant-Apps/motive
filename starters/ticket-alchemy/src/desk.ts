import * as Platform from "@radiantops/motive-alchemy/platform"
import { TicketSurface } from "./ticket.ts"

export class Desk extends Platform.App<Desk>()("Desk", [TicketSurface]) {}
