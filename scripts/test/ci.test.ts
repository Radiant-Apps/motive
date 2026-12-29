import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, it, onTestFinished } from "vitest"

const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")

// Execute the same shell gates as the workflow, including the failed-diff path.
it("only selects site checks for a nonempty, entirely site-local pull request", () => {
  const script = /id: changes\n[\s\S]*?run: \|\n([\s\S]*?)\n\n/u.exec(ci)![1]!
  const cwd = mkdtempSync(join(tmpdir(), "motive-changes-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", ...args],
      { cwd },
    )
      .toString()
      .trim()
  const commit = (path: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), "change")
    git("add", path)
    git("commit", "--quiet", "-m", path)
  }
  const output = join(cwd, "outputs")
  const decide = (base: string, event = "pull_request", release = false, ref = "branch") => {
    writeFileSync(output, "")
    execFileSync("bash", ["-e", "-c", script], {
      cwd,
      stdio: "pipe",
      env: {
        ...process.env,
        GITHUB_OUTPUT: output,
        GITHUB_EVENT_NAME: event,
        GITHUB_REF_TYPE: ref,
        RUNNER_TEMP: cwd,
        BASE_SHA: base,
        RELEASE: String(release),
      },
    })
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("=")),
    )
  }
  const all = { site_only: "false", alchemy: "true", cluster: "true" }
  const unrelated = { site_only: "false", alchemy: "false", cluster: "false" }
  git("init", "--quiet")
  commit("README.md")
  const base = git("rev-parse", "HEAD")
  expect(decide(base)).toEqual(all)
  for (const dir of ["src", "test", "scripts", "public"]) {
    commit("packages/motive-site/" + dir + "/nested/page\nname.ts")
    expect(decide(base)).toEqual({ ...unrelated, site_only: "true" })
  }
  expect(decide("")).toEqual(all)
  expect(decide("bad-revision")).toEqual(all)
  expect(decide(base, "pull_request", true)).toEqual(all)
  expect(decide(base, "push")).toEqual({ ...all, cluster: "false" })
  expect(decide(base, "push", true, "tag")).toEqual(all)
  expect(decide(base, "push", false, "tag")).toEqual(all)
  for (const event of ["workflow_call", "workflow_dispatch", "schedule"])
    expect(decide(base, event)).toEqual(all)

  // A rename into the site also deletes a file outside it.
  git("mv", "README.md", "packages/motive-site/src/README.md")
  git("commit", "--quiet", "-m", "move")
  expect(decide(base)).toEqual(unrelated)
  const alchemy = { ...unrelated, alchemy: "true" }
  for (const [path, expected] of [
    ["README.md", unrelated],
    ["CHANGELOG.md", alchemy],
    ["packages/motive-site/package.json", unrelated],
    ["packages/motive-site/src-other/page.ts", unrelated],
    ["packages/motive-site/deploy/plan.ts", unrelated],
    ["packages/motive/src/index.ts", all],
    ["packages/motive-storage/src/index.ts", all],
    ["packages/motive-cluster/src/index.ts", all],
    ["packages/motive-alchemy/src/index.ts", alchemy],
    ["packages/motive-rpc/src/index.ts", alchemy],
    ["packages/motive-browser/src/index.ts", alchemy],
    ["packages/motive-ui/src/index.ts", alchemy],
    ["starters/browser-workbench/src/page.ts", alchemy],
    ["scripts/verify-release.ts", alchemy],
    [".github/workflows/release.yml", alchemy],
    [".github/workflows/ci.yml", all],
    ["pnpm-lock.yaml", all],
  ] as const) {
    const before = git("rev-parse", "HEAD")
    commit(path)
    expect({ path, result: decide(before) }).toEqual({ path, result: expected })
  }
  const mixed = git("rev-parse", "HEAD")
  commit("package.json")
  commit("packages/motive-site/src/page.ts")
  expect(decide(mixed)).toEqual(all)
})

it("accepts skips only when the corresponding site, path or event condition allows them", () => {
  const complete = ci.slice(ci.indexOf("\n  complete:"))
  const script = complete.split("run: |\n")[1]!
  const required = [...complete.matchAll(/(\w+): \$\{\{ needs\.[\w-]+\.result \}\}/gu)].map((m) => m[1]!)
  const full = [
    "TEST_SQLITE",
    "TEST_POSTGRES",
    "RELEASE_VERIFY",
    "ALCHEMY_FALSIFY",
    "CORE_FALSIFY",
    "UI_FALSIFY",
    "CLUSTER_FALSIFY",
    "DOCKER_REPLACEMENT",
  ]
  const always = [
    "CHANGES",
    "QUALITY",
    "SITE_BUILD",
    "SITE_BUILD_MACOS",
    "TEST_SITE",
    "CHROMIUM",
    "CHROMIUM_MACHINE",
  ]
  expect(new Set(required)).toEqual(new Set([...full, ...always]))
  const check = (env: Record<string, string>) =>
    spawnSync("bash", ["-c", script], {
      env: {
        ...process.env,
        ...Object.fromEntries(required.map((key) => [key, "success"])),
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_REF_TYPE: "branch",
        ALCHEMY_REQUIRED: "true",
        CLUSTER_REQUIRED: "true",
        SITE_ONLY: "false",
        RELEASE: "false",
        ...env,
      },
    }).status
  const site = {
    SITE_ONLY: "true",
    ALCHEMY_REQUIRED: "false",
    CLUSTER_REQUIRED: "false",
    ...Object.fromEntries(full.map((key) => [key, "skipped"])),
  }
  expect(check({})).toBe(0)
  expect(check({ GITHUB_EVENT_NAME: "push", RELEASE: "true" })).toBe(0)
  expect(check({ DOCKER_REPLACEMENT: "skipped" })).toBe(0)
  for (const event of ["push", "workflow_dispatch"])
    expect(check({ GITHUB_EVENT_NAME: event, DOCKER_REPLACEMENT: "skipped" })).toBe(1)
  for (const proof of ["ALCHEMY", "CLUSTER"]) {
    const flag = proof + "_REQUIRED"
    const skip = { [flag]: "false", [proof + "_FALSIFY"]: "skipped" }
    expect(check(skip)).toBe(0)
    expect(check({ ...skip, [flag]: "true" })).toBe(1)
    expect(check({ ...skip, [flag]: "" })).toBe(1)
    expect(check({ ...skip, RELEASE: "true" })).toBe(1)
    expect(check({ ...skip, GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(1)
    expect(check({ ...skip, GITHUB_EVENT_NAME: "push", GITHUB_REF_TYPE: "tag" })).toBe(1)
    expect(check({ ...skip, GITHUB_EVENT_NAME: "push" })).toBe(proof === "CLUSTER" ? 0 : 1)
    expect(check({ ...site, [flag]: "true" })).toBe(1)
  }
  expect(check(site)).toBe(0)
  expect(check({ ...site, RELEASE: "true" })).toBe(1)
  for (const event of ["push", "workflow_dispatch", "workflow_call"])
    expect(check({ ...site, GITHUB_EVENT_NAME: event })).toBe(1)
  for (const flag of ["", "false", "invalid"]) expect(check({ ...site, SITE_ONLY: flag })).toBe(1)
  for (const key of required) {
    for (const value of ["failure", "cancelled", "", "skipped"]) {
      const allowed = value === "skipped" && full.includes(key)
      const onPush = check({ GITHUB_EVENT_NAME: "push", [key]: value })
      expect({ key, value, exit: onPush }).toEqual({ key, value, exit: 1 })
      expect({ key, value, exit: check({ ...site, [key]: value }) }).toEqual({
        key,
        value,
        exit: allowed ? 0 : 1,
      })
    }
  }
})
