import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, it, onTestFinished } from "vitest"

const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")

// Execute the same shell gates as the workflow, including the failed-diff path.
it("only skips Alchemy mutations on unrelated pull requests", () => {
  const script = /id: changes\n[\s\S]*?run: \|\n([\s\S]*?)\n\n/u.exec(ci)![1]!
  const cwd = mkdtempSync(join(tmpdir(), "motive-changes-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", ...args],
      { cwd },
    )
  const output = join(cwd, "outputs")
  const decide = (event: string, ref = "branch") => {
    writeFileSync(output, "")
    execFileSync("bash", ["-e", "-c", script], {
      cwd,
      stdio: "pipe",
      env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_EVENT_NAME: event, GITHUB_REF_TYPE: ref },
    })
    return readFileSync(output, "utf8").trim().split("\n")
  }
  git("init", "--quiet")
  git("commit", "--quiet", "--allow-empty", "-m", "base")
  expect(decide("pull_request")).toContain("alchemy=true")
  for (const path of [
    "packages/motive-site/test/page.ts",
    ...[
      "motive",
      "motive-alchemy",
      "motive-storage",
      "motive-cluster",
      "motive-rpc",
      "motive-browser",
      "motive-ui",
    ].map((name) => "packages/" + name + "/src/index.ts"),
    "scripts/verify-release.ts",
    ".github/workflows/release.yml",
    "pnpm-lock.yaml",
  ]) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), "change")
    git("add", path)
    git("commit", "--quiet", "-m", path)
    expect(decide("pull_request")).toContain(
      path.includes("motive-site") ? "alchemy=false" : "alchemy=true",
    )
  }
  git("commit", "--quiet", "--allow-empty", "-m", "no changes")
  for (const event of ["push", "schedule", "workflow_dispatch"])
    expect(decide(event)).toContain("alchemy=true")
  expect(decide("push", "tag")).toContain("alchemy=true")
})

it("rejects failed, cancelled and missing checks, including required proofs that were skipped", () => {
  const complete = ci.slice(ci.indexOf("\n  complete:"))
  const script = complete.split("run: |\n")[1]!
  const required = [...complete.matchAll(/(\w+): \$\{\{ needs\.[\w-]+\.result \}\}/gu)].map((m) => m[1]!)
  expect(required).toEqual(
    expect.arrayContaining(["ALCHEMY_FALSIFY", "CLUSTER_FALSIFY", "SITE_BUILD_MACOS"]),
  )
  const check = (env: Record<string, string>) =>
    spawnSync("bash", ["-c", script], {
      env: {
        ...process.env,
        ...Object.fromEntries(required.map((key) => [key, "success"])),
        GITHUB_EVENT_NAME: "pull_request",
        ALCHEMY_REQUIRED: "true",
        CLUSTER_REQUIRED: "true",
        ...env,
      },
    }).status
  expect(check({})).toBe(0)
  for (const key of required)
    for (const value of ["failure", "cancelled", "", "skipped"]) {
      if (key === "DOCKER_REPLACEMENT" && value === "skipped") continue
      expect({ key, value, exit: check({ [key]: value }) }).toEqual({ key, value, exit: 1 })
    }
  for (const proof of ["CLUSTER", "ALCHEMY"]) {
    const result = proof + "_FALSIFY"
    const flag = proof + "_REQUIRED"
    expect(check({ [flag]: "false", [result]: "skipped" })).toBe(0)
    expect(check({ [flag]: "false", [result]: "failure" })).toBe(1)
    expect(check({ [flag]: "", [result]: "skipped" })).toBe(1)
  }
  for (const event of ["push", "schedule", "workflow_dispatch"])
    expect(check({ GITHUB_EVENT_NAME: event, ALCHEMY_REQUIRED: "false", ALCHEMY_FALSIFY: "skipped" })).toBe(
      1,
    )
  expect(check({ DOCKER_REPLACEMENT: "skipped" })).toBe(0)
  expect(check({ GITHUB_EVENT_NAME: "push", DOCKER_REPLACEMENT: "skipped" })).toBe(1)
})
