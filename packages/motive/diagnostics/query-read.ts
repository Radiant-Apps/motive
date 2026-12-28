import { Query } from "@radiantops/motive"
import { Assigned } from "@radiantops/motive-proof-cases/Ticket"
Query.read<string>("strict", Assigned)
