import { expect, it } from "@effect/vitest"
import { Cause, Effect, Option, Result, Schedule, Schema } from "effect"
import {
  Activity,
  Component,
  Guard,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
  check,
  type Snapshot,
} from "@radiantops/motive"
import { Main, clock } from "./component-subscription.js"

const ok = Result.getOrThrow
const get = Option.getOrThrow
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Edit = Schema.TaggedStruct("Edit", {})
const Inspect = Schema.TaggedStruct("Inspect", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const Restart = Schema.TaggedStruct("Restart", {})
const Show = Schema.TaggedStruct("Show", {})
const Hide = Schema.TaggedStruct("Hide", {})
const Search = Activity.make("Search", { success: Schema.Int })
const Jobs = Search.each("Jobs")
const Delay = Timer.relative("Delay")
const SearchField = Component.make(() => {
  class SearchField extends State.Atomic<SearchField>()("SearchField", {
    value: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(11))),
  }) {
    static rules = Rules.of<typeof SearchField>()(this, ({ invoke, arm, on }) => [
      invoke(Search),
      on(Search.Done),
      invoke(Jobs, ({ state }) => [String(state.value)]),
      arm(Delay),
      on(Delay.Done),
    ])
  }
  return SearchField
})
class Customers extends SearchField.as<Customers>()("Customers") {
  static rules = Rules.of<typeof Customers>()(this, ({ on }) => [
    on(Cancel)
      .when(({ state }) => state.value === 22)
      .cancel(Customers.timers.Delay),
    on(Restart)
      .when(({ state }) => state.value === 22)
      .restart(Customers.timers.Delay),
  ])
}
it("reserves dots for paths in state and placement tags", () => {
  // @ts-expect-error The literal would collide with the path of B inside A.
  expect(() => State.Atomic<Customers>()("A.B")).toThrow("AuthoredTagsMustNotContainDot")
  // @ts-expect-error A placement contributes a single path segment too.
  expect(() => SearchField.as<Customers>()("A.B")).toThrow("AuthoredTagsMustNotContainDot")
  const dynamic: string = "A.B"
  expect(() => State.DeepHistory()(dynamic)).toThrow("AuthoredTagsMustNotContainDot")
})
const value = Query.gen(function* () {
  return (yield* Customers).value
})
const selected = Query.map(Query.option(Customers), (s) => (Option.isSome(s) ? s.value.value : -1))
const key = Query.map(Query.each(Customers.activities.Jobs), (rows) => Number(Object.keys(rows)[0]))

const InviteDialog = Component.make(() => {
  class InviteDialog extends State.Parallel<InviteDialog>()("InviteDialog", {
    result: zero,
    strict: zero,
    optional: zero,
    job: zero,
    outside: zero,
    heard: zero,
  }) {
    static states = States.make(() => [Customers, Footer])
    static rules = Rules.of<typeof InviteDialog>()(this, ({ on }) => [
      on(Edit).update(Customers, () => ({ value: 22 })),
      on(Customers.activities.Search.Done).update(InviteDialog, ({ event }) => ({ result: event.value })),
      on(Inspect).update(InviteDialog, Query.all({ strict: value, optional: selected, job: key })),
    ])
  }
  class Footer extends State.Atomic<Footer>()("Footer") {}
  return InviteDialog
})
class Invite extends InviteDialog.as<Invite>()("Invite") {
  static rules = Rules.of<typeof Page>()(this, ({ on }) => [
    on(Customers.activities.Search.Done).update(Invite, ({ event }) =>
      Query.map(value, (outside) => ({ outside, heard: event.value })),
    ),
  ])
}
class Page extends State.Parallel<Page>()("Page") {
  static states = States.make(() => [Customers, Invite])
}
const accepts = [Edit, Inspect, Cancel, Restart] as const
const timers = { Delay: 100 }

it("uses the page for host rules, selections and simulator injections, and the dialog for its own rules", () => {
  const page = Statechart.make(Page, { accepts })
  const program = check(page)
  const start = Effect.runSync(Simulator.make(page, { timers }))
  const edited = ok(start.send(Edit.make({})))
  const inspected = ok(edited.send(Inspect.make({})))
  expect(get(inspected.snapshot.at(Invite))).toMatchObject({ strict: 22, optional: 22, job: 22 })
  expect(get(page.select(selected).evaluate(inspected.snapshot))).toBe(11)
  expect(get(page.select(key).evaluate(inspected.snapshot))).toBe(11)
  const direct = ok(inspected.resolve(Customers.activities.Search, 101))
  expect(get(direct.snapshot.at(Invite))).toMatchObject({ result: 0, outside: 11, heard: 101 })
  const own = ok(direct.resolve(Invite.Customers.activities.Search, 202))
  expect(get(own.snapshot.at(Invite))).toMatchObject({ result: 202, outside: 11, heard: 101 })
  const stopped = ok(own.send(Cancel.make({})))
  expect(stopped.snapshot.timers).toEqual([start.snapshot.timers[0]])
  const resumed = ok(stopped.send(Restart.make({})))
  expect(resumed.snapshot.timers).toMatchObject([
    { mount: program.locate(Customers.timers.Delay), ref: start.snapshot.timers[0]!.ref },
    { mount: program.locate(Invite.Customers.timers.Delay), revision: resumed.snapshot.seq },
  ])
  expect(ok(resumed.fireTimer(Customers.timers.Delay)).snapshot.timers).toEqual([
    resumed.snapshot.timers[1],
  ])
})

it("accepts a dialog's listeners, controls and reads even when the page's field cannot be active", () => {
  class Invite extends InviteDialog.as<Invite>()("Invite") {}
  class Page extends State.Compound<Page>()("Page") {
    static states = States.make(() => [Customers, Invite])
    static rules = Rules.of<typeof Page>()(this, ({ on }) => [on(Show, Invite)])
  }
  const page = Statechart.make(Page, { accepts: [...accepts, Show] })
  const start = Effect.runSync(Simulator.make(page, { timers }))
  const open = ok(start.send(Show.make({})))
  const edited = ok(open.send(Edit.make({})))
  const inspected = ok(edited.send(Inspect.make({})))
  expect(get(page.select(selected).evaluate(inspected.snapshot))).toBe(-1)
  expect(get(inspected.snapshot.at(Invite))).toMatchObject({ strict: 22, optional: 22, job: 22 })
  const direct = ok(inspected.resolve(Customers.activities.Search, 101))
  expect(get(direct.snapshot.at(Invite)).result).toBe(0)
  const own = ok(direct.resolve(Invite.Customers.activities.Search, 202))
  expect(get(own.snapshot.at(Invite)).result).toBe(202)
  const stopped = ok(own.send(Cancel.make({})))
  expect(stopped.snapshot.timers).toEqual([])
  expect(ok(stopped.send(Restart.make({}))).snapshot.timers).toHaveLength(1)
})

for (const first of [true, false]) {
  it("keeps all three fields separate with the inner dialog " + (first ? "first" : "last"), () => {
    const Panel = Component.make(() => {
      class Panel extends State.Parallel<Panel>()("Panel") {
        static states = States.make(() => [Dialog, Customers])
      }
      class Reversed extends State.Parallel<Reversed>()("Reversed") {
        static states = States.make(() => [Customers, Dialog])
      }
      class Dialog extends InviteDialog.as<Dialog>()("Dialog") {
        static rules = Rules.of<typeof Panel>()(this, ({ on }) => [
          on(Customers.activities.Search.Done).update(Dialog, ({ event }) =>
            Query.map(value, (outside) => ({ outside, heard: event.value })),
          ),
        ])
      }
      return first ? Panel : Reversed
    })
    class Sidebar extends Panel.as<Sidebar>()("Sidebar") {}
    class Host extends State.Parallel<Host>()("Host") {
      static states = first
        ? States.make(() => [Sidebar, Customers])
        : States.make(() => [Customers, Sidebar])
    }
    const chart = Statechart.make(Host, {
      accepts,
      input: Schema.Void,
      init: () => [new Sidebar.Customers({ value: 33 })],
    })
    const start = Effect.runSync(Simulator.make(chart, { timers, input: undefined }))
    const edited = ok(start.send(Edit.make({})))
    const inspected = ok(edited.send(Inspect.make({})))
    const direct = ok(inspected.resolve(Customers.activities.Search, 101))
    expect(get(direct.snapshot.at(Sidebar.Dialog))).toMatchObject({
      result: 0,
      strict: 22,
      optional: 22,
      job: 22,
      heard: 0,
    })
    const outer = ok(direct.resolve(Sidebar.Customers.activities.Search, 303))
    expect(get(outer.snapshot.at(Sidebar.Dialog))).toMatchObject({ result: 0, heard: 303, outside: 33 })
    const inner = ok(outer.resolve(Sidebar.Dialog.Customers.activities.Search, 202))
    expect(get(inner.snapshot.at(Sidebar.Dialog))).toMatchObject({ result: 202, heard: 303, outside: 33 })
    const stopped = ok(inner.send(Cancel.make({})))
    const program = check(chart)
    expect(stopped.snapshot.timers.map((t) => t.mount).sort((a, b) => a - b)).toEqual(
      [Customers.timers.Delay, Sidebar.Customers.timers.Delay]
        .map((site) => program.locate(site))
        .sort((a, b) => a - b),
    )
  })
}

it("uses the dialog's field in structural guards, family proofs and both match arms", () => {
  const Dialog = Component.make(() => {
    class Dialog extends State.Compound<Dialog>()("Dialog", { seen: zero }) {
      static states = States.make(() => [Customers, Hidden])
      static rules = Rules.of<typeof Dialog>()(this, ({ on }) => [
        on(Hide, Hidden).when(Guard.active(Customers)),
        on(Show, Customers, () => ({ value: 22 })).when(Guard.inactive(Customers)),
        on(Inspect, ({ match }) =>
          match
            .when(
              Guard.and(
                Guard.active(Customers),
                Query.map(key, (k) => k === 22),
              ),
              (then) =>
                then.update(
                  Dialog,
                  Query.map(value, (seen) => ({ seen })),
                ),
            )
            .orElse((then) =>
              then.update(
                Dialog,
                Query.map(selected, (seen) => ({ seen })),
              ),
            ),
        ),
      ])
    }
    class Hidden extends State.Atomic<Hidden>()("Hidden") {}
    return Dialog
  })
  class Invite extends Dialog.as<Invite>()("Invite") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Customers, Invite])
  }
  const chart = Statechart.make(Page, { accepts: [Hide, Show, Inspect] })
  const start = Effect.runSync(Simulator.make(chart, { timers }))
  const hidden = ok(start.send(Hide.make({})))
  expect(get(ok(hidden.send(Inspect.make({}))).snapshot.at(Invite)).seen).toBe(-1)
  const visible = ok(hidden.send(Show.make({})))
  expect(get(ok(visible.send(Inspect.make({}))).snapshot.at(Invite)).seen).toBe(22)
})

it("reads the same local field for every target of a transition", () => {
  const Dialog = Component.make(() => {
    const rules = Rules.of<typeof Dialog>()
    class Dialog extends State.Parallel<Dialog>()("Dialog") {
      static states = States.make(() => [Customers, View])
      static rules = rules(this, ({ on }) => [on(Edit).update(Customers, () => ({ value: 22 }))])
    }
    class View extends State.Compound<View>()("View") {
      static states = States.make(() => [Idle, Pair])
      static rules = rules(this, ({ on }) => [
        on(
          Show,
          [Left, Right],
          [
            [Left, Query.map(value, (seen) => ({ seen }))],
            [Right, () => Query.map(selected, (seen) => ({ seen }))],
          ],
        ),
      ])
    }
    class Idle extends State.Atomic<Idle>()("Idle") {}
    class Pair extends State.Parallel<Pair>()("Pair") {
      static states = States.make(() => [Left, Right])
    }
    class Left extends State.Atomic<Left>()("Left", { seen: Schema.Int }) {}
    class Right extends State.Atomic<Right>()("Right", { seen: Schema.Int }) {}
    return Dialog
  })
  class Invite extends Dialog.as<Invite>()("Invite") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Customers, Invite])
  }
  const chart = Statechart.make(Page, { accepts: [Edit, Show] })
  const start = Effect.runSync(Simulator.make(chart, { timers }))
  const shown = ok(ok(start.send(Edit.make({}))).send(Show.make({})))
  expect(get(shown.snapshot.at(Invite.View.Pair.Left)).seen).toBe(22)
  expect(get(shown.snapshot.at(Invite.View.Pair.Right)).seen).toBe(22)
})

it("matches its own terminal child and catches only its own defects", () => {
  const Field = Component.make(() => {
    class Field extends State.Compound<Field>()("Field") {
      static states = States.make(() => [Looking, Finished])
    }
    class Looking extends State.Atomic<Looking>()("Looking") {
      static rules = Rules.of<typeof Field>()(this, ({ invoke, on }) => [
        invoke(Search),
        on(Search.Done, Finished, ({ event }) => event.value),
      ])
    }
    class Finished extends State.Done<Finished>()("Finished", Schema.Int) {}
    return Field
  })
  class Customers extends Field.as<Customers>()("Customers") {
    static Defect = State.defect(this)
  }
  const Dialog = Component.make(() => {
    class Dialog extends State.Compound<Dialog>()("Dialog", { seen: zero }) {
      static states = States.make(() => [Customers])
      static rules = Rules.of<typeof Dialog>()(this, ({ on }) => [
        on(State.done(Customers), ({ match }) =>
          match
            .when(Customers.Finished, (then) => then.update(Dialog, ({ event }) => ({ seen: event.value })))
            .orElse((then) => then.update(Dialog, () => ({ seen: -1 }))),
        ),
        on(Customers.Defect).update(Dialog, () => ({ seen: -2 })),
      ])
    }
    return Dialog
  })
  class Invite extends Dialog.as<Invite>()("Invite") {}
  class Page extends State.Parallel<Page>()("Page", { seen: zero }) {
    static states = States.make(() => [Customers, Invite])
    static rules = Rules.of<typeof Page>()(this, ({ on }) => [
      on(State.done(Customers)).update(Page, ({ event }) => ({ seen: event.value })),
      on(Customers.Defect).update(Page, () => ({ seen: -2 })),
    ])
  }
  class Missing extends State.Parallel<Missing>()("Missing") {
    static states = States.make(() => [Customers, Invite])
  }
  expect(() => {
    // @ts-expect-error The listener in Invite does not cover the page's field.
    Statechart.make(Missing)
  }).toThrow(/StateCompletionNeedsHandler/)
  const start = Effect.runSync(Simulator.make(Statechart.make(Page)))
  const direct = Customers.Looking.activities.Search
  const local = Invite.Customers.Looking.activities.Search
  const seen = (s: { snapshot: Snapshot.Frame }) => [
    get(s.snapshot.at(Page)).seen,
    get(s.snapshot.at(Invite)).seen,
  ]
  expect(seen(ok(start.resolve(direct, 11)))).toEqual([11, 0])
  expect(seen(ok(start.resolve(local, 22)))).toEqual([0, 22])
  expect(seen(ok(start.reject(direct, Cause.die("outside"))))).toEqual([-2, 0])
  expect(seen(ok(start.reject(local, Cause.die("inside"))))).toEqual([0, -2])
})

for (const first of [true, false]) {
  it.live("subscribes only to Main's clock with the backup " + (first ? "first" : "last"), () =>
    Effect.gen(function* () {
      const Pair = Component.make(() => {
        const rules = Rules.of<typeof Pair>()
        class Pair extends State.Parallel<Pair>()("Pair", { own: zero, host: zero }) {
          static states = first ? States.make(() => [Backup, Main]) : States.make(() => [Main, Backup])
          static rules = rules(this, ({ on }) => [
            on(Main.children.Clock.emits.Ping).update(Pair, ({ event }) => ({ own: event.value })),
          ])
        }
        class Backup extends State.Atomic<Backup>()("Backup") {
          static rules = Rules.of<typeof Backup>()(this, ({ spawn }) => [spawn(Main.children.Clock)])
        }
        return Pair
      })
      class Both extends Pair.as<Both>()("Both") {
        static rules = Rules.of<typeof Host>()(this, ({ on }) => [
          on(Main.children.Clock.emits.Ping).update(Both, ({ event }) => ({ host: event.value })),
        ])
      }
      class Host extends State.Parallel<Host>()("Host") {
        static states = States.make(() => [Main, Both])
      }
      const chart = Statechart.make(Host)
      const p = check(chart)
      const subscriptions = (site: object) => p.mounts[p.locate(site)]!.subscriptions
      expect(subscriptions(Main.children.Clock)).toEqual(["Ping"])
      expect(subscriptions(Both.Backup.children.Clock)).toEqual([])
      expect(subscriptions(Both.Main.children.Clock)).toEqual(["Ping"])
      yield* clock.register()
      yield* chart.register()
      const client = (yield* chart.client)(Statechart.id("pair"))
      yield* client.start()
      yield* (yield* client.child(Main.children.Clock)).send.Tick({ value: 11 })
      yield* (yield* client.child(Both.Backup.children.Clock)).send.Tick({ value: 99 })
      yield* (yield* client.child(Both.Main.children.Clock)).send.Tick({ value: 22 })
      const frame = yield* client.snapshot.pipe(
        Effect.repeat({ until: (s) => s.seq >= 3, schedule: Schedule.spaced(10), times: 50 }),
      )
      expect(get(frame.at(Both))).toMatchObject({ own: 22, host: 11 })
    }).pipe(Effect.provide(StatechartEngine.layerMemory)),
  )
}

it("rejects a listener, a control and a family read that only the page could satisfy", () => {
  const Choice = Component.make(() => {
    const rules = Rules.of<typeof Choice>()
    class Choice extends State.Compound<Choice>()("Choice") {
      static states = States.make(() => [Customers, Hidden])
      static rules = rules(this, ({ on }) => [on(Inspect).when(Query.map(key, (k) => k > 0))])
    }
    class Hidden extends State.Atomic<Hidden>()("Hidden") {
      static rules = rules(this, ({ on }) => [
        on(Customers.activities.Search.Done),
        on(Cancel).cancel(Customers.timers.Delay),
      ])
    }
    return Choice
  })
  class Invite extends Choice.as<Invite>()("Invite") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Customers, Invite])
  }
  expect(() => {
    // @ts-expect-error The dialog's family can be absent even when the page's is mounted.
    Statechart.make(Page)
  }).toThrow(
    expect.objectContaining({
      context: expect.arrayContaining([
        expect.objectContaining({ _tag: "ListenerCannotBeActive", path: "Invite.Hidden" }),
        expect.objectContaining({ _tag: "ActionRequiresAncestorMount", path: "Invite.Hidden" }),
        expect.objectContaining({ _tag: "StrictReadMustBeProvablyActive", path: "Invite" }),
      ]),
    }),
  )
})

it("reports guards against a mandatory local field even with an inactive page field", () => {
  const Dialog = Component.make(() => {
    class Dialog extends State.Compound<Dialog>()("Dialog") {
      static states = States.make(() => [Customers])
      static rules = Rules.of<typeof Dialog>()(this, ({ on }) => [
        // @ts-expect-error This field is mandatory inside Dialog.
        on(Show).when(Guard.active(Customers)),
        // @ts-expect-error Its absence is impossible.
        on(Hide).when(Guard.inactive(Customers)),
      ])
    }
    return Dialog
  })
  class Invite extends Dialog.as<Invite>()("Invite") {}
  class Page extends State.Compound<Page>()("Page") {
    static states = States.make(() => [Customers, Invite])
  }
  expect(() => {
    Statechart.make(Page)
  }).toThrow(
    expect.objectContaining({
      context: expect.arrayContaining([
        expect.objectContaining({ _tag: "ActiveGuardIsVacuous", detail: "Invite.Customers" }),
        expect.objectContaining({ _tag: "InactiveGuardIsImpossible", detail: "Invite.Customers" }),
      ]),
    }),
  )
})
