import { createHash, randomUUID } from "node:crypto"
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { Action, Stack } from "alchemy"
import { CurrentChain } from "alchemy/Namespace"
import type { Output } from "alchemy/Output"
import type { State } from "alchemy/State/State"
import { Config, Data, Effect, Redacted } from "effect"
import { dockerFile, sealSlot } from "./secretStore.js"

class DockerSecretWriteError extends Data.TaggedError("DockerSecretWriteError")<{
  readonly filename: string
}> {}

export function dockerSecret(id: string, filename: string, source: Output<string, State>) {
  return Effect.gen(function* () {
    const { name, stage } = yield* Stack
    const root = yield* Config.String("MOTIVE_DOCKER_SECRET_ROOT").pipe(
      Config.withDefault(join(homedir(), ".local", "state", "motive-alchemy")),
    )
    const digest = createHash("sha256")
      .update(JSON.stringify([name, stage, yield* CurrentChain, id]))
      .digest("hex")
    const directory = resolve(root, digest)
    const slot = yield* sealSlot(dockerFile, id, filename, source)
    // The closure is private. Neither captures nor inputs contain the source
    // expression, including when it maps a literal URL or password.
    const materialize = Action(dockerFile, (input: { directory: string; revision: string }) =>
      Effect.tryPromise({
        try: async () => {
          const version = randomUUID()
          const path = join(input.directory, filename)
          const temp = path + "." + version
          const value = Redacted.value(slot.resolve(input.revision))
          await mkdir(input.directory, { recursive: true, mode: 0o700 })
          await chmod(input.directory, 0o700)
          try {
            await writeFile(temp, value, { mode: 0o600, flag: "wx" })
            await rename(temp, path)
          } finally {
            await rm(temp, { force: true })
          }
          return { path, version }
        },
        catch: () => new DockerSecretWriteError({ filename }),
      }),
    )
    const file = yield* materialize(id, { directory, revision: slot.revision })
    return {
      mount: { hostPath: file.path, containerPath: "/run/secrets/" + filename, readOnly: true },
      // Bind mounts pin the old inode. Force replacement on a new write.
      version: file.version,
    }
  })
}
