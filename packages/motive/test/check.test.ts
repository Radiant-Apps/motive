import type { RecordEdge } from "../src/Rules.js"
import { assemble } from "../src/Statechart.js"
import { expect, it } from "@effect/vitest"
import { Effect, Schema, SchemaGetter } from "effect"
import {
  Activity,
  Guard,
  HistoryDefault,
  Resource,
  Query,
  Rules,
  State,
  Statechart,
  States,
  Timer,
  check,
  issues,
} from "@radiantops/motive"
import { TicketChart, Assigned, Working, Paused, Unassigned } from "../fixtures/Ticket.js"
import { desk, Legal, Editorial, Reviewing } from "../fixtures/Desk.js"

it("rejects impossible perspectives and keeps a satisfiable alternative without running a user Query", () => {
  expect(() => TicketChart.when(Guard.and(Guard.active(Assigned), Guard.active(Paused)))).toThrow(
    /impossible chart configuration/,
  )
  expect(() =>
    TicketChart.when(
      Guard.and(Guard.active(Working), Guard.inactive(Assigned), Guard.inactive(Unassigned)),
    ),
  ).toThrow(/ImpossiblePerspective/)
  expect(() => desk.when(Guard.and(Guard.active(Legal.Waiting), Guard.done(Reviewing)))).toThrow(
    /ImpossiblePerspective/,
  )
  expect(() =>
    desk.when(Guard.and(Guard.active(Legal.Waiting), Guard.active(Editorial.Waiting))),
  ).not.toThrow()
  const optional = Guard.or(
    Guard.active(Unassigned),
    Guard.and(Guard.active(Assigned), Guard.active(Paused)),
  )
  expect(() => TicketChart.when(optional)).not.toThrow()
  let calls = 0
  const suspended = Query.gen(function* () {
    calls++
    return (yield* Assigned).assignee === "a"
  })
  TicketChart.when(Guard.and(Guard.active(Assigned), suspended))
  expect(calls).toBe(0)
})

const Beat = Timer.relative("Beat")
const go = Rules.of<typeof Root>()
class Root extends State.Compound<Root>()("Root") {
  static states = States.make(() => [Left, Right])
  static rules = go(this, ({ arm, on }) => [arm(Beat), on(Beat.Done)])
}
class Left extends State.Atomic<Left>()("Left") {
  static rules = go(this, ({ on }) => [on(Beat.Done)])
}
class Right extends State.Atomic<Right>()("Right") {
  static rules = go(this, ({ on }) => [on(Beat.Done)])
}
it("reports preemption before handing out a chart to any engine", () => {
  expect(() => {
    Statechart.make(Root)
  }).toThrow(
    expect.objectContaining({
      _tag: "ListenerAlwaysPreempted",
      context: [expect.objectContaining({ _tag: "ListenerAlwaysPreempted", path: "" })],
    }),
  )
})

const tick = Rules.of<typeof Controller>()
class Controller extends State.Compound<Controller>()("Controller") {
  static states = States.make(() => [First, Second])
  static rules = tick(this, ({ arm }) => [arm(Beat)])
}
class First extends State.Atomic<First>()("First") {
  static rules = tick(this, ({ on }) => [on(Beat.Done)])
}
class Second extends State.Atomic<Second>()("Second") {
  static rules = tick(this, ({ on }) => [on(Beat.Done)])
}
it("a dynamically assembled graph can establish total timer coverage in two separate children", () => {
  const safe = assemble(Controller, [])
  expect(issues(safe)).toEqual([])
  expect(check(safe).mounts[0]?.name).toBe("Beat")
})

const use = Rules.of<typeof Miss>()
class Miss extends State.Compound<Miss>()("Miss") {
  static states = States.make(() => [Here, There])
}
class Here extends State.Atomic<Here>()("Here") {
  static rules = use(this, ({ arm, on }) => [arm(Beat), on(Beat.Done).when(() => true)])
}
class There extends State.Atomic<There>()("There") {
  static rules = use(this, ({ on }) => [on(Beat.Done)])
}
it("reports every independent assembly failure without crediting an arbitrary guard or an exclusive sibling", () => {
  expect(() => assemble(Miss, [])).toThrow(
    expect.objectContaining({
      context: [
        expect.objectContaining({ _tag: "ListenerCannotBeActive", path: "There", detail: "Beat.Done" }),
        expect.objectContaining({ _tag: "WorkOutcomeNeedsHandler", path: "Here", detail: "Beat.Done" }),
      ],
    }),
  )
})

const Begin = Schema.TaggedStruct("Begin", {})
it("keeps ordered duplicate handlers legal and reports shadowing only on request", () => {
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = Rules.of<typeof Waiting>()(this, ({ on, arm }) => [
      arm(Beat),
      on(Beat.Done).when(() => true),
      on(Beat.Done),
      on(Beat.Done),
      on(Begin, ({ match }) => match.when(() => false).orElse()),
    ])
  }
  const chart = Statechart.make(Waiting, { accepts: [Begin] })
  expect(issues(chart)).toEqual([])
  expect(issues(chart, { shadowedHandlers: true })).toEqual([
    { _tag: "ShadowedHandler", path: "", detail: "Beat.Done in rule 4 is already handled by rule 3" },
  ])
})

it("reports a shadowed match once for the whole rule", () => {
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = Rules.of<typeof Waiting>()(this, ({ on }) => [
      on(Begin),
      on(Begin, ({ match }) =>
        match
          .when(() => false)
          .when(() => true)
          .orElse(),
      ),
    ])
  }
  const chart = Statechart.make(Waiting, { accepts: [Begin] })
  expect(issues(chart, { shadowedHandlers: true })).toEqual([
    { _tag: "ShadowedHandler", path: "", detail: "Begin in rule 2 is already handled by rule 1" },
  ])
})

it("warns only about unconditional eventless self targets", () => {
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = Rules.of<typeof Idle>()(this, ({ always, on }) => [
      on(Begin, Idle),
      always(Idle).when(() => false),
      always(Idle),
    ])
  }
  const chart = Statechart.make(Idle, { accepts: [Begin] })
  expect(issues(chart)).toEqual([])
  expect(issues(chart, { unconditionalSelfLoops: true })).toEqual([
    {
      _tag: "UnconditionalSelfLoop",
      path: "",
      detail: "always targets Idle. Add a guard or wait for an event.",
    },
  ])
})

const choose = Rules.of<typeof Parent>()
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [Child, Elsewhere])
  static rules = choose(this, ({ on }) => [on(State.done(Child))])
}
class Child extends State.Compound<Child>()("Child") {
  static states = States.make(() => [Idle, Ready])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = choose(this, ({ on }) => [on(Begin, Ready), on(State.done(Child))])
}
class Ready extends State.Done<Ready>()("Ready") {}
class Elsewhere extends State.Atomic<Elsewhere>()("Elsewhere") {}
it("when judging a listener for completion, the producer must actually be settled", () => {
  expect(() => assemble(Parent, [Begin])).toThrow(/Child.Idle ListenerCannotBeActive/)
})

const Missing = Schema.TaggedStruct("Missing", { path: Schema.String })
class Broken extends Schema.TaggedClass<Broken, { readonly brand: unique symbol }>()("Broken", {
  message: Schema.String,
}) {}
const Store = Resource.make("Store", {
  key: Schema.String,
  resource: Schema.Int,
  acquisitionError: Missing,
})
const Open = Activity.make("Open", {
  input: Schema.Struct({ count: Store.Input }),
  error: Broken,
  success: Schema.Never,
})
const handle = Rules.of<typeof Service>()
class Service extends State.Atomic<Service>()("Service") {
  static rules = handle(this, ({ on, invoke, provide }) => [
    provide(Store),
    invoke(Open, () => ({ count: Store.acquire("k") })),
    on(Open.Error, ({ match }) => match.tag("Broken").tag(["Missing", "ResourceUnavailable"]).exhaustive()),
  ])
}
it("validates a class, an acquisition error and unavailability as one finite error domain", () => {
  expect(issues(Statechart.make(Service))).toEqual([])
})
const opaque = Schema.declare<Broken>((x) => x instanceof Broken)
const Decode = Activity.make("Decode", { success: opaque })
const invoke = Rules.of<typeof Client>()
class Client extends State.Atomic<Client>()("Client") {
  static rules = invoke(this, ({ on, invoke }) => [
    invoke(Decode),
    on(Decode.Done, ({ match }) => match.tag("Broken").exhaustive()),
  ])
}
it("refuses to certify an exhaustive decoded match solely from an opaque TypeScript declaration", () => {
  expect(() => check(Statechart.make(Client))).toThrow(/MatchMustBeExhaustive.*required literal/)
})

it("reports unsourced listeners only on request and never grants ingress", () => {
  const Request = Schema.TaggedStruct("Request", {})
  const Verified = Schema.TaggedStruct("Verified", {})
  const Cancel = Schema.TaggedStruct("Cancel", {})
  const rules = Rules.of<typeof Gate>()
  class Gate extends State.Atomic<Gate>()("Gate") {
    static rules = rules(this, ({ on }) => [
      on(Request).raise(Verified).emit(Cancel),
      on(Verified),
      on(Cancel),
    ])
  }
  const closed = Statechart.make(Gate)
  expect(closed.accepts).toEqual([])
  expect(issues(closed)).toEqual([])
  const options = { unsourcedListeners: true }
  expect(issues(closed, options).map((i) => i.detail)).toEqual(["Request", "Cancel"])
  const partial = Statechart.make(Gate, { accepts: [Request] })
  expect(partial.accepts).toEqual([Request])
  expect(() => check(partial, options)).toThrow(/ListenerMustHaveSource.*Cancel/)
  const promised = Statechart.contract({
    name: "Gate",
    output: Schema.Never,
    error: Schema.Never,
    emits: [Cancel],
  }).make(Gate)
  expect(promised.accepts).toEqual([])
  const close: unknown = Statechart.make
  if (typeof close !== "function") throw Error("Missing statechart factory")
  expect(() => close(Gate, { accepts: [Request, Schema.TaggedStruct("Cancel", {})] })).toThrow(
    /AcceptedEventMustBelongToChart.*Cancel/,
  )
  const chart = Statechart.make(Gate, { accepts: [Request, Cancel] })
  expect(chart.accepts).toEqual([Request, Cancel])
  expect(issues(chart, { unsourcedListeners: true })).toEqual([])
})
it("credits a mounted Activity send and a private raise while keeping ingress closed", () => {
  const Tick = Schema.TaggedStruct("Tick", {})
  const Ready = Schema.TaggedStruct("Ready", {})
  const Watch = Activity.make("Watch", { success: Schema.Never, sends: [Tick] })
  const rules = Rules.of<typeof Private>()
  class Private extends State.Atomic<Private>()("Private") {
    static rules = rules(this, ({ on, invoke }) => [invoke(Watch), on(Tick).raise(Ready), on(Ready)])
  }
  const chart = Statechart.make(Private)
  expect(chart.accepts).toEqual([])
  expect(issues(chart, { unsourcedListeners: true })).toEqual([])
})

it("keeps one guard across action links, even through dynamic declarations", () => {
  class Bad extends State.Atomic<Bad>()("Bad") {
    static rules = Rules.of<typeof Bad>()(this, ({ on }) => [
      on(Begin)
        .when(() => true)
        .emit(Begin)
        // @ts-expect-error An intervening action cannot reopen the guard.
        .when(() => false),
    ])
  }
  expect(() => assemble(Bad, [])).toThrow("GuardMayAppearOnce")
})

it("cannot guard the fallback that covers a required Activity error", () => {
  const Job = Activity.make("Job", { success: Schema.Never, error: Schema.String })
  class Done extends State.Done<Done>()("Done") {}
  class Running extends State.Compound<Running>()("Running") {
    static states = States.make(() => [Waiting, Done])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = Rules.of<typeof Running>()(this, ({ invoke, on }) => [
      invoke(Job),
      on(Job.Error, ({ match }) =>
        match
          .when(
            () => false,
            (then) => then(Done),
          )
          // @ts-expect-error A fallback cannot decline the only remaining outcome.
          .orElse((then) => then(Done).when(() => false)),
      ),
    ])
  }
  expect(() => assemble(Running, [])).toThrow("GuardNotAllowed")
})

it("rejects action guards in every kind of match and on entry and exit", () => {
  class Done extends State.Done<Done>()("Done") {}
  for (const kind of ["when", "tag", "always", "entry", "exit"] as const) {
    class Choice extends State.Compound<Choice>()("Choice") {
      static states = States.make(() => [Waiting, Done])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = Rules.of<typeof Choice>()(this, ({ on, always, entry, exit }) => {
        switch (kind) {
          case "when":
            return [
              on(Begin, ({ match }) =>
                match
                  .when(
                    () => true,
                    // @ts-expect-error match.when supplies the only guard.
                    (then) => then(Done).when(() => true),
                  )
                  .orElse(),
              ),
            ]
          case "tag":
            return [
              on(Begin, ({ match }) =>
                match
                  .tag("Begin", (then) =>
                    then(Done)
                      .emit(Begin)
                      // @ts-expect-error An emit cannot reopen a tagged branch for guards.
                      .when(() => true),
                  )
                  .exhaustive(),
              ),
            ]
          case "always":
            return [
              always(({ match }) =>
                match
                  .when(
                    () => false,
                    (then) => then(Done),
                  )
                  // @ts-expect-error Eventless fallbacks also take a target without a guard.
                  .orElse((then) => then(Done).when(() => false)),
              ),
            ]
          case "entry":
            return [
              entry()
                // @ts-expect-error Entry actions are unconditional.
                .when(() => true)
                .emit(Begin),
            ]
          case "exit":
            return [
              exit()
                .emit(Begin)
                // @ts-expect-error Exit actions stay unconditional after other actions.
                .when(() => true),
            ]
        }
      })
    }
    expect(() => assemble(Choice, [])).toThrow("GuardNotAllowed")
  }
})

it("validates handwritten choices even without tags", () => {
  const arm = (changes: Partial<RecordEdge> = {}): RecordEdge => ({
    trigger: Begin,
    actions: [],
    branches: [],
    patterns: [],
    guarded: false,
    reentry: false,
    ...changes,
  })
  function close(...branches: RecordEdge[]) {
    class Choice extends State.Atomic<Choice>()("Choice") {
      static rules = { source: this, build: () => [arm({ branches })] }
    }
    return assemble(Choice, [])
  }
  const guarded = arm({ condition: () => false })
  const fallback = arm()
  expect(() => close(guarded, fallback)).not.toThrow()
  expect(() => close(guarded, guarded)).toThrow("BranchesMustBeTotal")
  expect(() => close(fallback, guarded)).toThrow("BranchesMustBeTotal")
  expect(() => close(guarded, fallback, fallback)).toThrow("BranchesMustBeTotal")
  expect(() => close(arm({ ...guarded, labels: ["Begin"] }), fallback)).toThrow("GuardNotAllowed")
})

it("rejects work hidden before an escalation and repeated exact defect listeners", () => {
  const Job = Activity.make("Job", { success: Schema.Never })
  class Escaping extends State.Atomic<Escaping>()("Escaping") {
    static rules = Rules.of<typeof Escaping>()(this, ({ on, invoke }) => [
      invoke(Job),
      // @ts-expect-error Escalation must be the only action.
      on(Job.Defect).emit(Begin).escalate(),
    ])
  }
  expect(() => assemble(Escaping, [])).toThrow("EscalationRequiresCause")
  const Jobs = Job.each("Jobs")
  class Repeated extends State.Atomic<Repeated>()("Repeated") {
    static rules = Rules.of<typeof Repeated>()(this, ({ on, invoke }) => [
      invoke(Job),
      invoke(Jobs, () => ["one"]),
      on(Job.Defect),
      on(Job.Defect),
      on(Jobs.MemberDefect),
      on(Jobs.MemberDefect),
    ])
  }
  expect(() => assemble(Repeated, [])).toThrow(
    /DuplicateDefectListener.*Job\.Defect.*DuplicateDefectListener.*Jobs\.MemberDefect/,
  )
})

it("requires a family owner for strict reads and a known mount for optional reads", () => {
  const Jobs = Activity.make("Job", { success: Schema.Never }).each("Jobs")
  const Foreign = Timer.relative("Foreign").each("Elsewhere")
  class Team extends State.Compound<Team>()("Team") {
    static states = States.make(() => [Busy, Free])
  }
  class Busy extends State.Atomic<Busy>()("Busy") {
    static rules = Rules.of<typeof Team>()(this, ({ invoke }) => [invoke(Jobs, () => ["a"])])
  }
  class Free extends State.Atomic<Free>()("Free") {}
  const chart = Statechart.make(Team)
  const roster = Query.gen(function* () {
    return yield* Jobs
  })
  chart.at(Busy).select(roster)
  chart.when(Guard.active(Busy)).select(Query.each(Jobs))
  const activeJobs = Query.map(roster, (rows) => "a" in rows)
  chart.when(Guard.and(Guard.active(Busy), activeJobs)).select(roster)
  expect(chart.select(Query.optionEach(Jobs))).toBeDefined()
  function invalidReads() {
    // @ts-expect-error The Query runs before Busy is proven.
    chart.when(Guard.and(activeJobs, Guard.active(Busy))).select(roster)
    // @ts-expect-error Team can be Free.
    chart.select(Query.each(Jobs))
    // @ts-expect-error The iterator must retain the same strict requirement.
    chart.at(Free).select(roster)
    // @ts-expect-error An optional read still needs a family in the chart.
    chart.select(Query.option(Foreign))
    class Wrong extends State.Compound<Wrong>()("Wrong") {
      static states = States.make(() => [Busy, Free])
      static rules = Rules.of<typeof Wrong>()(this, ({ on }) => [
        on(Begin).when(Query.map(roster, () => true)),
      ])
    }
    // @ts-expect-error A guard at Wrong has no proof of Busy.
    Statechart.make(Wrong)
  }
  expect(invalidReads).toBeDefined()
})

it("checks visible family reads in guard order without evaluating Query callbacks", () => {
  const jobs = Timer.relative("Job").each("Jobs")
  let calls = 0
  const roster = Query.all({ jobs: Query.each(jobs) })
  const active = Query.zipWith(roster, Query.optionEach(jobs), () => {
    calls++
    return true
  })
  class Idle extends State.Atomic<Idle>()("Idle") {}
  class Busy extends State.Atomic<Busy>()("Busy") {
    static rules = Rules.of<typeof Busy>()(this, ({ arm }) => [arm(jobs, () => ["one"])])
  }
  class Completed extends State.Compound<Completed>()("Completed") {
    static states = States.make(() => [Finished])
  }
  class Finished extends State.Done<Finished>()("Finished") {}
  for (const condition of [
    Guard.and(active, Guard.active(Busy)),
    Guard.and(Guard.or(Guard.active(Busy), Guard.active(Idle)), active),
    Guard.and(Guard.not(Guard.done(Completed)), active),
  ]) {
    class Team extends State.Compound<Team>()("Team") {
      static states = States.make(() => [Busy, Idle, Completed])
      static rules = Rules.of<typeof Team>()(this, ({ on }) => [
        on(Begin).when(condition),
        on(State.done(Completed)),
      ])
    }
    expect(() => assemble(Team, [])).toThrow(/StrictReadMustBeProvablyActive.*Jobs/)
  }
  expect(calls).toBe(0)
})

it("checks the full fallback path when a chart closes without entering history", () => {
  class Book extends State.Compound<Book>()("Book") {
    static states = States.make(() => [Closed, Open, Last])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {}
  class Open extends State.Compound<Open>()("Open", { page: Schema.Int }) {
    static states = States.make(() => [Text])
  }
  class Text extends State.Atomic<Text>()("Text") {}
  class Last extends State.DeepHistory()("Last") {
    static default = HistoryDefault.make(this, () => Text)
  }
  expect(() => assemble(Book, [])).toThrow(/HistoryFallbackNeedsProducer.*Open/)
})

it("constructs defaultable profiles once and checks their wire encoding before birth", () => {
  let count = 0
  const settings = Schema.Struct({
    limit: Schema.Int.pipe(Schema.withConstructorDefault(Effect.sync(() => ++count))),
  })
  const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.Int, profile: settings })
  const Name = Resource.make("Name", {
    key: Schema.String,
    resource: Schema.Int,
    profile: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("east"))),
  })
  class Host extends State.Atomic<Host>()("Host") {
    static rules = Rules.of<typeof Host>()(this, ({ provide }) => [provide(Pool), provide(Name)])
  }
  const chart = Statechart.make(Host)
  expect(check(chart).mounts.map((m) => m.options.profile)).toEqual([{ limit: 1 }, "east"])
  expect(count).toBe(1)
  const Broken = Resource.make("Broken", {
    key: Schema.String,
    resource: Schema.Int,
    profile: Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((value: string) => value),
        encode: SchemaGetter.forbidden(() => "sensitive"),
      }),
    ),
  })
  class Invalid extends State.Atomic<Invalid>()("Invalid") {
    static rules = Rules.of<typeof Invalid>()(this, ({ provide }) => [
      provide(Broken, { profile: "private" }),
    ])
  }
  expect(() => assemble(Invalid, [])).toThrow("InvalidResourceProviderProfile (Broken)")
})
