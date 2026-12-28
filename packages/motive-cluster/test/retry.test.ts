import { expect, it } from "@effect/vitest"
import { Cause, Effect } from "effect"
import { SqlError } from "effect/sql"
import { Engine } from "@radiantops/motive/driver"
import { disposition, held, saveRefused } from "../src/Retry.js"
import { remember, storageFailure } from "../src/Runtime.js"

const owner = { chartName: "File", instanceId: "one" }
// @effect-diagnostics-next-line unstableApiUsage:off
const unknown = (cause: unknown) => new SqlError.SqlError({ reason: new SqlError.UnknownError({ cause }) })
// @effect-diagnostics-next-line unstableApiUsage:off
const timeout = new SqlError.SqlError({ reason: new SqlError.StatementTimeoutError({ cause: "slow" }) })
const offline = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: "closed" }) })

it("classifies extended SQLite codes and distinguishes schema errors from bad JSON", () => {
  for (const [errcode, message, policy] of [
    [1, "no such table", "Unbounded"],
    [1, "table has no column named x", "Unbounded"],
    [1, "syntax error", "Unbounded"],
    [1, "malformed JSON", "Bounded"],
    [8 | (2 << 8), "read only", "Unbounded"],
    [13, "full", "Unbounded"],
    [18, "too large", "Terminal"],
    [20, "type mismatch", "Terminal"],
    [101, "other", "Bounded"],
  ] as const) {
    expect(disposition(unknown({ errcode, message }))._tag).toBe(policy)
  }
})

it("distinguishes PostgreSQL outages, data refusals and timeouts", () => {
  for (const code of ["53100", "53300", "57P01", "25006", "3D000", "3F000"])
    expect(disposition(unknown({ code }))._tag).toBe("Unbounded")
  for (const code of ["22001", "54000"]) expect(disposition(unknown({ code }))._tag).toBe("Terminal")
  for (const error of [unknown({}), unknown({ code: "XX000" }), timeout])
    expect(disposition(error)).toEqual({ _tag: "Bounded", maxAttempts: 100 })
})

it("an outage anywhere in the original cause keeps the command alive", () => {
  const mixed = Cause.fromReasons([Cause.makeFailReason(timeout), Cause.makeDieReason(offline)])
  const error = remember(new Engine.InstanceNotStarted(owner), mixed)
  expect(disposition(error)._tag).toBe("Unbounded")
  expect(saveRefused(storageFailure(owner, mixed)!)).toBe(false)
  expect(saveRefused(storageFailure(owner, Cause.fail(timeout))!)).toBe(true)
  expect(
    disposition({
      get cause() {
        throw new Error("unreadable")
      },
    })._tag,
  ).toBe("Terminal")
})

it.effect("a held command at the limit can wait out an outage before its last try", () =>
  Effect.gen(function* () {
    const tries = new Map([["id", 99]])
    const stopped = new Set<string>()
    const run = (error: SqlError.SqlError) =>
      held(
        owner,
        {},
        "id",
        tries,
        stopped,
        () => Effect.void,
        Effect.fail(storageFailure(owner, Cause.fail(error))!),
      )
    expect((yield* Effect.flip(run(offline)))._tag).toBe("StorageError")
    expect(tries.get("id")).toBe(99)
    expect(yield* run(timeout)).toEqual({ type: "Stale" })
    expect(tries.has("id")).toBe(false)
  }),
)
