/**
 * One voice call and three ways to get it wrong. The site build and the tests put these passages
 * back into a whole program, compile it, and stop if TypeScript says anything but what is here.
 */
export interface TypeCheck {
  /** The mistake. «Quotes» stand where TypeScript draws its underline. */
  readonly broken: string
  readonly fixed: string
  readonly code: string
  /** The type TypeScript names at the end of its message. */
  readonly law: string
}

export const typeChecks = {
  read: {
    broken: `const room = Query.gen(function* () {
  return (yield* Connected).room
})

CallChart.at(Idle).select(«room»)`,
    fixed: `const room = Query.gen(function* () {
  return (yield* Connected).room
})

CallChart.at(Live).select(room)`,
    code: "TS2345",
    law: 'StrictReadMustBeProvablyActive<"Connected", "perspective">',
  },
  enter: {
    broken: `class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Connect, «Connected»),
  ])
}`,
    fixed: `class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Connect, Connected, ({ event }) => ({
      room: event.room,
      bitrate: 64,
    })),
  ])
}`,
    code: "TS2345",
    law: 'Problem<"EnteredStatesNeedProducers", "Call.Connected">',
  },
  finish: {
    broken: `static rules = rules(this, ({ invoke, on }) => [
  invoke(Audio),
  on(Audio.Done, Ended),
])

Statechart.make(«Call», { accepts: CallEvent })`,
    fixed: `static rules = rules(this, ({ invoke, on }) => [
  invoke(Audio),
  on(Audio.Done, Ended),
  on(Audio.Error, Ended),
])

Statechart.make(Call, { accepts: CallEvent })`,
    code: "TS2345",
    law: 'Problem<"WorkOutcomeNeedsHandler", "Audio.Error">',
  },
} satisfies Record<string, TypeCheck>
export type TypeCheckId = keyof typeof typeChecks

/** The source as it was compiled, and the part of it TypeScript underlined. */
export function underlined(source: string) {
  const start = source.indexOf("«")
  if (start < 0) return { code: source, start, end: start }
  return { code: source.replace(/[«»]/gu, ""), start, end: source.indexOf("»") - 1 }
}
