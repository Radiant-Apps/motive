import { expect, it } from "vitest"
import { Effect, Schema } from "effect"
import {
  Activity,
  Component,
  check,
  Guard,
  HistoryDefault,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { compile, Identity, type Program, ruleDigest } from "@radiantops/motive/driver"

const Go = Schema.TaggedStruct("Go", {})
const Stay = Schema.TaggedStruct("Stay", {})
const Told = Schema.TaggedStruct("Told", {})

interface Edit {
  readonly target?: "Right"
  readonly tells?: boolean
  readonly guard?: "Right"
  readonly count?: () => number
}
function digest({ target, tells, guard, count = () => 1 }: Edit) {
  const rules = Rules.of<typeof Road>()
  class Road extends State.Compound<Road>()("Road", {
    n: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Start, Left, Right])
    static rules = rules(this, ({ on }) => [
      on(Stay, ({ match }) =>
        (guard
          ? match.when(Guard.active(Right), (then) => then())
          : match.when(Guard.active(Left), (then) => then())
        ).orElse((then) => then().update(Road, () => ({ n: count() }))),
      ),
    ])
  }
  class Start extends State.Atomic<Start>()("Start") {
    static rules = rules(this, ({ on }) => [
      target ? on(Go, Right) : tells ? on(Go, Left).emit(Told) : on(Go, Left),
    ])
  }
  class Left extends State.Atomic<Left>()("Left") {}
  class Right extends State.Atomic<Right>()("Right") {}
  return ruleDigest(compile(Statechart.make(Road, { accepts: [Go, Stay] })))
}
function ordered(swapped: boolean) {
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = swapped ? States.make(() => [Two, One]) : States.make(() => [One, Two])
  }
  class One extends State.Atomic<One>()("One") {}
  class Two extends State.Atomic<Two>()("Two") {}
  return ruleDigest(compile(Statechart.make(Pair)))
}

it("a rule digest follows the rules and not the code inside them", () => {
  const same = digest({})
  expect(digest({})).toBe(same)
  expect(digest({ count: () => 2 })).toBe(same)
  const edits = [digest({ target: "Right" }), digest({ tells: true }), digest({ guard: "Right" })]
  expect(new Set([same, ...edits]).size).toBe(4)
  // Two states that trade places trade their numbers too.
  expect(ordered(true)).not.toBe(ordered(false))
})

// An inspection names each of these, so a saved step must not take them from another chart.
const named = [
  "a supplier",
  "a producer for an event",
  "a producer for a default",
  "the input of work",
  "the retry of work",
  "the input of a retry",
  "the owner of work",
  "the slot of work",
  "the pool of a child's slot",
  "a limit on the pool of a child",
] as const
const free = [
  "the text of a function",
  "a schema",
  "the resource in a schema",
  "a stable ID",
  "the capacity of a resource",
  "the version of a retry",
] as const
const Size = Schema.Struct({ size: Schema.optionalKey(Schema.Int) })
const pool = <const Tag extends string>(tag: Tag) =>
  Resource.make(tag, { key: Schema.String, resource: Schema.String })
// Their types have no names, so that a chart below can take either.
const [Pool, Shelf] = [pool<string>("Pool"), pool<string>("Shelf")]
const [Near, Far] = [Pool.slot("Near"), Pool.slot("Far")]
const Second = Pool.as("Second")
const Prefix = Schema.Struct({ prefix: Schema.String })
const Files = pool("Files").attenuate({
  scope: Prefix,
  allows: ({ scope, claim }) => claim.key.startsWith(scope.prefix),
  narrows: ({ parent, child }) => child.prefix.startsWith(parent.prefix),
})
const Clerk = Statechart.contract({
  name: "Clerk",
  resources: [Files.Input],
  slots: [{ slot: Near, resources: [Pool.Input] }],
  output: Schema.Never,
  error: Schema.Never,
})
const Tick = Timer.relative("Tick")

function desk(edit?: (typeof named)[number] | (typeof free)[number]) {
  const Source = edit === "the resource in a schema" ? Shelf : Files
  const Lend = Activity.make("Lend", {
    input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait), extra: Schema.Array(Source.Input) }),
    success: Schema.Void,
  })
  const Write = Activity.make("Write", { input: Size, success: Schema.Void, error: Schema.String })
  const Again = Retry.make(edit === "the retry of work" ? "Later" : "Again", {
    input: Size,
    version: edit === "the version of a retry" ? "2" : "1",
  })
  const Told = Schema.TaggedStruct("Told", Size.fields)
  const size: Schema.Codec<number> = edit === "a schema" ? Schema.Finite : Schema.Int
  const rules = Rules.of<typeof Desk>()
  class Desk extends State.Compound<Desk>()("Desk") {
    static states = States.make(() => [Idle, Writing, Last])
    static rules = rules(this, ({ arm, invoke, on, provide, spawn }) => {
      const write = edit === "the input of work" ? invoke(Write, () => ({ size: 1 })) : invoke(Write)
      const clerk = spawn(Clerk).bind(Near, edit === "the pool of a child's slot" ? Second : Pool)
      return [
        clerk.attenuate(
          Files,
          edit === "a limit on the pool of a child" ? () => ({ prefix: "a/" }) : { prefix: "a/" },
        ),
        provide(Files),
        provide(Pool, { capacity: edit === "the capacity of a resource" ? 2 : 1 }),
        provide(Second),
        invoke(Lend, () => ({ permit: Pool.acquire("one"), extra: [] })).using(
          edit === "the slot of work" ? Far : Near,
        ),
        edit === "the input of a retry" ? write.retry(Again, () => ({ size: 1 })) : write.retry(Again),
        on([Lend.Done, Lend.Error, Write.Done, Write.Error, Tick.Done]),
        ...(edit === "the owner of work" ? [] : [arm(Tick)]),
      ]
    })
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static stableId = edit === "a stable ID" ? "waiting" : "idle"
    static rules = rules(this, ({ arm, on }) => [
      (edit === "a supplier" ? on(Go, Writing, () => ({ size: 1 })) : on(Go, Writing)).when(
        edit === "the text of a function" ? () => 1 + 1 === 2 : () => true,
      ),
      edit === "a producer for an event" ? on(Stay).emit(Told, () => ({ size: 1 })) : on(Stay).emit(Told),
      ...(edit === "the owner of work" ? [arm(Tick)] : []),
    ])
  }
  class Writing extends State.Atomic<Writing>()("Writing", { size: Schema.optionalKey(size) }) {}
  class Last extends State.DeepHistory()("Last") {
    static default =
      edit === "a producer for a default"
        ? HistoryDefault.make(
            this,
            () => Writing,
            () => ({ size: 1 }),
          )
        : HistoryDefault.make(this, () => Writing)
  }
  return ruleDigest(compile(Statechart.make(Desk, { accepts: [Go, Stay] })))
}

it.each(named)("a rule digest changes with %s", (edit) => {
  expect(desk(edit)).not.toBe(desk())
})

it.each(free)("a rule digest does not change with %s", (edit) => {
  expect(desk(edit)).toBe(desk())
})

// A rule can name these or work them out, and a reader must tell which.
const choices = [
  "the member",
  "the ref of a member",
  "a function for a member",
  "a Query for a member",
  "a function for a capacity",
  "a function for a limit",
  "the other pool of the same name",
  "the first states",
] as const
const Look = Activity.make("Look", { success: Schema.Never }).each("Looks")
const [Near1, Near2] = [Pool.as("Near"), Pool.as("Near")]
const Reader = Statechart.contract({
  name: "Reader",
  resources: [Files.Input],
  slots: [{ slot: Near, resources: [Pool.Input] }],
  output: Schema.Never,
  error: Schema.Never,
})

function shop(edit?: (typeof choices)[number]) {
  const rules = Rules.of<typeof Shop>()
  class Shop extends State.Compound<Shop>()("Shop") {
    static states = States.make(() => [Open])
    static rules = rules(this, ({ invoke, on, provide }) => {
      const look = invoke(Look, () => ["a", "b"])
      const pools = [provide(Files), provide(Near1), look] as const
      switch (edit) {
        case "the member":
          return [...pools, on(Go).cancel(Look, "b")]
        case "the ref of a member":
          return [...pools, on(Go).cancel(Look, { ref: "a" })]
        case "a function for a member":
          return [...pools, on(Go).cancel(Look, () => "a")]
        case "a Query for a member":
          return [...pools, on(Go).cancel(Look, Query.of("a"))]
        default:
          return [...pools, on(Go).cancel(Look, "a")]
      }
    })
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ provide, spawn }) => {
      const reader = spawn(Reader).bind(Near, edit === "the other pool of the same name" ? Near2 : Near1)
      const prefix = { prefix: "a/" }
      return [
        edit === "a function for a capacity"
          ? provide(Near2, { capacity: () => 1 })
          : provide(Near2, { capacity: 1 }),
        edit === "a function for a limit"
          ? reader.attenuate(Files, () => prefix)
          : reader.attenuate(Files, prefix),
      ]
    })
  }
  return ruleDigest(
    edit === "the first states"
      ? compile(Statechart.make(Shop, { accepts: [Go], input: Schema.Void, init: () => [new Shop()] }))
      : compile(Statechart.make(Shop, { accepts: [Go] })),
  )
}

it("a rule digest tells apart what a rule names and what it works out", () => {
  const digests = new Map([undefined, ...choices].map((edit) => [edit, shop(edit)]))
  // Both work it out, and a reader cannot see how.
  expect(digests.get("a Query for a member")).toBe(digests.get("a function for a member"))
  expect(new Set(digests.values()).size).toBe(choices.length)
})

const Lost = Schema.TaggedStruct("Lost", {})
const Torn = Schema.TaggedStruct("Torn", {})
const Try = Activity.make("Try", { success: Schema.Never, error: Schema.Union([Lost, Torn]) })
/** A chart with one of many rules, and how many there are. */
function single(at: number) {
  let count = 0
  const rules = Rules.of<typeof Top>()
  class Top extends State.Compound<Top>()("Top") {
    static states = States.make(() => [Pair, Off, Past, Recent])
    static rules = rules(this, ({ always, entry, exit, invoke, on }) => {
      const every = [
        on(Go),
        on(Stay),
        on([Go, Stay]),
        on(Go, Off),
        on(Go, Pair),
        on(Go, Pair).reenter(),
        on(Go, [LeftEnd, RightEnd]),
        on(Go, Past),
        on(Go, Recent),
        on(Go).emit(Stay),
        on(Go).raise(Stay),
        on(Go).emit(Stay).emit(Go),
        on(Go).emit(Go).emit(Stay),
        entry().emit(Stay),
        entry().emit(Go),
        exit().emit(Stay),
        exit().emit(Go),
        always(Off).when(() => true),
        on(Go).when(() => true),
        on(Go).when(Guard.active(Off)),
        on(Go).when(Guard.active(Pair)),
        on(Go).when(Guard.inactive(Off)),
        on(Go).when(Guard.done(Pair)),
        on(Go).when(Guard.done(Left)),
        on(Go).when(Guard.not(Guard.done(Pair))),
        on(Go).when(Guard.not(Guard.done(Left))),
        on(Go).when(Guard.and(Guard.done(Pair), Guard.active(Off))),
        on(Go).when(Guard.and(Guard.done(Left), Guard.active(Off))),
        on(Go).when(Guard.or(Guard.done(Pair), Guard.active(Off))),
        on(State.done(Pair)),
        on(State.done(Pair), ({ match }) => match.when([[Left, LeftEnd]], (then) => then(Off)).orElse()),
        on(State.done(Pair), ({ match }) => match.when([[Right, RightEnd]], (then) => then(Off)).orElse()),
        on(State.done(Pair), ({ match }) => match.when(() => true).orElse((then) => then(Off))),
        on(Try.Error, ({ match }) => match.tag("Lost").orElse((then) => then(Off))),
        on(Try.Error, ({ match }) => match.tag("Torn").orElse((then) => then(Off))),
      ]
      count = every.length
      return [every[at]!, on(Go), on(Stay), invoke(Try), on(Try.Error), on(State.done(Pair))]
    })
  }
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [LeftEnd])
  }
  class LeftEnd extends State.Done<LeftEnd>()("LeftEnd") {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [RightEnd])
  }
  class RightEnd extends State.Done<RightEnd>()("RightEnd") {}
  class Off extends State.Atomic<Off>()("Off") {}
  class Past extends State.DeepHistory()("Past") {
    static default = HistoryDefault.make(this, () => Off)
  }
  class Recent extends State.ShallowHistory()("Recent") {
    static default = HistoryDefault.make(this, () => Off)
  }
  return { digest: ruleDigest(compile(Statechart.make(Top, { accepts: [Go, Stay] }))), count }
}
it("every kind of rule has a digest of its own", () => {
  const { count } = single(0)
  const digests = Array.from({ length: count }, (_, i) => single(i).digest)
  // Two rules with one digest could be shown for each other.
  expect(new Set(digests).size).toBe(count)
})

// An author can write each of these lists in any order, and the machine does the same.
const lists = [
  "first states",
  "events",
  "targets",
  "suppliers",
  "tags",
  "outcomes",
  "slots of work",
  "slots of a child",
  "limits",
] as const
type List = (typeof lists)[number]
const Folders = pool("Folders").attenuate({
  scope: Prefix,
  allows: () => true,
  narrows: () => true,
})
const Halt = Schema.TaggedStruct("Halt", {})
const [Paper, Ink] = [pool("Paper"), pool("Ink")]
const [Front, Back, Side] = [Paper.slot("Front"), Paper.slot("Back"), Ink.slot("Side")]
const Copy = Activity.make("Copy", {
  input: Schema.Struct({ paper: Paper.Input, ink: Ink.Input }),
  success: Schema.Never,
  error: Schema.Union([Lost, Torn]),
})
const Printer = Statechart.contract({
  name: "Printer",
  resources: [Files.Input, Folders.Input],
  slots: [
    { slot: Front, resources: [Paper.Input] },
    { slot: Back, resources: [Paper.Input] },
  ],
  output: Schema.Never,
  error: Schema.Never,
})

function yard(reversed?: List) {
  // The types cannot see the order, so both charts have the same ones.
  const either = <const A extends readonly unknown[]>(list: List, items: A) =>
    list === reversed ? (items.toReversed() as readonly unknown[] as A) : items
  const rules = Rules.of<typeof Yard>()
  class Yard extends State.Compound<Yard>()("Yard") {
    static states = States.make(() => [Idle, Pair], {
      initial: () => either("first states", [LeftBusy, RightBusy]),
    })
    static rules = rules(this, ({ invoke, on, provide, spawn }) => {
      const copy = invoke(Copy, () => ({ paper: Paper.acquire("a"), ink: Ink.acquire("b") }))
      const printer = spawn(Printer)
      const bound =
        reversed === "slots of a child"
          ? printer.bind(Back, Paper).bind(Front, Paper)
          : printer.bind(Front, Paper).bind(Back, Paper)
      const prefix = { prefix: "a/" }
      return [
        provide(Paper),
        provide(Ink),
        provide(Files),
        provide(Folders),
        reversed === "slots of work" ? copy.using(Side).using(Front) : copy.using(Front).using(Side),
        on(Copy.Error, ({ match }) => match.tag(either("tags", ["Lost", "Torn"])).orElse()),
        reversed === "limits"
          ? bound.attenuate(Folders, prefix).attenuate(Files, prefix)
          : bound.attenuate(Files, prefix).attenuate(Folders, prefix),
      ]
    })
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ on }) => [
      on(either("events", [Go, Stay])),
      on(Go, either("targets", [LeftBusy, RightBusy])).when(() => true),
      on(
        Halt,
        [LeftBusy, RightBusy],
        either("suppliers", [
          [LeftBusy, () => ({ size: 1 })],
          [RightBusy, () => ({ size: 1 })],
        ]),
      ),
      on(Stay),
    ])
  }
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Left, Right])
    static rules = rules(this, ({ on }) => [
      on(State.done(Pair), ({ match }) =>
        match
          .when(
            either("outcomes", [
              [Left, LeftDone],
              [Right, RightDone],
            ]),
            (then) => then(Idle),
          )
          .orElse(),
      ),
    ])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [LeftIdle, LeftBusy, LeftDone, LeftLost])
  }
  class LeftIdle extends State.Atomic<LeftIdle>()("LeftIdle") {}
  class LeftBusy extends State.Atomic<LeftBusy>()("LeftBusy", Size.fields) {}
  class LeftDone extends State.Done<LeftDone>()("LeftDone") {}
  class LeftLost extends State.Done<LeftLost>()("LeftLost") {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [RightIdle, RightBusy, RightDone, RightLost])
  }
  class RightIdle extends State.Atomic<RightIdle>()("RightIdle") {}
  class RightBusy extends State.Atomic<RightBusy>()("RightBusy", Size.fields) {}
  class RightDone extends State.Done<RightDone>()("RightDone") {}
  class RightLost extends State.Done<RightLost>()("RightLost") {}
  const program = compile(Statechart.make(Yard, { accepts: [Go, Stay, Halt] }))
  return { rules: ruleDigest(program), manifest: program.manifest }
}

it.each(lists)("the order of the %s is not saved", (list) => {
  expect(yard(list)).toEqual(yard())
})

/** The same rule in a root of this name. */
function stage(tag: string) {
  class Root extends State.Atomic<Root>()(tag) {
    static rules = Rules.of<typeof Root>()(this, ({ on }) => [on(Go).emit(Stay)])
  }
  return ruleDigest(compile(Statechart.named(Statechart.make(Root, { accepts: [Go] }), "Stage")))
}
it("two roots under one chart name have different digests", () => {
  expect(stage("Production")).not.toBe(stage("Rehearsal"))
})

/** Work in the state Screen.Left.Inner. Left is a component or a plain state. */
function screen(left: "component" | "state", relays: "a relative event" | "a public event") {
  const Local = Component.make(({ namespace }) => {
    const local = namespace([Told])
    const event = relays === "a relative event" ? local.Told : Told
    const Relay = Activity.make("Relay", { success: Schema.Never, emits: [event] })
    class Channel extends State.Atomic<Channel>()("Channel") {
      static rules = Rules.of<typeof Channel>()(this, ({ invoke }) => [invoke(Relay)])
    }
    return Channel
  })
  const Holder = Component.make(() => {
    class Holder extends State.Compound<Holder>()("Holder") {
      static states = States.make(() => [Inner])
    }
    class Inner extends Local.as<Inner>()("Inner") {}
    return Holder
  })
  class Placed extends Holder.as<Placed>()("Left") {}
  class Inner extends Local.as<Inner>()("Inner") {}
  class Plain extends State.Compound<Plain>()("Left") {
    static states = States.make(() => [Inner])
  }
  class Around extends State.Compound<Around>()("Screen") {
    static states = States.make(() => [Placed])
  }
  class Without extends State.Compound<Without>()("Screen") {
    static states = States.make(() => [Plain])
  }
  const read = (program: Program) => ({
    paths: program.nodes.map((node) => node.path),
    emits: program.mounts[0]!.emits,
    rules: ruleDigest(program),
  })
  return left === "component"
    ? read(compile(Statechart.make(Around)))
    : read(compile(Statechart.make(Without)))
}
it("a component changes the digest only if it names an event of its work", () => {
  const [placed, plain] = [screen("component", "a relative event"), screen("state", "a relative event")]
  expect(placed.paths).toEqual(plain.paths)
  expect([placed.emits, plain.emits]).toEqual([["Left/Inner/Told"], ["Inner/Told"]])
  expect(placed.rules).not.toBe(plain.rules)
  // So an author can turn a state into a component and still read the older steps.
  expect(screen("component", "a public event")).toEqual(screen("state", "a public event"))
})

it("a digest does not depend on what another library adds to arrays", () => {
  const before = yard().rules
  Object.defineProperty(Array.prototype, "extra", { enumerable: true, configurable: true, value: () => 1 })
  try {
    expect(yard().rules).toBe(before)
  } finally {
    Reflect.deleteProperty(Array.prototype, "extra")
  }
})

const helperRules = Rules.of<typeof Helper>()
class Helper extends State.Compound<Helper>()("Helper") {
  static states = States.make(() => [Helping, Helped])
}
class Helping extends State.Atomic<Helping>()("Helping") {
  static rules = helperRules(this, ({ entry, on }) => [entry().emit(Told), on(Go, Helped)])
}
class Helped extends State.Done<Helped>()("Helped") {}
const helper = Statechart.make(Helper, { accepts: [Go] })
const helpers = helper.batch("Helpers")
const Slip = pool("Slip").pipe(Resource.eraseOnAcknowledged(Schema.String))
const Folder = Files.slot("Folder")
const Archive = Statechart.contract({
  name: "Archive",
  resources: [],
  slots: [
    { slot: Near, resources: [Pool.Input] },
    { slot: Folder, resources: [Files.Input] },
  ],
  output: Schema.Never,
  error: Schema.Never,
})
/** The kinds of work, triggers and actions that no chart above has. */
function post() {
  const rules = Rules.of<typeof Post>()
  class Post extends State.Compound<Post>()("Post") {
    static states = States.make(() => [Sorting, Past])
    static rules = rules(this, ({ arm, on, provide, spawn }) => [
      arm(Tick),
      provide(Slip),
      provide(Files),
      spawn(helper),
      spawn(helpers, () => ["a", "b"]),
      spawn(Archive).bind(Near, Far).bind(Folder, Files).attenuate(Folder, { prefix: "a/" }),
      on(helper.emits.Told),
      on([helper.Done, helper.Defect]),
      on(helpers.emits.Told),
      on([helpers.MemberDone, helpers.MemberDefect, helpers.Done]),
      on(Go).send(helper.events.Go),
      on(Go).send(helpers.events.Go, ({ to }) => to("a")),
      on(Stay).acknowledge(Slip, () => ({ key: "one", evidence: "seen" })),
      on(Tick.Done).restart(Tick),
      on(State.error(Sorting)).escalate(),
      on(State.defect(Post)).escalate(),
    ])
  }
  class Sorting extends State.Compound<Sorting>()("Sorting") {
    static states = States.make(() => [Open, Torn])
  }
  class Open extends State.Atomic<Open>()("Open") {}
  class Torn extends State.Error<Torn>()("Torn", Schema.String) {}
  class Past extends State.DeepHistory()("Past") {
    static default = HistoryDefault.make(this, () => Sorting).emit(Told)
  }
  return ruleDigest(compile(Statechart.make(Post, { accepts: [Go, Stay] })))
}

/** Keep the family channels and all the other mount modes in the format check. */
function families() {
  const Loads = Activity.make("Load", { success: Schema.Void, error: Schema.String }).batch("Loads")
  const Bells = Tick.each("Bells")
  const Editors = helper.each("Editors")
  class Queue extends State.Atomic<Queue>()("Queue") {
    static rules = Rules.of<typeof Queue>()(this, ({ invoke, arm, spawn, on }) => [
      invoke(Loads, () => ["a"]),
      arm(Bells, () => ["b"]),
      spawn(Editors, () => ["c"]),
      on(Loads.Done),
      on([Loads.MemberDone, Loads.MemberError, Loads.MemberDefect]),
      on(Bells.MemberDone),
      on([Editors.MemberAdded, Editors.MemberRemoved, Editors.Settled, Editors.Empty]),
      on(Editors.MemberDone),
    ])
  }
  return ruleDigest(check(Statechart.make(Queue)))
}

// Saved steps hold these values. Another one makes all of them unreadable by
// rule, also if only the way a rule is written down has changed.
it("the rules of the first release keep their digests", () => {
  const kinds = Array.from({ length: single(0).count }, (_, i) => single(i).digest)
  expect({
    guards: digest({}),
    work: desk(),
    "a supplier": desk("a supplier"),
    "a producer for an event": desk("a producer for an event"),
    "a producer for a default": desk("a producer for a default"),
    "the input of work": desk("the input of work"),
    "the input of a retry": desk("the input of a retry"),
    pools: shop(),
    "the ref of a member": shop("the ref of a member"),
    "a function for a member": shop("a function for a member"),
    "a function for a capacity": shop("a function for a capacity"),
    "a function for a limit": shop("a function for a limit"),
    "the first states": shop("the first states"),
    regions: yard().rules,
    components: screen("component", "a relative event").rules,
    families: families(),
    "other triggers and actions": post(),
    "every kind of rule": Identity.digest(kinds.join()),
  }).toEqual({
    guards: "9d8d26d412f83b7a",
    work: "bfd54caf6a1dbb00",
    "a supplier": "ffa59b67a8e8e8fe",
    "a producer for an event": "f0963e247539c3d2",
    "a producer for a default": "abfe5abb13462876",
    "the input of work": "290aa2cd4b1e368c",
    "the input of a retry": "5a92f0348a36f9ed",
    pools: "9aba62caa1854650",
    "the ref of a member": "b3dc990b638d16be",
    "a function for a member": "196070a4a7a36ea3",
    "a function for a capacity": "ed91d5707781083a",
    "a function for a limit": "8da4d0da57cdcca8",
    "the first states": "d82a7a9f8a49ddcf",
    regions: "3bb9f0fa0d23d4fe",
    components: "f2c1bf4a5ae1d714",
    families: "496532804052bda4",
    "other triggers and actions": "e340e349d4ec8c52",
    "every kind of rule": "b85ff9b14f81729de71a781ddce5f58af98b1773e1a4c93a7e503616756f860d",
  })
})
