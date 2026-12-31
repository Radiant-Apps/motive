import { Resource, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Queue, Schedule, Schema } from "effect"
import {
  AppendRevision,
  pendingKey,
  RevisionConflict,
  Submission,
  SubmissionMissing,
  Thread,
  ThreadChart,
  Transcript,
} from "./thread.js"

export const Command = Schema.Literals([
  "Submit A",
  "Queue B",
  "Commit Key",
  "Settle & Ack",
  "Conflict",
  "Retry",
])
export type Command = typeof Command.Type
const Leaf = Schema.Literals(["Idle", "Appending", "Blocked"])
export type Leaf = typeof Leaf.Type
const Name = Schema.NullOr(Schema.String)

/** What the last Snapshot saved, and what the two providers hold beside it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  leaf: Leaf,
  /** The outcome has committed and its key has not been published yet. */
  publishing: Schema.Boolean,
  head: Schema.String,
  pending: Name,
  queue: Schema.Array(Schema.String),
  /** The key that an outcome committed, until the thread moves its head to it. */
  manifest: Name,
  /** The grant that the running attempt holds. */
  grant: Name,
  /** The provider's last call after a commit. */
  duty: Name,
  /** The submission whose text the handler is reading. */
  handle: Name,
  staged: Name,
  published: Schema.Array(Schema.String),
  erased: Schema.Array(Schema.String),
  accepts: Schema.Array(Command),
})
export type Reading = typeof Reading.Type

/** The private text behind each key. No Snapshot ever holds it. */
export const drafts = { "sub-A": "Ship the blue one.", "sub-B": "Then ship the red one." }
/** An outcome as the Snapshot saves it: the key alone, whatever the handler returned. */
const Committed = Schema.Struct({ value: Schema.Struct({ head: Schema.String }) })
type Revision = { readonly head: string; readonly body: string }

/**
 * One Thread on its own memory engine, with the providers that `providers.ts` prints. The two places
 * where outside work would take time wait for a button: the handler, and the call that publishes.
 */
export const launch = Effect.gen(function* () {
  const finish = yield* Queue.bounded<"Commit Key" | "Conflict">(1)
  const publish = yield* Queue.bounded<void>(1)
  const submissions = new Map<string, string>(Object.entries(drafts))
  const staging = new Map<string, Revision>()
  const cells = new Map<string, Resource.SettlementCell<Revision>>([
    ["rev-0", { _tag: "Published", order: 0, value: { head: "rev-0", body: "" } }],
  ])
  const grants: string[] = []
  let held: string | null = null
  let handle: string | null = null
  let duty: string | null = null
  let conflicts = 0
  let conflicting = false

  const submission = Submission.toLayer(
    Submission.of({
      acquire: ({ key, grant }) =>
        Effect.suspend(() => {
          grants.push(grant.id)
          held = grant.id
          const text = submissions.get(key)
          if (text === undefined) return Effect.fail(SubmissionMissing.make({ key }))
          handle = key
          return Effect.succeed(text)
        }),
      release: () =>
        Effect.sync(() => {
          handle = null
        }),
      releaseGrant: ({ grant }) =>
        Effect.sync(() => {
          if (held === grant.id) held = null
        }),
      settle: ({ _tag, key }) =>
        Effect.sync(() => {
          if (_tag !== "Acknowledge") return
          submissions.delete(key)
          duty = "Ack " + key
        }),
    }),
  )
  const transcript = Transcript.toLayer(
    Transcript.of({
      prepare: ({ grant, material }) =>
        Effect.suspend(() => {
          const head = "rev-" + cells.size
          staging.set(grant.id, { head, body: material.parentHead + "\n" + material.text })
          if (!conflicting) return Effect.succeed(head)
          conflicting = false
          return Effect.fail(RevisionConflict.make({ expectedHead: material.parentHead }))
        }),
      abandon: ({ grant }) =>
        Effect.sync(() => {
          staging.delete(grant.id)
          duty = "Abandon"
        }),
      settle: (operation) =>
        Effect.gen(function* () {
          duty = "Publish " + operation.key
          yield* Queue.take(publish)
          cells.set(
            operation.key,
            Resource.orderedSettlement(cells.get(operation.key), operation, () =>
              Option.getOrThrow(Option.fromUndefinedOr(staging.get(operation.grant.id))),
            ),
          )
          staging.delete(operation.grant.id)
        }),
    }),
  )
  const live = ThreadChart.toLayer({
    activities: {
      AppendRevision: AppendRevision.of(({ input }) =>
        Queue.take(finish).pipe(
          Effect.map((answer) => {
            conflicting = answer === "Conflict"
            return { head: { parentHead: input.parentHead, text: input.text } }
          }),
        ),
      ),
    },
  }).pipe(Layer.provide([submission, transcript]), Layer.provideMerge(StatechartEngine.layerMemory))
  const engine = yield* Layer.build(Layer.fresh(live))
  const thread = (yield* Effect.provideContext(ThreadChart.client, engine))(Statechart.id("thread"))
  yield* thread.start({ head: "rev-0" })

  const reading = Effect.map(thread.snapshot, (snapshot): Reading => {
    const { head, queue } = Option.getOrThrow(snapshot.at(Thread))
    const pending = pendingKey(snapshot)
    const outcome = snapshot.activities.find(({ status }) => status === "Publishing")?.exit
    const publishing = outcome !== undefined
    const leaf = Schema.decodeUnknownSync(Leaf)(snapshot.configuration.at(-1)?.split(".").at(-1))
    const known = (key: string) => pending === key || queue.includes(key) || !submissions.has(key)
    const running = leaf === "Appending" && !publishing
    const open: Readonly<Record<Command, boolean>> = {
      "Submit A": leaf === "Idle" && !known("sub-A"),
      "Queue B": leaf !== "Idle" && !known("sub-B"),
      "Commit Key": running,
      "Settle & Ack": publishing,
      // One conflict to a run, so that the grants end at g-3.
      Conflict: running && conflicts === 0,
      Retry: leaf === "Blocked",
    }
    return {
      seq: snapshot.seq,
      leaf,
      publishing,
      head,
      pending,
      queue,
      manifest: outcome ? Schema.decodeUnknownSync(Committed)(outcome).value.head : null,
      grant: held && "g-" + (grants.indexOf(held) + 1),
      duty: duty === "Abandon" && leaf !== "Blocked" ? null : duty,
      handle,
      staged: [...staging.values()][0]?.head ?? null,
      published: [...cells.keys()],
      erased: Object.keys(drafts).filter((key) => !submissions.has(key)),
      accepts: Command.literals.filter((command) => open[command]),
    }
  })

  /** The commit is not the end of it. A call after the commit is part of what a command shows. */
  const arrived: Readonly<Record<Command, (now: Reading) => boolean>> = {
    "Submit A": ({ handle: live }) => live !== null,
    "Queue B": ({ queue }) => queue.includes("sub-B"),
    "Commit Key": ({ publishing, grant, duty: owed }) =>
      publishing && grant === null && owed !== null && owed.startsWith("Publish"),
    "Settle & Ack": ({ leaf, publishing, duty: owed, handle: live }) =>
      !publishing && owed !== null && owed.startsWith("Ack") && (leaf === "Idle" || live !== null),
    Conflict: ({ leaf, grant, staged }) => leaf === "Blocked" && grant === null && staged === null,
    Retry: ({ handle: live }) => live !== null,
  }
  const act = {
    "Submit A": thread.send.Submit({ submissionKey: "sub-A" }),
    "Queue B": thread.send.Submit({ submissionKey: "sub-B" }),
    "Commit Key": Queue.offer(finish, "Commit Key"),
    "Settle & Ack": Queue.offer(publish, undefined),
    Conflict: Effect.suspend(() => {
      conflicts++
      return Queue.offer(finish, "Conflict")
    }),
    Retry: thread.send.RetryAppend(),
  }
  /** A second press can arrive before the first one has been drawn. It changes nothing. */
  const press = (command: Command) =>
    Effect.gen(function* () {
      const before = yield* reading
      if (!before.accepts.includes(command)) return before
      yield* act[command]
      return yield* Effect.repeat(reading, {
        until: arrived[command],
        schedule: Schedule.spaced("2 millis"),
      }).pipe(Effect.timeout("5 seconds"))
    })
  return { thread, reading, press }
})

/** The first Snapshot of every run, for a page whose own engine has not been asked for anything yet. */
export const opening = Effect.scoped(Effect.flatMap(launch, ({ reading }) => reading))
