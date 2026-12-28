import { Statechart, type StatechartEngine as Engine, View } from "@radiantops/motive"
import { Schema } from "effect"
import { ChartUI, fromClient, fromView } from "@radiantops/motive-ui-effect"
import { Assign, TicketChart, Working, banner, ticketId } from "@radiantops/motive-proof-cases/Ticket"

export const bind = (ticket: Statechart.Client<typeof TicketChart>) => fromClient(ticket)
export function panel(source: ReturnType<typeof bind>) {
  return ChartUI.view({
    name: "Ticket",
    chart: source,
    reads: { banner: source.observe(banner), working: source.observe(TicketChart.at(Working).select()) },
    view: (h, send) =>
      h.button.on("click", send.Assign({ assignee: "Sam" })).children(
        ChartUI.render(h.reads.banner, {
          initial: () => "Loading",
          failure: () => "Error",
          absent: () => "Assign",
          present: ({ id, who }) => id + " " + who,
        }),
      ),
  })
}
export const Mounted = ChartUI.mounted({
  name: "Mounted",
  chart: TicketChart,
  layer: TicketChart.toLayer(),
  input: { ticketId: "42" },
  reads: { banner },
  view: (h, send) => h.button.on("click", send.Resume()).children("Resume"),
})

const surface = View.make(TicketChart)
  .withView("label", TicketChart.select(ticketId), {
    schema: Schema.String,
    error: Schema.Never,
  })
  .withSend(Assign)
export const remote = (driver: Engine.StatechartEngine["Service"]) =>
  fromView(surface, View.bind(surface, driver, "42"), "label")
export const projected = (label: ReturnType<typeof remote>) =>
  ChartUI.view({
    name: "Label",
    chart: label,
    queries: { label },
    view: (h, send) =>
      h.button.on("click", send.Assign({ assignee: "Sam" })).children(
        ChartUI.render(h.queries.label, {
          initial: () => "Loading",
          failure: () => "Error",
          absent: () => "Absent",
          present: (value) => value.toUpperCase(),
        }),
      ),
  })
