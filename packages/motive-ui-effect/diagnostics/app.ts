import { bind, panel, remote, projected, Ticket, Mounted } from "@example/tickets"
import { Statechart, StatechartEngine as Engine, type View } from "@radiantops/motive"
import { Simulator } from "@radiantops/motive"
import { ChartUI } from "@radiantops/motive-ui-effect"
import { expectSend, scene } from "@radiantops/motive-ui-effect/testing"
import { Effect } from "effect"
import { HtmlServer } from "effect/ui/html"

export const app = Effect.gen(function* () {
  yield* Ticket.TicketChart.register()
  const client = (yield* Ticket.TicketChart.client)(Statechart.id("42"))
  const ticket = bind(client)
  const input = { ticketId: "alpha" }
  yield* client.start(input)
  const model = yield* Simulator.make(Ticket.TicketChart, { input })
  const form = yield* scene(panel(ticket), {}, model.snapshot)
  expectSend(form.click("Assign"), { _tag: "Assign", assignee: "Sam" }).expectNone()
  if (Mounted.definition.restore !== false) throw new Error("Unexpected restore")
  const label = remote(yield* Engine.StatechartEngine)
  const receipt: View.Handled<View.Identity<"Ticket">, "42"> = yield* label.send.Assign({ assignee: "Sam" })
  const result = yield* label.readAfter(receipt.position)
  if (result.value._tag !== "Some" || result.value.value.toUpperCase() !== "ALPHA")
    throw new Error("Missing label")
  const first = yield* HtmlServer.renderToHtml(projected(label), {})
  if (first.failures.length || !first.html.includes("ALPHA")) throw new Error("Missing HTML")
  const preview = ChartUI.view({
    name: "Preview",
    chart: { local: ticket, server: label },
    reads: { owner: ticket.observe(Ticket.banner) },
    view: (h, send) =>
      h.div.children(
        h.button.on("click", send.local.Pause({ reason: "hold" })).children("Pause"),
        h.button.on("click", send.server.Assign({ assignee: "Ada" })).children("Assign"),
        ChartUI.render(h.reads.owner, {
          initial: () => "Loading",
          failure: () => "Error",
          absent: () => "Nobody",
          present: ({ who }) => who.toUpperCase(),
        }),
      ),
  })
  if (preview.definition.restore !== false) throw new Error("Unexpected restore")
  return result.value.value
}).pipe(Effect.provide(Engine.layerMemory), Effect.scoped)
