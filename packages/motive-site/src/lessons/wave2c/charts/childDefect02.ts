import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ invoke }) => [invoke(RenderEdition)])
}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const publish = Rules.of<typeof Publication>()
export class Publication extends State.Atomic<Publication>()("Publication") {
  static rules = publish(this, ({ spawn }) => [spawn(Renderer)])
}
export const PublicationChart = Statechart.make(Publication)

const Publisher = PublicationChart.as("Publisher")
const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Working, Halted])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Publisher),
    on(Publisher.Defect, Halted, ({ event }) => ({
      incidentId: event.incident.incidentId,
      origin: event.incident.origin,
    })),
  ])
}
export class Halted extends State.Atomic<Halted>()("Halted", {
  incidentId: Schema.String,
  origin: Schema.String,
}) {}
export const WorkspaceChart = Statechart.make(Workspace)

export default WorkspaceChart
