import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { runSetup } from "../src/internal/awsDatabase.js"
import { vaultCredentials } from "../src/internal/secretStore.js"
import { externalVault } from "../src/internal/vault.js"

const canary = "private-provider-token"
const owner = { motiveStack: "Stack", motiveStage: "test", motiveFqn: "Sandbox", credentials: new Map() }
const credentials = { sandboxId: "id", trafficAccessToken: Redacted.make(canary) }

it.effect("keeps mixed vault causes in process and lets pure interruption pass through", () =>
  Effect.gen(function* () {
    const write = (cause: Cause.Cause<Error>) =>
      vaultCredentials("E2B.Sandbox", credentials, {
        ...owner,
        vault: externalVault({
          read: () => Effect.die("unexpected"),
          write: () => Effect.failCause(cause),
        }),
      })
    const original = new Error(canary)
    const mixed = Cause.combine(Cause.interrupt(41), Cause.die(original))
    const error = yield* Effect.flip(write(mixed))
    expect(error).toMatchObject({
      _tag: "SandboxCredentialError",
      provider: "e2b",
      kind: "trafficAccessToken",
      reason: "WriteFailed",
    })
    const hidden = error.cause
    if (!Redacted.isRedacted(hidden)) throw new Error("Expected a private cause")
    expect(Redacted.value(hidden)).toEqual(mixed)
    expect(JSON.stringify(error)).not.toContain(canary)
    expect(Cause.pretty(Cause.fail(error))).not.toContain(canary)
    const stopped = yield* Effect.exit(write(Cause.interrupt(42)))
    if (Exit.isSuccess(stopped)) throw new Error("Expected an interruption")
    expect(Cause.interruptors(stopped.cause)).toEqual(new Set([42]))
    expect(yield* Effect.flip(vaultCredentials("E2B.Sandbox", credentials, owner))).toMatchObject({
      reason: "MissingVault",
    })
  }),
)

it.effect("redacts a vault finalizer defect when its fiber is interrupted", () =>
  Effect.gen(function* () {
    const writing = yield* Deferred.make<void>()
    const write = vaultCredentials("E2B.Sandbox", credentials, {
      ...owner,
      vault: externalVault({
        read: () => Effect.die("unexpected"),
        write: () =>
          Effect.andThen(Deferred.succeed(writing, undefined), Effect.never).pipe(
            Effect.ensuring(Effect.die(new Error(canary))),
          ),
      }),
    })
    const fiber = yield* Effect.forkChild(write)
    yield* Deferred.await(writing)
    yield* Fiber.interrupt(fiber)
    const exit = yield* Fiber.await(fiber)
    if (Exit.isSuccess(exit)) throw new Error("Expected cancellation")
    expect(Cause.hasInterrupts(exit.cause)).toBe(true)
    expect(Cause.hasDies(exit.cause)).toBe(false)
    expect(JSON.stringify(exit)).not.toContain(canary)
    expect(Cause.pretty(exit.cause)).not.toContain(canary)
  }),
)

it.effect(
  "distinguishes rejected database tasks, setup exits and polling timeouts without logging vendor data",
  () =>
    Effect.gen(function* () {
      const launched = Effect.succeed({ tasks: [{ taskArn: "id", taskDefinitionArn: "expected" }] })
      const refused = yield* Effect.flip(runSetup("other", launched, () => Effect.die("unexpected")))
      expect(refused).toMatchObject({ _tag: "DatabaseTaskLaunchError", reason: "WrongDefinition" })
      const rejected = yield* Effect.flip(
        runSetup("expected", Effect.succeed({ failures: [canary] }), () => Effect.die("unexpected")),
      )
      expect(rejected).toMatchObject({ reason: "Rejected" })
      expect(Cause.pretty(Cause.fail(rejected))).not.toContain(canary)
      const failed = yield* Effect.forkChild(
        Effect.flip(
          runSetup("expected", launched, () =>
            Effect.succeed({ tasks: [{ lastStatus: "STOPPED", containers: [{ exitCode: 17 }] }] }),
          ),
        ),
      )
      yield* TestClock.adjust("5 seconds")
      expect(yield* Fiber.join(failed)).toMatchObject({
        _tag: "DatabaseTaskFailed",
        reason: "Stopped",
        exitCode: 17,
      })
      const waiting = yield* Effect.forkChild(Effect.flip(runSetup("expected", launched, () => launched)))
      yield* TestClock.adjust("10 minutes")
      expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "DatabaseTaskTimeout", attempts: 120 })
    }),
)
