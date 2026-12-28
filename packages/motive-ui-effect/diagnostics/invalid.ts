import { Query, type Statechart } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { Expanded as T } from "@example/tickets"

export const card = (client: Statechart.Client<typeof T.TicketChart>) => {
  const ticket = fromClient(client)
  return ChartUI.view({
    name: "Authoring",
    chart: ticket,
    reads: {
      working: ticket.observe(T.TicketChart.at(T.Working).select()),
      banner: ticket.observe(
        T.TicketChart.at(T.Assigned).select(
          Query.gen(function* () {
            return (yield* T.Paused).reason
          }),
        ),
      ),
    },
    view(h, send) {
      const resume = send.PrivateEvent()
      return ChartUI.render(h.reads.working, {
        initial: () => h.p.children("Loading"),
        failure: () => h.p.children("Failed"),
        absent: () => h.button.on("click", resume).children("Resume"),
        present: ({ substate }) => {
          switch (substate._tag) {
            case "Assigned":
              return h.p.children(substate.assignee)
            case "Unassigned":
              return h.p.children("Assign")
            default:
              substate satisfies never
              return h.p.children("Unknown")
          }
        },
      })
    },
  })
}
