import { Effect } from "effect"
import type { Engine } from "@radiantops/motive/driver"
import { failure, unreadable, unreadableRow, type Database, type Target } from "./Database.js"

/** @internal The operation of the error for a value that cannot be saved or read. */
export const operation = unreadableRow

/** The names, IDs and numbers beside the text of a row. */
const beside = 8192

/** @internal How many bytes of text a saved row can have, so that this client can
 * read it back. SQLite has no limit. */
export const room = ({ maxMessageSize }: Pick<Database, "maxMessageSize">) =>
  maxMessageSize === undefined ? undefined : maxMessageSize - beside

/** The kinds of saved work that carry an event, an input or a result. */
const carriers = ["Send", "Discard", "Emit", "Packet", "Deliver"]
/** @internal Name a saved message or duty for the log, from the beginning of its
 * JSON. A message holds its command as JSON inside JSON. What the application has
 * saved comes after one of these fields, and only the tag of an event is read there.
 * Anything else, such as the key of a Resource, is told by its kind alone. */
export function describe(json: string) {
  const text = json.slice(0, 4000)
  const message = /^\{"id":"(?:[^"\\]|\\.)*","body":"/s.exec(text)
  const start = message ? text.slice(message[0].length).replace(/\\(.)/gs, "$1") : text
  const kind = /^\{"kind":"(\w+)"/.exec(start)?.[1] ?? "message"
  if (!carriers.includes(kind)) return kind
  const own = /^.*?"(?:confirmation|exit|journal|raw|event)":(?:\{"_tag":"[^"\\]{1,200}")?/s.exec(
    start,
  )?.[0]
  // These two have a header, which comes first.
  const header = kind === "Packet" || kind === "Deliver" ? (own ?? start) : ""
  const tag = /"packet":\{[^{}]*"_tag":"(\w+)"/.exec(header)?.[1]
  const what = tag === "Finish" ? "Activity result" : tag === "ChildOutcome" ? "result" : (tag ?? kind)
  const name = own && /"(?:address":|(?:raw|event)":\{"_tag":)"([^"\\]{1,200})"/.exec(own)?.[1]
  return name === undefined ? what : what + " " + JSON.stringify(name)
}
const placeOf = ({ chartName, instanceId }: Target) => JSON.stringify([chartName, instanceId])

/** @internal The size of these texts if a row cannot hold them, and what it can hold. */
export function excess(db: Pick<Database, "maxMessageSize">, texts: readonly string[]) {
  const max = room(db)
  // A UTF-16 unit takes at most three bytes, so only long text has to be counted.
  if (max === undefined || texts.reduce((sum, text) => sum + text.length, 0) * 3 <= max) return
  const bytes = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0)
  return bytes > max ? { bytes, max } : undefined
}

/** @internal Refuse a value that this PostgreSQL client could save but not read
 * back. The reader's connection would close, again and again. */
export function check(
  db: Database,
  target: Target,
  what: () => string,
  ...texts: readonly string[]
): Effect.Effect<void, Engine.StorageError> {
  const over = excess(db, texts)
  if (!over) return Effect.void
  const name = what()
  // A discarded event has no caller to receive the error.
  return Effect.andThen(
    Effect.logWarning(
      `${operation} for ${placeOf(target)}. Its ${name} takes ${over.bytes} bytes. At most ${over.max} fit.`,
    ),
    Effect.fail(failure(target, operation, name)),
  )
}

/** @internal Tell the operator about a machine that this server cannot open. A
 * server with a higher limit has saved its state. */
export const tellState = (db: Database, target: Target) =>
  Effect.logError(
    `Cannot read the saved state of ${placeOf(target)}. This server reads at most ${room(db)} bytes. The machine and its work stay saved. To go on, raise maxMessageSize on every server and restart them.`,
  ).pipe(Effect.annotateLogs({ ...target }))

export interface Unread {
  readonly id: string
  readonly size: number
  /** The beginning of its JSON. */
  readonly start: string
}
/** @internal Tell the operator about something that this server leaves saved. */
export const tell = (db: Database, target: Target, { id, size, start }: Unread, what = describe(start)) =>
  Effect.logError(
    `Cannot read the saved ${what} for ${placeOf(target)}. It takes ${size} bytes, and this server reads at most ${room(db)}. It stays saved. To deliver it, raise maxMessageSize on every server and restart them.`,
  ).pipe(Effect.annotateLogs({ ...target, id }))
export { unreadable }
