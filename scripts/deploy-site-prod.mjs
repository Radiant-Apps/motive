// Run pnpm run build && pnpm --filter @radiantops/motive-site run build:site first.
// node scripts/deploy-site-prod.mjs [--dry-run] plans locally without AWS credentials.
// For --apply set AWS_PROFILE and MOTIVE_SITE_CERTIFICATE_ARN to an issued us-east-1
// certificate in the target account. Point DNS at the printed domain after first deploy.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, extname, join } from "node:path"

const args = process.argv.slice(2)
if (args.length > 1 || (args.length && !["--dry-run", "--apply"].includes(args[0]))) {
  throw new Error("Usage: node scripts/deploy-site-prod.mjs [--dry-run | --apply]")
}
const apply = args[0] === "--apply"
const domain = "motive.radiantops.com"
const stack = "motive-site-prod"
const region = "us-east-1"
const template = join(import.meta.dirname, "site-prod.yml")
const root = realpathSync(join(import.meta.dirname, "../packages/motive-site/dist-site"))
const read = (file) => readFileSync(join(root, file), "utf8")
const manifest = JSON.parse(read("manifest.json"))
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
}
const groups = new Map()

// Stage only manifest entries. The build also contains private look-development
// pages, ignore files, and potentially stale files from previous builds.
function include(file, bytes) {
  assert(
    /^[\w.-]+(?:\/[\w.-]+)*$/u.test(file) && !file.split("/").some((segment) => segment.startsWith(".")),
    file,
  )
  const source = join(root, file)
  assert.equal(realpathSync(source), source, file)
  const info = statSync(source)
  assert(info.isFile() && info.size > 0, file)
  if (bytes !== undefined) assert.equal(info.size, bytes, file)
  const type = mime[extname(file)]
  assert(type, file)
  // An open page of an earlier release may still ask for its own script or data. A file without a hash in its
  // name would replace what that page needs.
  const lasting = [".js", ".css", ".json"].includes(extname(file)) || file.startsWith("playground-types/")
  if (lasting)
    assert.match(
      file,
      /^(?:assets\/.+-[\w-]{8}\.\w+|playground-types\/[a-f0-9]{8}\/.+)$/u,
      "Needs a hash: " + file,
    )
  // The headers of the simulator's document may change without its content.
  const cache =
    lasting && extname(file) !== ".html"
      ? "public, max-age=31536000, immutable"
      : "no-cache, must-revalidate"
  const key = lasting ? "hashed-" + extname(file).slice(1) : extname(file).slice(1)
  if (!groups.has(key)) groups.set(key, { type, cache, files: [] })
  groups.get(key).files.push(file)
}

// Files of earlier releases stay on the site: nothing here deletes them.
for (const { file, bytes } of manifest.assets) include(file, bytes)
for (const { file, bytes } of manifest.pages) include(file, bytes)
for (const file of ["index.html", "404.html"]) assert(groups.get("html").files.includes(file))
const scripts = groups.get("hashed-js")?.files ?? []
const site = /src="\/(assets\/site-[\w-]{8}\.js)"/u.exec(read("index.html"))?.[1]
assert(site && scripts.includes(site))
for (const name of ["workbench-worker.js", "press-worker.js", "playground-editor.js"])
  assert(scripts.includes("assets/" + manifest.files[name]), "Missing " + name)
assert(read("index.html").includes("https://" + domain + "/"), "Rebuild with the production origin")
const theme = /<script>([^]*?)<\/script>/u.exec(read("404.html"))?.[1]
assert(theme, "Missing inline theme script")
const hash = createHash("sha256").update(theme).digest("base64")

// Write the files that documents name first, and the documents last.
const order = [...groups.keys()].sort(
  (a, b) => (a === "html") - (b === "html") || b.startsWith("hashed-") - a.startsWith("hashed-"),
)
console.log(apply ? "Apply" : "Dry run", "https://" + domain, stack, region, template)
for (const key of order) {
  const group = groups.get(key)
  console.log(group.files.length, key, group.cache)
}
console.log("CloudFront invalidation /*")
if (!apply) process.exit(0)

const certificate = process.env.MOTIVE_SITE_CERTIFICATE_ARN
assert(process.env.AWS_PROFILE && certificate, "Set AWS_PROFILE and MOTIVE_SITE_CERTIFICATE_ARN")
function aws(...options) {
  return execFileSync("aws", ["--region", region, "--no-cli-pager", "--output", "json", ...options], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  })
}
const { Account } = JSON.parse(aws("sts", "get-caller-identity"))
assert(certificate.startsWith("arn:aws:acm:" + region + ":" + Account + ":certificate/"))
const { Certificate } = JSON.parse(aws("acm", "describe-certificate", "--certificate-arn", certificate))
assert.equal(Certificate.Status, "ISSUED")
assert(Certificate.SubjectAlternativeNames.some((name) => [domain, "*.radiantops.com"].includes(name)))

const stage = mkdtempSync(join(tmpdir(), "motive-prod-"))
try {
  for (const [key, group] of groups) {
    for (const file of group.files) {
      const target = join(stage, key, file)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(join(root, file), target)
    }
  }
  const stackArgs = ["--stack-name", stack]
  console.log(
    aws(
      "cloudformation",
      "deploy",
      ...stackArgs,
      "--template-file",
      template,
      "--parameter-overrides",
      "CertificateArn=" + certificate,
      "ThemeHash=" + hash,
      "--no-fail-on-empty-changeset",
    ),
  )
  const { Stacks } = JSON.parse(aws("cloudformation", "describe-stacks", ...stackArgs))
  const { Bucket, DistributionId, Domain } = Object.fromEntries(
    Stacks[0].Outputs.map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]),
  )
  assert(Bucket && DistributionId && Domain)
  for (const key of order) {
    const { type, cache } = groups.get(key)
    aws(
      "s3",
      "cp",
      join(stage, key),
      "s3://" + Bucket + "/",
      "--recursive",
      "--only-show-errors",
      "--no-follow-symlinks",
      "--content-type",
      type,
      "--cache-control",
      cache,
    )
  }
  const distribution = ["--distribution-id", DistributionId]
  const { Invalidation } = JSON.parse(
    aws("cloudfront", "create-invalidation", ...distribution, "--paths", "/*"),
  )
  aws("cloudfront", "wait", "invalidation-completed", ...distribution, "--id", Invalidation.Id)
  console.log("Route 53 A and AAAA alias target for", domain, Domain)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
