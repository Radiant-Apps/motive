import { expect, it } from "@effect/vitest"
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
} from "effect"
import { vi } from "vitest"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { type Database, type Target, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

/** How often an event counts as tried once it has failed. */
let failed = 1
vi.mock(import("../src/Retry.js"), async (load) => {
  const retry = await load()
  return {
    ...retry,
    held: (owner, raw, id, tries, ...rest) => {
      if (tries.get(id) === 1) tries.set(id, failed)
      return retry.held(owner, raw, id, tries, ...rest)
    },
  }
})

const Note = Schema.TaggedStruct("Note", { text: Schema.String })
const Watch = Activity.make("Watch", { success: Schema.Void })
const Break = Schema.TaggedStruct("Break", {})
const Alarm = Schema.TaggedStruct("Alarm", {})
const Bell = Timer.relative("Bell")
const Chime = Timer.relative("Chime")
const Told = Schema.TaggedStruct("Told", {})
const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
class Helper extends State.Atomic<Helper>()("Helper", { log: text }) {
  static rules = Rules.of<typeof Helper>()(this, ({ on }) => [
    on(Note)
      .update(Helper, ({ state, event }) => ({ log: state.log + event.text }))
      .emit(Told),
  ])
}
const helper = Statechart.make(Helper, { accepts: [Note] })
const mistaken = (): string => {
  throw new Error("a mistake in a decision")
}
let mistakes = false
/** An event that says "s" takes a while. */
const taking = (text: string) => {
  for (const end = performance.now() + 120; text === "s" && performance.now() < end;);
  return text
}
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", { log: text }) {
  static states = States.make(() => [Calm, Alarmed, Loud])
  static rules = rules(this, ({ on, spawn, invoke }) => [
    spawn(helper),
    on(helper.emits.Told).update(Desk, ({ state }) => ({ log: mistakes ? mistaken() : state.log + "t" })),
    on(Note).update(Desk, ({ state, event }) => ({ log: state.log + taking(event.text) })),
    invoke(Watch),
    on(Watch.Done),
    on(Break).update(Desk, () => ({ log: mistaken() })),
  ])
}
class Calm extends State.Atomic<Calm>()("Calm") {
  static rules = rules(this, ({ on }) => [on(Alarm, Alarmed)])
}
class Alarmed extends State.Atomic<Alarmed>()("Alarmed") {
  static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Loud)])
}
class Loud extends State.Atomic<Loud>()("Loud") {
  static rules = rules(this, ({ arm, on }) => [arm(Chime), on(Chime.Done)])
}
const desk = Statechart.make(Desk, { accepts: [Note, Break, Alarm] })
const later = Number.MAX_SAFE_INTEGER
const root = { chartName: desk.name, instanceId: "one" }

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean, seconds = 10) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout(Duration.seconds(seconds)),
  )
/** A machine takes events as soon as a redrive has begun, but nobody can read it
 * until the redrive has ended. */
const redriven = <A, E extends { readonly _tag: string }, R>(read: Effect.Effect<A, E, R>) =>
  Effect.retry(read, {
    while: (error) => error._tag === "InstanceParked",
    schedule: Schedule.spaced("20 millis"),
  })
/** One machine with a child, and everything its runner logs above Info. */
const run = <A, E>(
  prefix: string,
  body: (desk: Opened) => Effect.Effect<A, E>,
  options: Options & { readonly logger?: "works" | "throws" } = {},
) => {
  const logs: string[] = []
  const { logger, ...rest } = options
  return opened(logs).pipe(
    Effect.flatMap(body),
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 20, ...rest }).pipe(
        Layer.provideMerge(
          Logger.layer([
            Logger.make(({ cause, fiber, logLevel, message }) => {
              if (logLevel !== "Warn" && logLevel !== "Error") return
              const at = JSON.stringify(fiber.getRef(References.CurrentLogAnnotations))
              logs.push(message + " " + Cause.pretty(cause) + " " + at)
              if (logger === "throws") throw new Error("the logger failed")
            }),
          ]),
        ),
      ),
    ),
  )
}
const open = <A, E>(...args: Parameters<typeof run<A, E>>) =>
  run(...args).pipe(Effect.provide(database({ prefix: args[0] })))
const opened = (logs: string[]) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const mailbox = yield* Mailbox
    const { store, db, head, duties } = yield* Effect.map(driverStorage, (store) => ({
      store,
      db: store.db,
      duties: store.duties,
      head: Effect.map(store.head(root), (row) => row!),
    }))
    const { sql } = db
    const jobs = db.table("duties")
    const trigger = yield* Deferred.make<void>()
    let ringing: Effect.Effect<void> = Effect.andThen(Deferred.await(trigger), Effect.die("offline"))
    let timer: Effect.Effect<number> = Effect.interrupt
    yield* helper.register()
    yield* desk.register({
      activities: { Watch: () => Effect.suspend(() => ringing) },
      timers: { Bell: () => Effect.suspend(() => timer), Chime: () => Effect.suspend(() => timer) },
    })
    yield* engine.start(desk.name, root.instanceId)
    const [child] = yield* until(
      sql<{ instance_id: string }>`SELECT instance_id FROM ${db.table("heads")}
        WHERE chart_name=${helper.name} AND seq>0`,
      (rows) => rows.length > 0,
    )
    /** Return as soon as the event is stored. */
    const post = (event: object, messageId?: string) =>
      engine.send(desk.name, root.instanceId, event, { discard: true, ...(messageId && { messageId }) })
    const idle = until(
      sql`SELECT 1 FROM ${sql(db.prefix + "_c_messages")} WHERE processed=false AND tag='Apply'`,
      (rows) => !rows.length,
    )
    const kid = { chartName: helper.name, instanceId: child!.instance_id }
    const waiting = (who: Target) =>
      Effect.map(duties.list(who), (rows) => rows.filter((row) => row.source === "Held").length)
    const held = waiting(root)
    /** An unhandled Activity defect parks the root. */
    const park = Effect.gen(function* () {
      yield* Deferred.succeed(trigger, undefined)
      yield* until(head, (row) => row.incident_id !== null)
    })
    /** Repair the Activity, and resolve the incident. */
    const resolve = (
      how: "redriveParked" | "interruptParked",
      handler: Effect.Effect<void> = Effect.void,
    ) =>
      Effect.gen(function* () {
        ringing = handler
        const { incident_id: incident } = yield* head
        yield* ops[how]({ target: root, expectedIncidentId: incident!, requestId: how + incident })
      })
    return {
      store,
      db,
      engine,
      mailbox,
      kid,
      waiting,
      /** What decides when the next timer rings. It runs inside a step. */
      timer: (next: Effect.Effect<number>) => {
        timer = next
      },
      park,
      resolve,
      /** The events that the incident lists, as an operator sees it. */
      listed: Effect.map(ops.listParked(desk.name), ([incident]) =>
        incident!.duties.filter((duty) => duty.kind === "Send").map((duty) => duty.state),
      ),
      parked: Effect.map(head, (row) => row.incident_id !== null && row.resolving === null),
      messages: Effect.map(sql`SELECT 1 FROM ${sql(db.prefix + "_c_messages")}`, (rows) => rows.length),
      logs,
      post,
      idle,
      held,
      log: Effect.map(
        engine.snapshot(desk.name, root.instanceId),
        (frame) => Option.getOrThrow(frame.at(Desk)).log,
      ),
      /** Leave a message of the child in line, and let nothing in line run. */
      queue: Effect.gen(function* () {
        const enqueue = duties.enqueue.bind(duties)
        duties.enqueue = (rows) =>
          enqueue(rows.map((row) => (row.kind === "ChildEmit" ? { ...row, next_deliver_at: later } : row)))
        yield* engine.send(helper.name, kid.instanceId, Note.make({ text: "" }))
        yield* park
        // The child's message arrives once its parent is parked.
        yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE kind='ChildEmit'`
        yield* mailbox.wake(kid)
        yield* until(held, (count) => count === 1)
        duties.enqueue = enqueue
        yield* sql`UPDATE ${jobs} SET next_deliver_at=${later} WHERE source='Held'`
        yield* resolve("redriveParked")
        yield* until(head, (row) => row.incident_id === null)
      }),
      drain: Effect.andThen(
        sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE source='Held'`,
        mailbox.wake(root),
      ),
      /** Let the line run again, but give nothing in it a turn of its own. */
      withhold: Effect.gen(function* () {
        const claim = duties.claim.bind(duties)
        duties.claim = (grant, ...args) =>
          grant.chartName === desk.name ? Effect.succeed([]) : claim(grant, ...args)
        yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE source='Held'`
        return () => {
          duties.claim = claim
        }
      }),
    }
  })
type Opened = Effect.Success<ReturnType<typeof opened>>

const faults = {
  // The database will never accept this data.
  refused: ["RAISE EXCEPTION 'no' USING ERRCODE='22P05'", "SELECT RAISE(ABORT,'no')"],
  // Nobody knows whether this one can pass.
  unknown: ["RAISE EXCEPTION 'no' USING ERRCODE='XX000'", "SELECT json('{')"],
  // Somebody has to make room, or add a table.
  away: ["RAISE EXCEPTION 'no' USING ERRCODE='53100'", "INSERT INTO nowhere VALUES(1)"],
} as const
/** Let the database fail each step whose event says "bad". */
const failing = (db: Database, fault: keyof typeof faults) =>
  Effect.gen(function* () {
    const { sql, pg } = db
    const [name, on] = [sql(db.prefix + "_no_bad"), db.table("steps")]
    const when = sql.literal("WHEN (NEW.event_json LIKE '%bad%')")
    const act = sql.literal(faults[fault][pg ? 0 : 1])
    if (pg)
      yield* sql`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${act}; END $$`
    yield* pg
      ? sql`CREATE TRIGGER ${name} AFTER INSERT ON ${on} FOR EACH ROW ${when} EXECUTE FUNCTION ${name}()`
      : sql`CREATE TRIGGER ${name} AFTER INSERT ON ${on} ${when} BEGIN ${act}; END`
    return { heal: pg ? sql`DROP TRIGGER ${name} ON ${on}` : sql`DROP TRIGGER ${name}` }
  })
const note = (text: string) => Note.make({ text })
const other = new Engine.InstanceEnded({ chartName: desk.name, instanceId: "other", status: "done" })
const dropped = (logs: string[]) => logs.filter((line) => line.includes("Dropped an accepted command"))
/** The entry is written right after the commit that empties the line. */
const told = (logs: string[]) =>
  until(
    Effect.sync(() => dropped(logs).length),
    (count) => count > 0,
  )

for (const [what, event, fault, reason, logger] of [
  ["whose decision fails", Break.make({}), undefined, /a mistake in a decision/, "works"],
  ["whose decision fails", Break.make({}), undefined, /a mistake in a decision/, "throws"],
  ["whose step interrupts itself", Alarm.make({}), undefined, /Interrupted/, "works"],
  ["whose step interrupts itself", Alarm.make({}), undefined, /Interrupted/, "throws"],
  ["whose step reports another machine's end", Alarm.make({}), "ended", /InstanceEnded/, "works"],
  ["that the database refuses", note("bad"), "refused", /22P05|constraint|no/, "works"],
  ["that always fails for an unknown reason", note("bad"), "unknown", /XX000|malformed JSON|no/, "works"],
] as const)
  it.live(
    "goes on after a held event " + what + " when the logger " + logger,
    () => {
      const prefix = "held_" + (fault ?? event._tag) + "_" + logger
      const test = ({ db, logs, timer, post, idle, queue, drain, held, parked, log }: Opened) =>
        Effect.gen(function* () {
          yield* queue
          if (fault === "ended") timer(Effect.die(other))
          else if (fault) yield* failing(db, fault)
          for (const next of [note("a"), event, note("b")]) yield* post(next)
          yield* idle
          expect(yield* held).toBe(4)
          // It is given up after 100 tries. Ten of them are enough here.
          failed = 90
          yield* drain
          yield* until(held, (count) => count === 0, 60).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                failed = 1
              }),
            ),
          )
          expect(yield* log).toBe("tab")
          yield* told(logs)
          expect(dropped(logs)).toHaveLength(1)
          expect(dropped(logs)[0]).toMatch(reason)
          expect(dropped(logs)[0]).toContain(JSON.stringify(root).slice(1, -1))
          expect(dropped(logs)[0]).toContain('"event":"' + event._tag + '"')
          yield* post(note("c"))
          yield* idle
          expect(yield* log).toBe("tabc")
          expect(yield* parked).toBe(false)
        })
      // A new try waits behind every wake-up of the recovery scan. On a slow
      // database, a scan each 20 ms stores them faster than the machine reads them.
      return open(prefix, test, { logger, ...(fault === "unknown" && { recoveryIntervalMillis: 250 }) })
    },
    90000,
  )

for (const logger of ["works", "throws"] as const)
  it.live("keeps the line behind a held event that cannot be read when the logger " + logger, () =>
    open(
      "held_unread_" + logger,
      ({ db, logs, post, idle, queue, drain, held, parked, log }) =>
        Effect.gen(function* () {
          const rename = (from: string, to: string) =>
            db.sql`UPDATE ${db.table("duties")} SET payload_json=REPLACE(payload_json,${from},${to})`
          yield* queue
          for (const text of ["a", "old", "b"]) yield* post(note(text))
          yield* idle
          expect(yield* held).toBe(4)
          // Another release held this one, and this release does not know it.
          yield* rename('Note","text":"old', 'Gone","text":"old')
          yield* drain
          yield* until(held, (count) => count === 2)
          expect(yield* log).toBe("ta")
          expect(yield* parked).toBe(false)
          // As if a release that knows the event had taken over.
          yield* rename('Gone","text":"old', 'Note","text":"old')
          yield* drain
          yield* until(held, (count) => count === 0)
          expect(yield* log).toBe("taoldb")
          expect(dropped(logs)).toEqual([])
        }),
      { logger },
    ),
  )

it.live("keeps a held event when its runner stops during the step", () => {
  const prefix = "held_stopped"
  const first = ({ timer, post, idle, queue, drain, held }: Opened) =>
    Effect.gen(function* () {
      const waits = yield* Deferred.make<void>()
      timer(Effect.andThen(Deferred.succeed(waits, undefined), Effect.never))
      yield* queue
      for (const next of [note("a"), Alarm.make({}), note("b")]) yield* post(next)
      yield* idle
      expect(yield* held).toBe(4)
      yield* drain
      yield* Deferred.await(waits)
    })
  const second = ({ engine, logs, timer, held, log }: Opened) =>
    Effect.gen(function* () {
      timer(Effect.succeed(3600000))
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("tab")
      const frame = yield* engine.snapshot(desk.name, root.instanceId)
      expect(Option.isSome(frame.at(Alarmed))).toBe(true)
      expect(dropped(logs)).toEqual([])
    })
  const stopping = { shardingConfig: { entityTerminationTimeout: Duration.millis(200) } }
  return Effect.gen(function* () {
    yield* run(prefix, first, stopping)
    yield* run(prefix, second)
  }).pipe(Effect.provide(database({ prefix })))
})

it.live("keeps the line when the step of a timer in it interrupts itself", () =>
  open(
    "held_timer",
    ({ db, engine, mailbox, logs, timer, post, idle, queue, withhold, drain, held, log }) =>
      Effect.gen(function* () {
        timer(Effect.succeed(3600000))
        yield* engine.send(desk.name, root.instanceId, Alarm.make({}))
        yield* queue
        yield* post(note("a"))
        yield* idle
        // The timer rings now, and has to wait in line.
        const [due] = yield* db.sql<{ id: string }>`UPDATE ${db.table("duties")} SET next_deliver_at=1
        WHERE kind='Timer' RETURNING id`
        yield* mailbox.request(root, { kind: "Due", id: due!.id })
        expect(yield* held).toBe(3)
        yield* post(note("b"))
        yield* idle
        const allow = yield* withhold
        timer(Effect.interrupt)
        yield* post(note("c"))
        yield* idle
        // What came before the timer stays applied, and nothing is lost.
        expect(yield* log).toBe("ta")
        expect(yield* held).toBe(3)
        timer(Effect.succeed(3600000))
        allow()
        yield* drain
        yield* until(held, (count) => count === 0)
        expect(yield* log).toBe("tabc")
        expect(dropped(logs)).toEqual([])
      }),
  ),
)

// Each delivery in line would otherwise need turns of its own, which wait behind
// everything that arrives.
for (const [what, letter] of [
  ["events", "e"],
  ["messages of its child", "t"],
] as const)
  it.live("reaches the end of its line while it gets " + what + " all the time", () =>
    open("held_busy_" + letter, ({ engine, kid, store, post, idle, queue, withhold, held, log }) =>
      Effect.gen(function* () {
        yield* queue
        const text = "abcdfghijklmnopqr"
        for (const letter of text) yield* post(note(letter))
        yield* idle
        yield* withhold
        let more = ""
        for (let left = yield* held; left; more += letter) {
          if (letter === "e") yield* post(note(letter))
          else yield* engine.send(helper.name, kid.instanceId, note(""))
          yield* until(store.duties.list(kid), (rows) => !rows.length)
          yield* idle
          // The new one waits in line too, and still leaves it shorter.
          const now = yield* held
          expect(now).toBeLessThan(left)
          left = now
        }
        expect(yield* log).toBe("t" + text + more)
      }),
    ),
  )

it.live("answers an awaited send once the line before it is done", () =>
  open("held_awaited", ({ engine, post, idle, queue, withhold, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      for (const [text, id] of [["a"], ["b", "same"], ["c"]] as const) yield* post(note(text), id)
      yield* idle
      yield* withhold
      const send = (text: string, messageId: string) =>
        engine.send(desk.name, root.instanceId, note(text), { messageId })
      // It repeats one that is still in line.
      expect(yield* send("b", "same")).toMatchObject({ outcome: "Handled" })
      // The answer comes only once that one is applied. The last may still wait.
      expect(yield* log).toMatch(/^tabc?$/)
      yield* send("d", "other")
      expect(yield* held).toBe(0)
      expect(yield* log).toBe("tabcd")
    }),
  ),
)

it.live("works off the rest of the line in the turn of the first", () =>
  open("held_rest", ({ store, post, idle, queue, drain, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      for (const text of "abcde") yield* post(note(text))
      yield* idle
      let turns = 0
      const { duties } = store
      const claim = duties.claim.bind(duties)
      duties.claim = (...args) =>
        Effect.tap(claim(...args), (jobs) =>
          Effect.sync(() => {
            turns += jobs.filter((job) => job.source === "Held").length
          }),
        )
      yield* drain
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("tabcde")
      // One is enough, unless the computer is slow. Each takes at least three.
      expect(turns).toBeLessThan(3)
    }),
  ),
)

it.live("ends a turn soon when the events in line are slow", () =>
  open("held_slow", ({ post, idle, queue, withhold, held }) =>
    Effect.gen(function* () {
      yield* queue
      for (let i = 0; i < 9; i++) yield* post(note("s"))
      yield* idle
      yield* withhold
      // The machines above and below this one can wait for its locks. Each event
      // still takes two off the line and joins it.
      for (const left of [9, 8]) {
        yield* post(note("a"))
        yield* idle
        expect(yield* held).toBe(left)
      }
    }),
  ),
)

it.live("leaves a held event that keeps failing to its own turn", () =>
  open("held_failed", ({ db, store, logs, post, idle, queue, withhold, drain, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      const { heal } = yield* failing(db, "unknown")
      for (const text of ["a", "bad"]) yield* post(note(text))
      yield* idle
      const allow = yield* withhold
      const commit = vi.spyOn(store, "commit")
      for (const text of ["b", "c", "d"]) yield* post(note(text))
      yield* idle
      // What came before it stays applied.
      expect(yield* log).toBe("ta")
      const tried = commit.mock.calls.filter(([, change]) => change.step.event_json.includes("bad"))
      expect(tried).toHaveLength(1)
      yield* heal
      allow()
      yield* drain
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("tabadbcd")
      expect(dropped(logs)).toEqual([])
    }),
  ),
)

it.live("works off a held event once the database can take it again", () =>
  open("held_healed", ({ db, post, idle, queue, withhold, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      const { heal } = yield* failing(db, "away")
      yield* post(note("bad"))
      yield* idle
      const allow = yield* withhold
      yield* post(note("a"))
      yield* idle
      const before = yield* held
      expect(before).toBeGreaterThan(1)
      yield* heal
      yield* post(note("b"))
      yield* idle
      // That turn takes at least two, and all of them if the computer is fast.
      expect(yield* held).toBeLessThan(before)
      allow()
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("tbadab")
    }),
  ),
)

it.live("works off the line although the new event's own decision fails", () =>
  open("held_mistake", ({ logs, post, idle, queue, withhold, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      yield* post(note("a"))
      yield* idle
      const allow = yield* withhold
      yield* post(Break.make({}))
      yield* idle
      // That turn takes at least two of three, and all if the computer is fast.
      expect(yield* held).toBeLessThan(2)
      allow()
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("ta")
      yield* told(logs)
      expect(dropped(logs)).toHaveLength(1)
    }),
  ),
)

it.live("keeps the line when a message in it parks the machine", () =>
  open("held_parks", ({ engine, post, idle, queue, withhold, resolve, parked, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      yield* post(note("a"))
      yield* idle
      const allow = yield* withhold
      mistakes = true
      const error = yield* Effect.flip(engine.send(desk.name, root.instanceId, note("x")))
      expect(error).toMatchObject({ _tag: "InstanceParked" })
      expect(yield* parked).toBe(true)
      expect(yield* held).toBe(2)
      mistakes = false
      allow()
      yield* resolve("redriveParked")
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("ta")
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          mistakes = false
        }),
      ),
    ),
  ),
)

it.live("ends a redrive that selected a message and an event", () =>
  open("held_both", ({ db, engine, post, idle, queue, withhold, resolve, parked, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      for (const text of ["a", "b"]) yield* post(note(text))
      yield* idle
      const allow = yield* withhold
      mistakes = true
      yield* Effect.flip(engine.send(desk.name, root.instanceId, note("x")))
      mistakes = false
      // An earlier release could park a machine on a held event.
      yield* db.sql`UPDATE ${db.table("duties")} SET status='failed' WHERE payload_json LIKE '%"text":"a"%'`
      allow()
      yield* resolve("redriveParked")
      yield* until(held, (count) => count === 0)
      expect(yield* parked).toBe(false)
      expect(yield* log).toBe("tab")
      // A machine that is still in a redrive refuses this.
      yield* engine.send(desk.name, root.instanceId, note("c"))
      expect(yield* log).toBe("tabc")
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          mistakes = false
        }),
      ),
    ),
  ),
)

it.live("keeps a held event while the database cannot take it", () =>
  open("held_away", ({ db, logs, post, idle, queue, drain, held, log }) =>
    Effect.gen(function* () {
      yield* queue
      const { heal } = yield* failing(db, "away")
      for (const text of ["a", "bad", "b"]) yield* post(note(text))
      yield* idle
      yield* drain
      yield* until(
        Effect.sync(() => logs.join()),
        (lines) => lines.includes("Waiting for the database"),
      )
      yield* heal
      yield* until(held, (count) => count === 0)
      expect(yield* log).toBe("tabadb")
      expect(dropped(logs)).toEqual([])
    }),
  ),
)

for (const logger of ["works", "throws"] as const)
  it.live("tells the log when a held event repeats the messageId of another, and it " + logger, () =>
    open(
      "held_same_" + logger,
      ({ logs, post, queue, drain, held, idle, log }) =>
        Effect.gen(function* () {
          yield* queue
          for (const text of ["a", "a", "b"]) yield* post(note(text), "same")
          yield* idle
          yield* drain
          yield* until(held, (count) => count === 0)
          expect(yield* log).toBe("ta")
          yield* told(logs)
          expect(dropped(logs)).toEqual([expect.stringContaining("Conflict")])
          expect(dropped(logs)[0]).toContain('"event":"Note"')
          expect(dropped(logs)[0]).not.toContain("same")
        }),
      { logger },
    ),
  )

it.live("refuses an accepted send while the machine or its parent is parked", () =>
  open("held_door", ({ engine, kid, logs, post, park, resolve, messages, idle, log }) =>
    Effect.gen(function* () {
      yield* park
      const tell = engine.send(kid.chartName, kid.instanceId, note("k"), { discard: true })
      const before = yield* messages
      for (const send of [post(note("a")), tell])
        expect(yield* Effect.flip(send)).toMatchObject({ _tag: "InstanceParked" })
      expect(yield* messages).toBe(before)
      yield* resolve("redriveParked")
      yield* until(Effect.exit(post(note("b"))), (exit) => exit._tag === "Success")
      yield* tell
      yield* idle
      yield* redriven(until(log, (text) => text.length === 2))
      expect(yield* log).toMatch(/^(bt|tb)$/)
      expect(dropped(logs)).toEqual([])
    }),
  ),
)

for (const ending of ["succeeds", "fails"] as const)
  it.live("holds events that arrive during a redrive that " + ending, () =>
    open("held_redrive_" + ending, (server) =>
      Effect.gen(function* () {
        const { engine, kid, logs, post, park, parked, resolve, idle, held, listed, waiting, log } = server
        yield* park
        const [ringing, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const slow = Effect.andThen(Deferred.succeed(ringing, undefined), Deferred.await(go))
        yield* resolve(
          "redriveParked",
          ending === "fails" ? Effect.andThen(slow, Effect.die("again")) : slow,
        )
        yield* Deferred.await(ringing)
        // The handler that runs again can itself send such an event.
        for (const text of ["a", "b"]) yield* post(note(text))
        yield* engine.send(kid.chartName, kid.instanceId, note("k"), { discard: true })
        yield* idle
        expect([yield* held, yield* waiting(kid)]).toEqual([2, 1])
        expect(yield* listed).toEqual(["Deferred", "Deferred"])
        yield* Deferred.succeed(go, undefined)
        if (ending === "fails") {
          yield* until(parked, (yes) => yes)
          expect([yield* held, yield* waiting(kid)]).toEqual([2, 1])
          yield* resolve("redriveParked")
        }
        yield* redriven(until(log, (text) => text.length === 3))
        // The child's report and the parent's own events have no common order.
        expect((yield* log).replace("t", "")).toBe("ab")
        expect(dropped(logs)).toEqual([])
      }),
    ),
  )

it.live("deletes held events when an operator interrupts the machine", () =>
  open("held_interrupt", ({ logs, post, park, parked, resolve, idle, held }) =>
    Effect.gen(function* () {
      yield* park
      const [ringing, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const slow = Effect.andThen(Deferred.succeed(ringing, undefined), Deferred.await(go))
      yield* resolve("redriveParked", Effect.andThen(slow, Effect.die("again")))
      yield* Deferred.await(ringing)
      yield* post(note("a"))
      yield* idle
      yield* Deferred.succeed(go, undefined)
      yield* until(parked, (yes) => yes)
      expect(yield* held).toBe(1)
      yield* resolve("interruptParked")
      expect(yield* held).toBe(0)
      // One that arrives later is for a machine that has ended.
      yield* post(note("b"))
      yield* idle
      expect(dropped(logs)).toEqual([])
    }),
  ),
)
