import { Data, Effect, Redacted, type Scope } from "effect"
import type { Owner } from "./managed.js"

export interface SandboxSecret {
  readonly stack: string
  readonly stage: string
  readonly fqn: string
  readonly provider: "e2b" | "daytona"
  readonly sandboxId: string
  readonly kind: "apiKey" | "trafficAccessToken" | "previewToken" | "previewUrl"
}

type Secret = Redacted.Redacted<string>
export interface SandboxConnection {
  readonly files: {
    readonly exists: (path: string) => Effect.Effect<boolean, Error>
    readonly makeDir: (path: string) => Effect.Effect<unknown, Error>
    readonly write: (path: string, bytes: Uint8Array | string) => Effect.Effect<unknown, Error>
  }
  readonly start: (
    command: readonly [string, ...string[]],
    options: { readonly tag: string },
  ) => Effect.Effect<{ readonly pid: number }, Error, Scope.Scope>
}

export interface VaultAdapter {
  /** Resolve an existing credential. Never mint a key as an Alchemy resource. */
  readonly read: (address: SandboxSecret) => Effect.Effect<Secret, Error>
  /** Durably store vendor-issued credentials outside the Alchemy state backend. */
  readonly write: (address: SandboxSecret, value: Secret) => Effect.Effect<void, Error>
}

export type ConnectSandbox = (access: {
  readonly sandboxId: string
  readonly apiKey: Secret
  readonly trafficAccessToken: Secret
}) => Effect.Effect<SandboxConnection, Error, Scope.Scope>

const vaultId: unique symbol = Symbol("@radiantops/motive-alchemy/ExternalSecretVault")
export interface ExternalSecretVault extends VaultAdapter {
  readonly [vaultId]: true
}
export interface E2BVault extends ExternalSecretVault {
  /** Connect with the supplied credentials using a private E2B client. */
  readonly connect: ConnectSandbox
}

export function externalVault(adapter: VaultAdapter & { readonly connect: ConnectSandbox }): E2BVault
export function externalVault(adapter: VaultAdapter): ExternalSecretVault
export function externalVault(adapter: VaultAdapter & { readonly connect?: ConnectSandbox }) {
  // Retain callbacks only. Neither API keys nor vendor tokens are configuration.
  const valid =
    typeof adapter === "object" &&
    adapter !== null &&
    Reflect.ownKeys(adapter).every((key) => key === "read" || key === "write" || key === "connect")
  return Object.freeze({
    [vaultId]: valid,
    read: adapter?.read,
    write: adapter?.write,
    ...(adapter?.connect && { connect: adapter.connect }),
  })
}

export function validVault(value: unknown, e2b: boolean): value is ExternalSecretVault {
  return (
    typeof value === "object" &&
    value !== null &&
    vaultId in value &&
    value[vaultId] === true &&
    "read" in value &&
    typeof value.read === "function" &&
    "write" in value &&
    typeof value.write === "function" &&
    (!e2b || ("connect" in value && typeof value.connect === "function")) &&
    Reflect.ownKeys(value).every(
      (key) => key === vaultId || key === "read" || key === "write" || key === "connect",
    )
  )
}

export function secretAddress(
  owner: Owner,
  provider: SandboxSecret["provider"],
  sandboxId: string,
  kind: SandboxSecret["kind"],
): SandboxSecret {
  return {
    stack: owner.motiveStack,
    stage: owner.motiveStage,
    fqn: owner.motiveFqn,
    provider,
    sandboxId,
    kind,
  }
}

class InvalidVaultCredential extends Data.TaggedError("InvalidVaultCredential") {}

export function readCredential(vault: ExternalSecretVault, address: SandboxSecret) {
  return vault.read(address).pipe(
    Effect.filterOrFail(
      (value) =>
        Redacted.isRedacted(value) &&
        typeof Redacted.value(value) === "string" &&
        Redacted.value(value).trim().length > 0,
      () => new InvalidVaultCredential(),
    ),
  )
}
