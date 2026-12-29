import {
  Rules,
  Selection,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
  type Frame,
} from "@radiantops/motive"
import { fromClient } from "@radiantops/motive-ui-effect"
import { Context, Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Routes, TicketChart, TicketSurface } from "./routesAndSurface.js"

export const notesUrl = (id: string, filter = "mine") =>
  Routes.Notes.href({ params: { id }, search: { filter } })
export const detailUrl = Routes.Detail.href({ params: { id: "42" } })
const initialHistory = [Routes.Inbox.href(), detailUrl, notesUrl("42")]
const PushUrl = Schema.TaggedStruct("PushUrl", { url: Schema.String })
const GoBack = Schema.TaggedStruct("GoBack", {})
const SetFilter = Schema.TaggedStruct("SetFilter", { filter: Schema.String })

const TypeNote = Schema.TaggedStruct("TypeNote", { text: Schema.String })
const ClearDraft = Schema.TaggedStruct("ClearDraft", {})

function destination({
  state,
  event,
}: {
  state: Navigation
  event: typeof PushUrl.Type | typeof GoBack.Type
}) {
  const url = event._tag === "PushUrl" ? event.url : state.history.at(-2)
  return url === undefined ? undefined : Option.getOrUndefined(Routes.parse(url))
}
function history({ state, event }: Parameters<typeof destination>[0]) {
  return {
    history:
      event._tag === "GoBack"
        ? state.history.slice(0, -1)
        : [...state.history, Routes.print(destination({ state, event })!)],
  }
}
// Guards see the old stack. Target producers run after the history update,
// so both PushUrl and GoBack read the new top entry.
const navigate = Rules.of<typeof Navigation>()
class Navigation extends State.Compound<Navigation>()("Navigation", {
  history: Schema.Array(Schema.NonEmptyString),
}) {
  static states = States.make(() => [TicketNotes, TicketDetail, Inbox])
  static rules = navigate(this, ({ on }) => [
    on([PushUrl, GoBack], TicketNotes, (args) => {
      const route = Option.getOrThrow(Routes.parse(args.state.history.at(-1)!))
      if (route._tag !== "Notes") throw new Error("Expected Notes")
      return { ticketId: route.params.id, filter: route.search.filter ?? "all" }
    })
      .when((args) => destination(args)?._tag === "Notes")
      .update(Navigation, history),
    on([PushUrl, GoBack], TicketDetail, (args) => {
      const route = Option.getOrThrow(Routes.parse(args.state.history.at(-1)!))
      if (route._tag !== "Detail") throw new Error("Expected Detail")
      return { ticketId: route.params.id }
    })
      .when((args) => destination(args)?._tag === "Detail")
      .update(Navigation, history),
    on([PushUrl, GoBack], Inbox)
      .when((args) => destination(args)?._tag === "Inbox")
      .update(Navigation, history),
  ])
}
class TicketNotes extends State.Atomic<TicketNotes>()("TicketNotes", {
  ticketId: Schema.NonEmptyString,
  filter: Schema.String,
}) {
  static rules = navigate(this, ({ on }) => [
    on(SetFilter)
      .update(TicketNotes, ({ event }) => ({ filter: event.filter }))
      .update(Navigation, ({ state, target, event }) => ({
        history: [...target.history.slice(0, -1), notesUrl(state.ticketId, event.filter)],
      })),
  ])
}
class TicketDetail extends State.Atomic<TicketDetail>()("TicketDetail", {
  ticketId: Schema.NonEmptyString,
}) {}
class Inbox extends State.Atomic<Inbox>()("Inbox") {}
export const NavigationChart = Statechart.make(Navigation, {
  input: Schema.Void,
  accepts: [PushUrl, GoBack, SetFilter],
  init: () => [
    new Navigation({ history: initialHistory }),
    new TicketNotes({ ticketId: "42", filter: "mine" }),
  ],
})

const draftRules = Rules.of<typeof Draft>()
class Draft extends State.Compound<Draft>()("Draft", { ticketId: Schema.NonEmptyString }) {
  static states = States.make(() => [Clean, Dirty])
}
class Clean extends State.Atomic<Clean>()("Clean") {
  static rules = draftRules(this, ({ on }) => [
    on(TypeNote, Dirty, ({ event }) => ({ text: event.text, edits: 1 })),
  ])
}
class Dirty extends State.Atomic<Dirty>()("Dirty", { text: Schema.String, edits: Schema.Int }) {
  static rules = draftRules(this, ({ on }) => [
    on(TypeNote).update(Dirty, ({ event, state }) => ({ text: event.text, edits: state.edits + 1 })),
    on(ClearDraft, Clean),
  ])
}
export function makeDraftChart(onBirth?: () => void) {
  return Statechart.make(Draft, {
    input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
    accepts: [TypeNote, ClearDraft],
    init: ({ input }) => {
      onBirth?.()
      return [new Draft(input)]
    },
  })
}
export const DraftChart = makeDraftChart()
const draftLayer = DraftChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
const navigationLayer = NavigationChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const ticketLayer = TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const startTicket = (ticketId: string) =>
  Effect.gen(function* () {
    const ticket = (yield* TicketChart.client)(Statechart.id(ticketId))
    yield* ticket.start({ ticketId })
    const view = View.bind(TicketSurface, yield* StatechartEngine.StatechartEngine, ticketId)
    return { ticket, view }
  })
const startDraft = (ticketId: string) =>
  Effect.gen(function* () {
    const draft = (yield* DraftChart.client)(Statechart.id("draft-" + ticketId))
    yield* draft.start({ ticketId })
    return draft
  })
const draftRead = DraftChart.select()
const pageRead = NavigationChart.select()
const status = (frame: Frame) => frame._tag + " #" + frame.seq

// Separate builds keep all three engines independent. The panel can inspect
// server state even after the last browser subscriber has gone away.
export const createRoutingSession = Effect.gen(function* () {
  const session = yield* Effect.scope
  const tab = yield* Layer.build(navigationLayer)
  const server = yield* Layer.build(ticketLayer)
  const shared = yield* Layer.build(draftLayer)
  const navigation = (yield* Effect.provide(NavigationChart.client, tab))(Statechart.id("tab-1"))
  yield* navigation.start(undefined)
  const tickets = new Map<string, Effect.Success<ReturnType<typeof startTicket>>>()
  const receipts = new Map<string, string>()
  let owner: "shared" | "route" = "shared"
  let id = "42"
  let pageScope: Scope.Closeable | undefined
  let draft: Statechart.Client<typeof DraftChart> | undefined
  let interrupted: Frame | undefined
  let draftSubscribers = 0
  let ticketSubscribers = 0
  const page = Effect.gen(function* () {
    const snapshot = yield* navigation.snapshot
    const { state, substate } = Option.getOrThrow(Selection.option(pageRead, snapshot))
    return { history: state.history, route: substate, status: status(snapshot) }
  })

  const mount = Effect.gen(function* () {
    if (pageScope) yield* Scope.close(pageScope, Exit.void)
    pageScope = yield* Scope.fork(session)
    const { route } = yield* page
    if (route._tag !== "Inbox" && route.ticketId !== id) {
      id = route.ticketId
      interrupted = undefined
    }
    if (!tickets.has(id)) tickets.set(id, yield* Effect.provide(startTicket(id), server))
    if (route._tag !== "Inbox") {
      const stream = tickets.get(id)!.view.observe("banner", { positioned: true })
      yield* Effect.forkIn(
        stream.pipe(
          Stream.onStart(
            Effect.sync(() => {
              ticketSubscribers++
            }),
          ),
          Stream.ensuring(
            Effect.sync(() => {
              ticketSubscribers--
            }),
          ),
          Stream.runDrain,
        ),
        pageScope,
        { startImmediately: true },
      )
    }

    if (owner === "shared") draft = yield* Effect.provide(startDraft(id), shared)
    else if (route._tag === "TicketNotes") {
      const local = yield* Layer.buildWithScope(draftLayer, pageScope)
      const client = yield* Effect.provide(startDraft(id), local)
      draft = client
      interrupted = undefined
      yield* Scope.addFinalizer(
        pageScope,
        Effect.gen(function* () {
          interrupted = yield* Effect.orDie(client.interrupt)
          draft = undefined
        }),
      )
    } else draft = undefined
    if (route._tag === "TicketNotes" && draft) {
      const source = fromClient(draft)
      const registry = Context.get(
        yield* Layer.buildWithScope(AtomRegistry.layer, pageScope),
        AtomRegistry.AtomRegistry,
      )
      const unsubscribe = registry.mount(source.observe(draftRead).atom)
      draftSubscribers++
      yield* Scope.addFinalizer(
        pageScope,
        Effect.sync(() => {
          unsubscribe()
          draftSubscribers--
        }),
      )
    }
  })
  yield* mount
  const read = Effect.gen(function* () {
    const tab = yield* page
    const ticket = yield* tickets.get(id)!.ticket.snapshot
    const note = draft ? yield* draft.snapshot : undefined
    const leaf = note && Option.getOrThrow(Selection.option(draftRead, note)).substate
    return {
      tab,
      id,
      owner,
      draftSubscribers,
      ticketSubscribers,
      draftStatus: note ? status(note) : interrupted ? status(interrupted) : "Unmounted",
      leaf,
      ticketStatus: status(ticket),
      ticketPath: ticket.configuration.at(-1)!,
      receipt: receipts.get(id),
    }
  })

  const dispatch = Effect.fnUntraced(function* (command: string) {
    const { view } = tickets.get(id)!
    switch (command) {
      case "shared":
      case "route":
        if (command !== owner) {
          owner = command
          interrupted = undefined
          yield* mount
        }
        break
      case "type":
        if (draft && draftSubscribers) yield* draft.send.TypeNote({ text: "Call customer after deploy" })
        break
      case "clear":
        if (draft && draftSubscribers) yield* draft.send.ClearDraft()
        break
      case "assign":
      case "pause":
      case "resume": {
        if (!ticketSubscribers) break
        const receipt = yield* command === "assign"
          ? view.send.Assign({ assignee: "Sam" })
          : command === "pause"
            ? view.send.Pause({ reason: "waiting" })
            : view.send.Resume()
        const banner = yield* view.read("banner", { after: receipt.position, positioned: true })
        receipts.set(
          id,
          receipt._tag +
            " #" +
            receipt.position.seq +
            " · banner #" +
            banner.position.seq +
            " " +
            Option.match(banner.value, { onNone: () => "None", onSome: (value) => JSON.stringify(value) }),
        )
        break
      }
      case "filter": {
        const { route } = yield* page
        if (route._tag === "TicketNotes")
          yield* navigation.send.SetFilter({ filter: route.filter === "mine" ? "all" : "mine" })
        break
      }
      default: {
        const previous = (yield* page).route
        const result = yield* command === "back"
          ? navigation.send.GoBack()
          : navigation.send.PushUrl({ url: command })
        if (result._tag === "Handled") {
          const { route } = yield* page
          if (route._tag !== previous._tag || (route._tag !== "Inbox" && route.ticketId !== id))
            yield* mount
        }
      }
    }
    return yield* read
  })
  return { read, dispatch }
})
export type RoutingFrame = Effect.Success<Effect.Success<typeof createRoutingSession>["read"]>
