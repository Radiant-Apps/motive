import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import { AlchemyContext } from "alchemy/AlchemyContext"
import type * as Bundle from "alchemy/Bundle"
import { Effect } from "effect"

import { nodeBundle, type Identity } from "./nodeBundle.js"

const rdsCa =
  "ADD --chmod=0444 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/motive-rds.pem"
const dockerfile = [
  "FROM node:26-bookworm-slim",
  rdsCa,
  "WORKDIR /app",
  "COPY bundle/ ./",
  "USER node",
  'CMD ["node", "server.mjs"]',
  "",
].join("\n")

/** Isolate the Docker input from the author's tree, dotenv files and Alchemy state. */
function imageContext(dockerfile: string, bundle?: Bundle.BundleOutput) {
  return Effect.gen(function* () {
    const { dotAlchemy } = yield* AlchemyContext
    const revision = createHash("sha256")
      .update(dockerfile)
      .update(bundle?.hash ?? "")
      .digest("hex")
    const context = resolve(dotAlchemy, "motive", revision)
    yield* Effect.promise(async () => {
      await mkdir(context, { recursive: true })
      await writeFile(join(context, "Dockerfile"), dockerfile)
      const root = join(context, "bundle")
      for (const file of bundle?.files ?? []) {
        const path = resolve(root, file.path)
        if (!path.startsWith(root + sep)) throw new Error("Unexpected Motive bundle path")
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, file.content)
      }
    })
    return context
  })
}

export const postgresContext = imageContext("FROM postgres:18.4\n" + rdsCa + "\n")

export function buildContext(main: string) {
  return Effect.flatMap(nodeBundle(main, { type: "AWS.IAM.Role" }), (bundle) =>
    imageContext(dockerfile, bundle),
  )
}

const nodeImage = [
  "FROM node:26.15.1-trixie-slim",
  // The entry point starts as root and continues as this user, "node".
  "ENV MOTIVE_RUN_AS=1000",
  "WORKDIR /app",
  "COPY bundle/ ./",
  'CMD ["node", "server.mjs"]',
  "",
].join("\n")

export function serviceEntry(main: string, identity?: Identity) {
  return Effect.gen(function* () {
    const bundle = yield* nodeBundle(main, identity)
    const context = yield* imageContext(nodeImage, bundle)
    return { context, path: join(context, "bundle", "server.mjs"), hash: bundle.hash }
  }).pipe(Effect.orDie)
}
