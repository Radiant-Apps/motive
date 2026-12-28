import { State, Statechart } from "@radiantops/motive"
import { Inbox, Submission } from "@radiantops/motive-proof-cases/Send"
import { Schema } from "effect"
const Booking = Statechart.contract({
  name: "Booking", output: Schema.Never, error: Schema.Never,
  slots: [{ slot: Inbox, resources: [Submission.Input] }],
})
class Client extends State.Atomic<Client>()("Booking") {}
Booking.make(Client)
