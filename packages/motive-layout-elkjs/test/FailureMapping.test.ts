import { it } from "@effect/vitest"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import * as Provider from "@radiantops/motive-layout-elkjs/LayoutElkjs"
import * as Layout from "@radiantops/motive-ui/Layout"
import { Array as Arr, Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { afterEach, expect, vi } from "vitest"
import type { ElkCommand } from "../src/internal/elk-types.js"
import { id, reenteringRequest, representativeRequest, request } from "./support/request.js"

const imports = vi.hoisted(() => {
  const observed = { workers: 0 }
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        observed.workers++
        throw new Error("Module import must not acquire a Worker")
      }
    },
  )
  return observed
})

afterEach(() => {
  vi.unstubAllGlobals()
})

class Port implements Provider.ElkWorkerPort {
  readonly commands: Array<ElkCommand> = []
  readonly bothPosted = Deferred.makeUnsafe<void>()
  terminations = 0
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onmessageerror: ((event: { readonly data: unknown }) => void) | null = null
  onerror: ((event: { readonly message: string }) => void) | null = null

  receive(data: unknown) {
    this.onmessage?.({ data })
  }
  reply(command: ElkCommand) {
    if (command.cmd === "register") this.receive({ id: command.id })
  }
  postMessage(command: ElkCommand) {
    this.commands.push(command)
    this.reply(command)
    if (this.commands.length === 3) Deferred.doneUnsafe(this.bothPosted, Effect.void)
  }
  terminate() {
    this.terminations++
  }
}

const layoutFailure = (input = representativeRequest()) =>
  Effect.flatMap(Layout.Layout, (service) => Effect.flip(service.layout(input)))
const layerFor = (port: Port, options: Provider.Options = {}) =>
  Provider.layerWith({ ...options, workerFactory: () => port })

it("creates no workers on either public import or when describing a layer", () => {
  expect(LayoutElkjs.layer).toBe(Provider.layer)
  expect(imports.workers).toBe(0)
  const factory = vi.fn<() => Port>(() => new Port())
  expect(Provider.layerWith({ workerFactory: factory })).toBeDefined()
  expect(factory).not.toHaveBeenCalled()
})

it.effect("acquires one worker in scope and releases it on scope close, even without a layout", () =>
  Effect.gen(function* () {
    const worker = new Port()
    const factory = vi.fn<() => Port>(() => worker)
    const service = yield* Effect.gen(function* () {
      const first = yield* Layout.Layout
      const second = yield* Layout.Layout
      expect(first).toBe(second)
      expect(factory).toHaveBeenCalledTimes(1)
      expect(worker.terminations).toBe(0)
      return first
    }).pipe(Effect.provide(LayoutElkjs.layerWith({ workerFactory: factory })))
    expect(worker.terminations).toBe(1)
    expect(worker.onmessage).toBeNull()
    expect(worker.onmessageerror).toBeNull()
    expect(worker.onerror).toBeNull()
    expect((yield* Effect.flip(service.layout(representativeRequest())))._tag).toBe("LayoutUnavailable")
  }),
)

it.effect("reports a missing Worker as LayoutUnavailable without a fallback", () =>
  Effect.gen(function* () {
    vi.stubGlobal("Worker", undefined)
    const error = yield* layoutFailure().pipe(Effect.provide(Provider.layer))
    expect(error._tag).toBe("LayoutUnavailable")
    expect(error.generation.value).toBe(7)
    expect(error.reason).toContain("Worker")
  }),
)

it.effect("reports worker construction failure without failing layer acquisition", () =>
  Effect.gen(function* () {
    const error = yield* layoutFailure().pipe(
      Effect.provide(
        Provider.layerWith({
          workerFactory: () => {
            throw new Error("module blocked")
          },
        }),
      ),
    )
    expect(error._tag).toBe("LayoutUnavailable")
    expect(error.reason).toContain("module blocked")
  }),
)

it.effect("rejects nonpositive or nonfinite deadlines before creating a worker", () =>
  Effect.gen(function* () {
    const factory = vi.fn<() => Port>(() => new Port())
    for (const requestTimeoutMs of [0, -1, Number.NaN, Infinity]) {
      const error = yield* layoutFailure().pipe(
        Effect.provide(Provider.layerWith({ requestTimeoutMs, workerFactory: factory })),
      )
      expect(error._tag).toBe("LayoutUnavailable")
      expect(error.reason).toContain("positive finite")
    }
    expect(factory).not.toHaveBeenCalled()
  }),
)

it.effect("validates class fields recursively and retains the request generation on schema rejection", () =>
  Effect.gen(function* () {
    const port = new Port()
    // Answer even an unexpected layout so a missing validator fails here on
    // the error channel, without waiting for an unrelated worker deadline.
    port.reply = ({ cmd, id }) =>
      port.receive(cmd === "register" ? { id } : { id, error: "Invalid request reached ELK" })
    const corruptions: ReadonlyArray<(input: Layout.LayoutRequest) => void> = [
      (input) => Object.assign(input.viewport, { height: 0 }),
      (input) => Object.assign(input.viewport, { width: -1 }),
      (input) => Object.assign(input.viewport, { padding: -1 }),
      (input) => Object.assign(Arr.getUnsafe(input.roots, 0).size, { width: 0 }),
      (input) =>
        Object.assign(Arr.getUnsafe(Arr.getUnsafe(input.roots, 0).children, 0).size, { height: Infinity }),
      (input) => Object.assign(Arr.getUnsafe(input.transitions, 0), { routing: { _tag: "BadRouting" } }),
      (input) => Object.assign(input, { anatomySignature: 42 }),
    ]
    for (const corrupt of corruptions) {
      const input = representativeRequest()
      corrupt(input)
      const error = yield* layoutFailure(input).pipe(Effect.provide(layerFor(port)))
      expect(error._tag).toBe("InvalidLayoutInput")
      expect(error.generation).toBeInstanceOf(Layout.LayoutGeneration)
      expect(error.generation.value).toBe(7)
      expect(error.reason.length).toBeGreaterThan(0)
    }
    expect(port.commands.every((value) => value.cmd === "register")).toBe(true)
  }),
)

it.effect("uses a valid zero generation when the supplied generation itself is invalid", () =>
  Effect.gen(function* () {
    for (const generation of [null, undefined, { value: -1 }, { value: "bad" }]) {
      const input = representativeRequest()
      Object.assign(input, { generation })
      const error = yield* layoutFailure(input).pipe(Effect.provide(Provider.layer))
      expect(error._tag).toBe("InvalidLayoutInput")
      expect(error.generation).toBeInstanceOf(Layout.LayoutGeneration)
      expect(error.generation.value).toBe(0)
    }
  }),
)

it.effect("maps translation errors to LayoutFailed before sending either candidate", () =>
  Effect.gen(function* () {
    const input = reenteringRequest(false)
    Object.assign(Arr.getUnsafe(input.transitions, 0), {
      routing: { _tag: "Reentering", reentryPortId: id("target:in") },
    })
    const port = new Port()
    const error = yield* layoutFailure(input).pipe(Effect.provide(layerFor(port)))
    expect(error._tag).toBe("LayoutFailed")
    expect(error.generation.value).toBe(12)
    expect(error.reason).toContain("proper-descendant")
    expect(port.commands.map((value) => value.cmd)).toEqual(["register"])
  }),
)

it.effect("surfaces registration rejection and never sends an unregistered layout", () =>
  Effect.gen(function* () {
    const port = new Port()
    port.reply = ({ id }) => port.receive({ id, error: new Error("registration denied") })
    const error = yield* layoutFailure().pipe(Effect.provide(layerFor(port)))
    expect(error._tag).toBe("LayoutFailed")
    expect(error.reason).toContain("registration denied")
    expect(port.commands.map((value) => value.cmd)).toEqual(["register"])
  }),
)

it.effect("preserves nested GWT rejection messages without exposing the Java exception object", () =>
  Effect.gen(function* () {
    const port = new Port()
    const nested = new Error("broken edge")
    const rejection = {
      message: "layout rejected",
      __java$exception: { cause: { backingJsObject: nested } },
    }
    Object.assign(nested, { __java$exception: { cause: { backingJsObject: rejection } } })
    port.reply = ({ id, cmd }) => port.receive(cmd === "register" ? { id } : { id, error: rejection })
    const failure = yield* layoutFailure().pipe(Effect.provide(layerFor(port)))
    expect(failure._tag).toBe("LayoutFailed")
    expect(failure.reason).toBe("layout rejected: broken edge")
    expect(failure.generation.value).toBe(7)
  }),
)

it.effect("maps a synchronous post failure, corrupt graph, and malformed envelope to LayoutFailed", () =>
  Effect.gen(function* () {
    for (const reply of [
      () => {
        throw new Error("clone failed")
      },
      (port: Port, id: number) => port.receive({ id, data: { id: 999 } }),
      (port: Port) => port.receive({ wrong: "id" }),
    ]) {
      const port = new Port()
      port.reply = ({ id, cmd }) => (cmd === "register" ? port.receive({ id }) : reply(port, id))
      const error = yield* layoutFailure().pipe(Effect.provide(layerFor(port)))
      expect(error._tag).toBe("LayoutFailed")
      expect(error.generation.value).toBe(7)
      expect(error.reason.length).toBeGreaterThan(0)
    }
  }),
)

it.effect("retires a crashed worker and runs the next layout on a fresh port", () =>
  Effect.gen(function* () {
    for (const kind of ["error", "messageerror"]) {
      const port = new Port()
      const replacement = new Port()
      replacement.reply = (command) =>
        replacement.receive(
          command.cmd === "register" ? { id: command.id } : { id: command.id, data: command.graph },
        )
      const factory = vi.fn<() => Port>(() => replacement).mockReturnValueOnce(port)
      yield* Effect.gen(function* () {
        const service = yield* Layout.Layout
        const pending = yield* Effect.forkChild(layoutFailure())
        yield* Deferred.await(port.bothPosted)
        if (kind === "error") port.onerror?.({ message: "worker crashed" })
        else port.onmessageerror?.({ data: null })
        const failure = yield* Fiber.join(pending)
        expect(failure._tag).toBe("LayoutUnavailable")
        expect(failure.generation.value).toBe(7)
        expect(failure.reason).toContain(kind === "error" ? "worker crashed" : "deserialize")
        expect(port.terminations).toBe(1)
        expect(port.onmessage).toBeNull()
        expect(factory).toHaveBeenCalledTimes(1)
        const next = yield* service.layout(request(8, "replacement", [], []))
        expect(next.generation.value).toBe(8)
        expect(next.anatomySignature).toBe("replacement")
        expect(factory).toHaveBeenCalledTimes(2)
        expect(port.commands).toHaveLength(3)
      }).pipe(Effect.provide(Provider.layerWith({ workerFactory: factory })))
      expect(port.terminations).toBe(1)
      expect(replacement.terminations).toBe(1)
    }
  }),
)

it.effect("retries worker creation after a crash during registration and a failed replacement", () =>
  Effect.gen(function* () {
    const stalled = new Port()
    stalled.reply = () => {}
    const ready = new Port()
    ready.reply = (command) =>
      ready.receive(
        command.cmd === "register" ? { id: command.id } : { id: command.id, data: command.graph },
      )
    const factory = vi
      .fn<() => Port>(() => ready)
      .mockReturnValueOnce(stalled)
      .mockImplementationOnce(() => {
        throw new Error("cannot start replacement")
      })
    yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      const pending = yield* Effect.forkChild(layoutFailure(), { startImmediately: true })
      stalled.onerror?.({ message: "registration crashed" })
      expect(yield* Fiber.join(pending)).toMatchObject({
        _tag: "LayoutUnavailable",
        reason: "registration crashed",
      })
      expect(yield* layoutFailure()).toMatchObject({
        _tag: "LayoutUnavailable",
        reason: "cannot start replacement",
      })
      const result = yield* service.layout(request(8, "retry", [], []))
      expect(result.anatomySignature).toBe("retry")
    }).pipe(Effect.provide(Provider.layerWith({ workerFactory: factory })))
    expect(factory).toHaveBeenCalledTimes(3)
    expect(stalled.terminations).toBe(1)
    expect(ready.terminations).toBe(1)
  }),
)

it.effect("times out at exactly 30,000ms by default or at the configured deadline on TestClock", () =>
  Effect.gen(function* () {
    for (const options of [{}, { requestTimeoutMs: 125 }]) {
      const duration = options.requestTimeoutMs ?? 30_000
      const port = new Port()
      yield* Effect.gen(function* () {
        const pending = yield* Effect.forkChild(layoutFailure())
        yield* Deferred.await(port.bothPosted)
        yield* TestClock.adjust(duration - 1)
        expect(pending.pollUnsafe()).toBeUndefined()
        yield* TestClock.adjust(1)
        expect(pending.pollUnsafe(), "layout must settle at the deadline").toBeDefined()
        const failure = yield* Fiber.join(pending)
        expect(failure._tag).toBe("LayoutFailed")
        expect(failure.reason).toContain(`within ${duration}ms`)
        expect(failure.generation.value).toBe(7)
      }).pipe(Effect.provide(layerFor(port, options)))
      expect(port.terminations).toBe(1)
    }
  }),
)

it.effect("includes a stalled registration in the same deadline", () =>
  Effect.gen(function* () {
    const port = new Port()
    port.reply = () => {}
    yield* Effect.gen(function* () {
      const pending = yield* Effect.forkChild(layoutFailure())
      yield* TestClock.adjust(100)
      const error = yield* Fiber.join(pending)
      expect(error._tag).toBe("LayoutFailed")
      expect(error.reason).toContain("within 100ms")
      expect(port.commands.map(({ cmd }) => cmd)).toEqual(["register"])
    }).pipe(Effect.provide(layerFor(port, { requestTimeoutMs: 100 })))
  }),
)

it.effect("ignores delayed replies after interruption or timeout while a later generation is pending", () =>
  Effect.gen(function* () {
    for (const cancel of [true, false]) {
      const port = new Port()
      const nextPosted = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        const service = yield* Layout.Layout
        const first = yield* Effect.forkChild(layoutFailure())
        yield* Deferred.await(port.bothPosted)
        if (cancel) yield* Fiber.interrupt(first)
        else {
          yield* TestClock.adjust(50)
          expect((yield* Fiber.join(first))._tag).toBe("LayoutFailed")
        }
        port.reply = ({ id }) => {
          if (id === 4) Deferred.doneUnsafe(nextPosted, Effect.void)
        }
        const next = yield* Effect.forkChild(service.layout(request(8, "replacement", [], [])))
        yield* Deferred.await(nextPosted)
        port.receive({ id: 1, error: new Error("late") })
        port.receive({ id: 2, data: {} })
        for (const command of port.commands.slice(3).reverse()) {
          if (command.cmd === "layout") port.receive({ id: command.id, data: command.graph })
        }
        const result = yield* Fiber.join(next)
        expect(result.generation.value).toBe(8)
        expect(result.anatomySignature).toBe("replacement")
        expect(result.decision.direction).toBe("down")
      }).pipe(Effect.provide(layerFor(port, { requestTimeoutMs: 50 })))
    }
  }),
)

it.effect("shares explicit disposal across concurrent callers and refuses later work", () =>
  Effect.gen(function* () {
    const port = new Port()
    yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      const [first, second] = yield* Effect.all([service.dispose, service.dispose], { concurrency: 2 })
      expect(first._tag).toBe("LayoutDisposed")
      expect(second).toBe(first)
      expect(yield* service.dispose).toBe(first)
      const failure = yield* layoutFailure()
      expect(failure._tag).toBe("LayoutUnavailable")
      expect(failure.generation.value).toBe(7)
      expect(port.commands).toHaveLength(1)
    }).pipe(Effect.provide(layerFor(port)))
    expect(port.terminations).toBe(1)
  }),
)

it.effect("settles in-flight work when the provider is disposed", () =>
  Effect.gen(function* () {
    const port = new Port()
    yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      const pending = yield* Effect.forkChild(layoutFailure())
      yield* Deferred.await(port.bothPosted)
      yield* service.dispose
      const failure = yield* Fiber.join(pending)
      expect(failure.reason).toContain("disposed")
      expect(failure.generation.value).toBe(7)
    }).pipe(Effect.provide(layerFor(port)))
    expect(port.terminations).toBe(1)
  }),
)

it.effect("caches LayoutDisposalFailed if terminate throws and still closes admission", () =>
  Effect.gen(function* () {
    const port = new Port()
    port.terminate = () => {
      port.terminations++
      throw new Error("termination failed")
    }
    yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      const failure = yield* Effect.flip(service.dispose)
      expect(failure._tag).toBe("LayoutDisposalFailed")
      expect(failure.reason).toContain("termination failed")
      expect(yield* Effect.flip(service.dispose)).toBe(failure)
      expect((yield* layoutFailure())._tag).toBe("LayoutUnavailable")
    }).pipe(Effect.provide(layerFor(port)))
    expect(port.terminations).toBe(1)
  }),
)

it.effect("terminates a newly acquired port if installing its message handler fails", () =>
  Effect.gen(function* () {
    const port = new Port()
    Object.defineProperty(port, "onmessage", {
      set() {
        throw new Error("cannot bind message handler")
      },
    })
    const failure = yield* layoutFailure().pipe(Effect.provide(layerFor(port)))
    expect(failure._tag).toBe("LayoutUnavailable")
    expect(failure.reason).toContain("cannot bind message handler")
    expect(port.terminations).toBe(1)
  }),
)

it.effect("still terminates a worker if removing its message handler fails", () =>
  Effect.gen(function* () {
    const port = new Port()
    yield* Effect.gen(function* () {
      const service = yield* Layout.Layout
      Object.defineProperty(port, "onmessage", {
        set() {
          throw new Error("cannot remove message handler")
        },
      })
      const failure = yield* Effect.flip(service.dispose)
      expect(failure._tag).toBe("LayoutDisposalFailed")
      expect(failure.reason).toContain("cannot remove message handler")
    }).pipe(Effect.provide(layerFor(port)))
    expect(port.terminations).toBe(1)
  }),
)
