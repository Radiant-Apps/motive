import * as Modal from "@alchemy.run/modal"
import { Credentials } from "@alchemy.run/modal/Credentials"
import { Unowned } from "alchemy/AdoptPolicy"
import { HttpClient } from "effect/http"
import { isResolved } from "alchemy/Diff"
import type { ProviderService } from "alchemy/Provider"
import { sha256Object } from "alchemy/Util/sha256"
import { Effect, Option } from "effect"
import { currentDeployment, registration, type Owner, type Registrations } from "./managed.js"
import { createHash } from "node:crypto"

interface ManagedSandbox extends Modal.SandboxAttributes, Owner {
  readonly motiveManaged: true
  readonly motiveSandboxId: string
  readonly motiveTimeoutSeconds: number
  readonly motiveEnvRevision: string
  readonly motiveRevision: string
}

function managed(output: Modal.SandboxAttributes | undefined): output is ManagedSandbox {
  return output !== undefined && "motiveManaged" in output && output.motiveManaged === true
}

function ownerTags(owner: Owner) {
  return {
    "motive::managed": "true",
    "motive::stack": owner.motiveStack,
    "motive::stage": owner.motiveStage,
    "motive::fqn": owner.motiveFqn,
  }
}

function target(attrs: Modal.SandboxAttributes): Modal.SandboxTarget {
  return {
    appId: attrs.appId,
    imageId: attrs.imageId,
    ...(attrs.environment === undefined ? {} : { environment: attrs.environment }),
    program: {
      secretId: attrs.secretId,
      command: attrs.command,
      port: attrs.port,
      mounts: attrs.mounts,
    },
  }
}

function running(ops: Modal.SandboxOps, attrs: Modal.SandboxAttributes, owner: Owner) {
  const tags = ownerTags(owner)
  return Modal.listSandboxes(ops, target(attrs), { tags, includeFinished: false }).pipe(
    // Never terminate an unrelated sandbox even if a backend ignores its filter.
    Effect.map((boxes) =>
      boxes.filter((box) => Object.entries(tags).every(([key, value]) => box.tags[key] === value)),
    ),
  )
}

// The collection supplies these services even when Destroy skips the app.
// Resolve them at lifecycle time so a shared registration never borrows auth
// from the stack that installed it.
const operations = Effect.gen(function* () {
  const credentials = Option.getOrUndefined(yield* Effect.serviceOption(Credentials))
  const http = Option.getOrUndefined(yield* Effect.serviceOption(HttpClient.HttpClient))
  if (!credentials || !http) return yield* Effect.die(new Error("Missing Modal provider services"))
  return yield* Modal.SandboxOps.pipe(
    Effect.provideService(Credentials, credentials),
    Effect.provideService(HttpClient.HttpClient, http),
  )
})

// The env contains only public values and per-slot scrypt markers here.
function revisionOf(env: Record<string, unknown> = {}) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        Object.keys(env)
          .sort()
          .map((key) => [key, env[key]]),
      ),
    )
    .digest("hex")
}

type Lifecycle = ProviderService<Modal.Sandbox>
export function modalLifecycle(original: Lifecycle, declarations: Registrations["Service"]): Lifecycle {
  const settingsFor = (fqn: string) => registration(declarations, "Modal.Sandbox", fqn)
  const provider: Lifecycle = { ...original }
  if (original.modes)
    provider.modes = {
      live: Effect.map(original.modes.live, (service) => modalLifecycle(service, declarations)),
      local: Effect.map(original.modes.local, (service) => modalLifecycle(service, declarations)),
    }

  provider.diff = (input) =>
    Effect.gen(function* () {
      const base = original.diff ? yield* original.diff(input) : undefined
      if (base !== undefined) return base
      const settings = yield* settingsFor(input.fqn)
      if (!settings) return undefined
      const { news, output } = input
      const update = { action: "update" } as const
      if (
        !managed(output) ||
        !output.motiveSandboxId ||
        output.motiveTimeoutSeconds !== settings.timeoutSeconds ||
        !isResolved<Modal.SandboxProps>(news) ||
        output.motiveEnvRevision !== revisionOf(news.env)
      )
        return update
      const live = yield* running(yield* operations, output, settings)
      if (!live.some((box) => box.sandboxId === output.motiveSandboxId)) return update
      if (live.length > 1 || live[0]?.tags["motive::revision"] !== output.motiveRevision) return update
      return undefined
    })

  provider.read = (input) =>
    Effect.gen(function* () {
      const base = original.read ? yield* original.read(input) : undefined
      if (base === undefined) return undefined
      const settings = yield* settingsFor(input.fqn)
      if (!settings || !managed(input.output) || Unowned.is(base)) return base
      const live = yield* running(yield* operations, base, settings)
      const id = input.output.motiveSandboxId
      return live.some((box) => box.sandboxId === id) ? { ...input.output, ...base } : undefined
    })

  provider.reconcile = (input) =>
    Effect.gen(function* () {
      const attrs = yield* original.reconcile(input)
      const settings = yield* settingsFor(input.fqn)
      if (!settings?.timeoutSeconds || Unowned.is(attrs)) return attrs
      const ops = yield* operations
      const { motiveStack, motiveStage, motiveFqn, timeoutSeconds } = settings
      const envRevision = revisionOf(input.news.env)
      const revision = yield* sha256Object({
        imageId: attrs.imageId,
        secretId: attrs.secretId,
        mounts: attrs.mounts,
        timeoutSeconds,
        envRevision,
      })
      const live = yield* running(ops, attrs, settings)
      // A successful create may have lost its state write. Adopt it on retry
      // and stop stale generations before starting a new runner at this address.
      const keep = live.find((box) => box.tags["motive::revision"] === revision)
      const program = target(attrs)
      for (const box of live) {
        if (box.sandboxId !== keep?.sandboxId)
          yield* Modal.sandboxHandle(ops, box.sandboxId, program).terminate()
      }
      const sandbox =
        keep ??
        (yield* Modal.createSandbox(ops, program, {
          timeout: timeoutSeconds,
          tags: { ...ownerTags(settings), "motive::revision": revision },
        }))
      return {
        ...attrs,
        motiveManaged: true,
        motiveSandboxId: sandbox.sandboxId,
        motiveTimeoutSeconds: timeoutSeconds,
        motiveEnvRevision: envRevision,
        motiveRevision: revision,
        motiveStack,
        motiveStage,
        motiveFqn,
      } satisfies ManagedSandbox
    })

  provider.delete = (input) =>
    Effect.gen(function* () {
      const { output } = input
      // On scale-down there is no declaration for the removed replica. Its
      // persisted owner, not membership in the new desired set, authorizes cleanup.
      if (managed(output) && !Unowned.is(output)) {
        const scope = yield* currentDeployment
        if (
          !scope ||
          output.motiveStack !== scope.name ||
          output.motiveStage !== scope.stage ||
          output.motiveFqn !== input.fqn
        )
          return yield* Effect.die(new Error("Modal sandbox owner mismatch"))
        const ops = yield* operations
        const program = target(output)
        for (const box of yield* running(ops, output, output)) {
          yield* Modal.sandboxHandle(ops, box.sandboxId, program).terminate()
        }
      }
      yield* original.delete(input)
    })
  return provider
}
