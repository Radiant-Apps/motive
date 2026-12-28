export interface Passage {
  /** The live state that lights this passage up. */
  readonly on?: string
  readonly code: string
}
export interface Excerpt {
  readonly file: string
  readonly passages: readonly Passage[]
}
/** Human-formatted, compile-checked Motive excerpts sized for the floor rail. */
export const excerpts = {
  compose: {
    file: "marbleMachine.ts",
    passages: [
      {
        code: `export class Machine extends State.Parallel<Machine>()(
  "Machine",
) {
  static states = States.make(() => [
    Diverter, GateA, GateB, Rocker,
    Escapement, Lift, Socket,
  ])
}

export class GateA extends Gate.as<GateA>()("GateA") {}
export class GateB extends Gate.as<GateB>()("GateB") {}`,
      },
      {
        on: "Rejected",
        code: `export class Socket extends State.Compound<Socket>()(
  "Socket",
) {
  static states = States.make(() => [
    Open, Seated, Rejected,
  ])
  static rules = rules(this, ({ on }) => [
    on(Snap, Rejected, ({ event }) => ({
      tag: event.tag,
      law: event.law ?? "",
    })).when(({ event }) => event.law !== null),
  ])
}`,
      },
      {
        on: "Open",
        code: `export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Snap, Seated, ({ event }) => ({
      tag: event.tag,
    })).when(({ event }) => event.law === null),
  ])
}`,
      },
      {
        on: "Seated",
        code: `export class Seated extends State.Atomic<Seated>()(
  "Seated",
  { tag: Schema.String },
) {
  static rules = rules(this, ({ on }) => [
    on(Eject, Open),
  ])
}`,
      },
    ],
  },
  nest: {
    file: "chamber.ts",
    passages: [
      {
        code: `export const Self = Statechart.contract({
  name: "Chamber",
  output: Schema.Int,
  error: Schema.Never,
  accepts: [Recurse],`,
      },
      { on: "Refused", code: `  recursive: { maximumDepth: 3 },` },
      { code: `})\nconst Inner = Self.each("Inner")` },
      {
        on: "Falling",
        code: `export class Falling extends State.Atomic<Falling>()(
  "Falling",
) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Fall),
    on(Fall.Done, Open),
  ])
}`,
      },
      {
        code: `export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ spawn, on }) => [`,
      },
      { on: "Open", code: `    spawn(Inner, () => ["next"]),` },
      {
        on: "Rising",
        code: `    on(Inner.MemberDone, Rising, () => ({
      refused: null,
    })),`,
      },
      {
        on: "Refused",
        code: `    // Depth 4 is refused and reported to its parent.
    on(Inner.MemberDefect, Rising, ({ event }) => ({
      refused: event.defect,
    })),`,
      },
      { code: `  ])\n}` },
    ],
  },
  schedule: {
    file: "marbleMachine.ts",
    passages: [
      {
        code: `export const Permit = Resource.make("Permit", {
  key: Schema.String,
  resource: Schema.String,
}).classify(Lanes)`,
      },
      {
        on: "Fifo",
        code: `export class Fifo extends State.Atomic<Fifo>()("Fifo") {
  static rules = rules(this, ({ provide }) => [
    provide(Permit, {
      capacity: outlet,
      discipline: Resource.Discipline.fifo,
    }),
  ])
}`,
      },
      {
        on: "StrictPriority",
        code: `export class StrictPriority extends State.Atomic<
  StrictPriority
>()("StrictPriority") {
  static rules = rules(this, ({ provide }) => [
    provide(Permit.as("StrictPriorityPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.strictPriority,
    }),
  ])
}`,
      },
      {
        on: "Bounded",
        code: `export class Bounded extends State.Atomic<Bounded>()(
  "Bounded",
) {
  static rules = rules(this, ({ provide }) => [
    provide(Permit.as("BoundedPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.boundedPriority({
        maximumOvertakes: 1,
      }),
    }),
  ])
}`,
      },
      {
        on: "WeightedFair",
        code: `export class WeightedFair extends State.Atomic<
  WeightedFair
>()("WeightedFair") {
  static rules = rules(this, ({ provide }) => [
    provide(Permit.as("WeightedFairPermit"), {
      capacity: outlet,
      discipline: Resource.Discipline.weightedFair({
        weights: { L1: 1, L2: 2, L3: 3, L4: 4 },
      }),
    }),
  ])
}`,
      },
    ],
  },
  survive: {
    file: "press.ts",
    passages: [
      {
        on: "Ready",
        code: `export class Ready extends State.Atomic<Ready>()(
  "Ready",
) {
  static rules = rules(this, ({ on }) => [
    on(Impress, Stamping, ({ event }) => ({
      impression: event.impression,
    })),
  ])
}`,
      },
      {
        code: `// Entering Stamping commits both state and duty.
export class Stamping extends State.Atomic<Stamping>()(
  "Stamping",
  { impression: Schema.Int },
) {
  static rules = rules(this, ({ invoke, on }) => [`,
      },
      {
        on: "Stamping",
        code: `    invoke(Stamp, ({ state }) => ({
      impression: state.impression,
    })),`,
      },
      {
        on: "Settled",
        code: `    on(Stamp.Done, Ready).update(
      Press,
      ({ state }) => ({ stamped: state.impression }),
    ),`,
      },
      { code: `  ])\n}` },
    ],
  },
} as const satisfies Record<string, Excerpt>
