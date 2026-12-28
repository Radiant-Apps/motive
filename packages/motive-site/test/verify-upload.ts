import type { putObject } from "@distilled.cloud/aws/s3"
import { Credentials } from "@distilled.cloud/aws/Credentials"
import { Effect, Option, Redacted } from "effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { offlinePlan } from "../deploy/plan.ts"
import { readRelease, region } from "../deploy/release.ts"

// Run the compiled Action through the real S3 serializer, stopping at the HTTP boundary.
globalThis.fetch = () => {
  throw new Error("Network disabled for upload proof")
}
const directory = join(import.meta.dirname, "../dist-site")
const release = readRelease(directory)
const { compiled } = await Effect.runPromise(
  offlinePlan(release, { prepare: false, hostedZoneId: Option.none(), certificateArn: "offline" }),
)
const manifest: Awaited<ReturnType<typeof import("../scripts/build-site.ts").buildSite>>["manifest"] =
  JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"))
const entries = new Map([...manifest.assets, ...manifest.pages].map((entry) => [entry.file, entry]))
assert.deepEqual(
  readFileSync(join(directory, "assets/og-card.png")),
  readFileSync(join(import.meta.dirname, "../assets/og-card.png")),
)
const { immutable, other, sandbox, pages } = release.batches
for (const [key, type] of [
  ["robots.txt", "text/plain; charset=utf-8"],
  ["sitemap.xml", "application/xml; charset=utf-8"],
  ["assets/og-card.png", "image/png"],
  ["assets/fonts/plus-jakarta-sans-var.woff2", "font/woff2"],
  ["assets/fonts/instrument-serif-italic.woff2", "font/woff2"],
  ["assets/fonts/jetbrains-mono-var.woff2", "font/woff2"],
  ["llms-full.txt", "text/plain; charset=utf-8"],
]) {
  const object = other.find(({ Key }) => Key === key)
  assert(object, key)
  assert.equal(object.ContentType, type, key)
  assert.equal(object.CacheControl, "no-cache, must-revalidate", key)
}

const pending = new Map(
  Object.values(release.batches)
    .flat()
    .map((object) => [object.Key, object]),
)
const uploaded: string[] = []
const client = HttpClient.make((request, url) =>
  Effect.sync(() => {
    const key = url.pathname.slice(1)
    const object = pending.get(key)
    const entry = entries.get(key)
    assert(object && entry, "Unexpected or duplicate PUT " + key)
    assert.equal(request.method, "PUT")
    assert.equal(request.headers["x-amz-expected-bucket-owner"], "offline-owner")
    assert.equal(request.headers["content-type"], object.ContentType, key)
    assert.equal(request.headers["cache-control"], object.CacheControl, key)
    assert.equal(request.headers["x-amz-checksum-sha256"], entry.sha256, key)
    assert.equal(request.body._tag, "Uint8Array", key)
    const bytes = request.body.body
    assert.equal(bytes.byteLength, entry.bytes, key)
    assert.equal(createHash("sha256").update(bytes).digest("base64"), entry.sha256, key)
    pending.delete(key)
    uploaded.push(key)
    return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))
  }),
)
const action = compiled.actions.PublishSite
assert(action)
const run: (input: {
  bucket: string
  owner: string
  distribution: string
  version: string
}) => Effect.Effect<
  string,
  Effect.Error<ReturnType<typeof putObject>>,
  Credentials | HttpClient.HttpClient
> = action.Run
const token = await Effect.runPromise(
  run({
    bucket: "offline-site",
    owner: "offline-owner",
    distribution: "offline-distribution",
    version: release.version,
  }).pipe(
    Effect.provideService(
      Credentials,
      Effect.succeed({
        region,
        accessKeyId: Redacted.make("offline"),
        secretAccessKey: Redacted.make("offline"),
        sessionToken: undefined,
      }),
    ),
    Effect.provideService(HttpClient.HttpClient, client),
  ),
)
assert(token.startsWith(release.version + "-"))
assert.equal(pending.size, 0)
assert.equal(uploaded.length, entries.size)
let offset = 0
for (const batch of [immutable, other, sandbox, pages]) {
  const keys = uploaded.slice(offset, offset + batch.length)
  assert.deepEqual(new Set(keys), new Set(batch.map(({ Key }) => Key)))
  offset += batch.length
}
console.log("Verified", uploaded.length, "offline PUTs including checksums, headers and batch order")
