import { Activity, Retry, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Context, Deferred, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect"

const RenderFailed = Schema.TaggedStruct("RenderFailed", {
  reason: Schema.String,
})

const Reenter = Schema.TaggedStruct("Reenter", {})

export const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ variant: Schema.String, width: Schema.Int }),
  success: Schema.String,
  error: RenderFailed,
})

const Hero = RenderAsset.as("Hero")
export const Thumbnail = RenderAsset.as("Thumbnail")

const RetryRender = Retry.make("RetryRender", {
  input: Schema.Struct({ maxRetries: Schema.Int }),
})

const rules = Rules.of<typeof AssetRelease>()

class AssetRelease extends State.Compound<AssetRelease>()("AssetRelease") {
  static states = States.make(() => [Rendering, Ready, Failed])
}

class Rendering extends State.Atomic<Rendering>()("Rendering", {
  heroFile: Schema.Option(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
  thumbnailFile: Schema.Option(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
  thumbnailWarning: Schema.Option(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
}) {
  static rules = rules(this, ({ always, invoke, on }) => [
    invoke(Hero, () => ({ variant: "hero", width: 1600 })).retry(RetryRender, () => ({
      maxRetries: 2,
    })),
    invoke(Thumbnail, () => ({ variant: "thumbnail", width: 320 })).retry(RetryRender, () => ({
      maxRetries: 1,
    })),

    on(Reenter, Rendering).reenter(),
    on(Hero.Done).update(Rendering, ({ event }) => ({
      heroFile: Option.some(event.value),
    })),
    on(Hero.Error, Failed, ({ event }) => ({ reason: event.error.reason })),

    on(Thumbnail.Done).update(Rendering, ({ event }) => ({
      thumbnailFile: Option.some(event.value),
    })),
    on(Thumbnail.Error).update(Rendering, ({ event }) => ({
      thumbnailWarning: Option.some(event.error.reason),
    })),

    always(Ready, ({ state }) => ({
      heroFile: Option.getOrThrow(state.heroFile),
      thumbnailFile: state.thumbnailFile,
      thumbnailWarning: state.thumbnailWarning,
    })).when(
      ({ state }) =>
        Option.isSome(state.heroFile) &&
        (Option.isSome(state.thumbnailFile) || Option.isSome(state.thumbnailWarning)),
    ),
  ])
}

class Ready extends State.Atomic<Ready>()("Ready", {
  heroFile: Schema.String,
  thumbnailFile: Schema.Option(Schema.String),
  thumbnailWarning: Schema.Option(Schema.String),
}) {}

class Failed extends State.Atomic<Failed>()("Failed", {
  reason: Schema.String,
}) {}

export const AssetReleaseChart = Statechart.make(AssetRelease, { accepts: [Reenter] })

interface Invocation {
  readonly address: { readonly statePath: string; readonly occurrence: string }
  readonly input: typeof RenderAsset.spec.input.Type
  readonly ref: string
  readonly arming: number
  readonly attempt: number
  readonly limit: number
}
interface Pending extends Invocation {
  readonly gate: Deferred.Deferred<string, typeof RenderFailed.Type>
}

export const openRelease = Effect.gen(function* () {
  const calls: Invocation[] = []
  const pending = yield* Queue.bounded<Pending>(2)
  const live = AssetReleaseChart.toLayer({
    activities: {
      RenderAsset: RenderAsset.of(({ address, input, subject }) =>
        Effect.gen(function* () {
          const { ref, attempt } = subject
          // Number distinct work refs per occurrence. A retry can advance the chart sequence.
          const previous = calls.findLast((call) => call.address.occurrence === address.occurrence)
          const arming = previous?.ref === ref ? previous.arming : (previous?.arming ?? 0) + 1
          const { maxRetries } = yield* Schema.decodeUnknownEffect(RetryRender.spec.input)(
            subject.retryInput,
          ).pipe(Effect.orDie)
          const call = { address, input, ref, arming, attempt, limit: maxRetries + 1 }
          const gate = yield* Deferred.make<string, typeof RenderFailed.Type>()
          calls.push(call)
          yield* Queue.offer(pending, { ...call, gate })
          return yield* Deferred.await(gate)
        }),
      ),
    },
    retries: { RetryRender: ({ input }) => Schedule.recurs(input.maxRetries) },
  }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))
  const services = yield* Layer.build(live)
  const engine = Context.get(services, StatechartEngine.StatechartEngine)
  const client = (yield* Effect.provide(AssetReleaseChart.client, services))(Statechart.id("release"))
  yield* client.start()

  // The engine commits the running member before the handler enters. Wait for
  // both sides of that handoff before enabling a control for this attempt.
  const active = new Map<string, Pending>()
  let lastRendering: Rendering | undefined
  const step = Effect.fnUntraced(function* (command: string, target?: string) {
    const [action, name] = command.split(":")
    const call = name && active.get(name)
    if (command === "Reenter") {
      yield* client.send.Reenter()
      active.clear()
    } else if (
      call &&
      (target === undefined || target === call.arming + ":" + call.attempt) &&
      (action === "Fail" || action === "Resolve")
    ) {
      const { input, gate } = call
      if (action === "Fail")
        yield* Deferred.fail(gate, RenderFailed.make({ reason: input.variant + " unavailable" }))
      else yield* Deferred.succeed(gate, input.variant + "-" + input.width + ".webp")
      active.delete(call.address.occurrence)
      yield* engine.changes(AssetReleaseChart.name, client.id).pipe(
        Stream.filter(({ snapshot }) => {
          const member = snapshot.activities.find((m) => m.ref === call.ref)
          return (
            !member ||
            member.status === "Settled" ||
            (member.status === "Running" && member.attempt > call.attempt)
          )
        }),
        Stream.runHead,
      )
    }

    const frame = yield* client.snapshot
    const running = frame.activities.filter((m) => m.status === "Running")
    if (!running.length) active.clear()
    while (active.size < running.length) {
      const next = yield* Queue.take(pending)
      active.set(next.address.occurrence, next)
    }
    const rendering = Option.getOrUndefined(frame.at(Rendering))
    const ready = Option.getOrUndefined(frame.at(Ready))
    const failed = Option.getOrUndefined(frame.at(Failed))
    // Failed retains only the reason. Keep a previously committed thumbnail
    // result visible when Hero fails after Thumbnail has already finished.
    if (rendering) lastRendering = rendering
    const state = rendering ?? ready ?? lastRendering
    const heroFile = ready?.heroFile ?? (rendering && Option.getOrUndefined(rendering.heroFile))
    const thumbnailFile = state && Option.getOrUndefined(state.thumbnailFile)
    const thumbnailWarning = state && Option.getOrUndefined(state.thumbnailWarning)
    const cards = [Hero.name, Thumbnail.name].map((site) => {
      const last = calls.findLast((entry) => entry.address.occurrence === site)!
      const hero = site === Hero.name
      const file = hero ? heroFile : thumbnailFile
      const error = hero ? failed?.reason : thumbnailWarning
      const enabled = active.has(site)
      const status = enabled
        ? last.attempt > 1
          ? "Retrying"
          : "Running"
        : error
          ? "Error"
          : file
            ? "Done"
            : "Cancelled"
      return {
        ...last,
        site,
        enabled,
        status,
        result: error ?? file,
        field: hero ? (error ? "reason" : "heroFile") : error ? "thumbnailWarning" : "thumbnailFile",
      }
    })
    return { phase: frame.configuration.at(-1)!, cards, calls: calls.slice() }
  })
  return (command: string, target?: string) => step(command, target).pipe(Effect.timeout("5 seconds"))
})
export type Release = Effect.Success<ReturnType<Effect.Success<typeof openRelease>>>
