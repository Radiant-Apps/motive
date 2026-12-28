import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished } from "vitest"

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/release.yml", import.meta.url)),
  "utf8",
)

it("accepts only a tagged commit on the default branch, whatever other tags are called", () => {
  // Run the step exactly as the workflow has it.
  const script = /name: Check the tag[\s\S]*?run: \|\n([\s\S]*?)\n {6}- /u.exec(workflow)?.[1] ?? ""
  expect(script).toContain("merge-base")
  const cwd = mkdtempSync(join(tmpdir(), "motive-release-tag-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args: string[]) => {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false"]
    const result = spawnSync("git", [...identity, ...args], { cwd, encoding: "utf8" })
    expect({ args, status: result.status }).toEqual({ args, status: 0 })
    return result.stdout.trim()
  }
  git("init", "--quiet", "--initial-branch=main")
  mkdirSync(join(cwd, "packages/motive"), { recursive: true })
  writeFileSync(join(cwd, "packages/motive/package.json"), JSON.stringify({ version: "1.0.0" }))
  git("add", "--all")
  git("commit", "--quiet", "--message=merged")
  const merged = git("rev-parse", "HEAD")
  git("update-ref", "refs/remotes/origin/main", merged)
  git("commit", "--quiet", "--allow-empty", "--message=unreviewed")
  const unreviewed = git("rev-parse", "HEAD")
  git("tag", "origin/main", unreviewed)
  const check = (sha: string, tag: string) =>
    spawnSync("bash", ["-c", script], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_SHA: sha, GITHUB_REF_NAME: tag, DEFAULT_BRANCH: "main" },
    })
  expect(check(merged, "v1.0.0").status).toBe(0)
  expect(check(merged, "v1.0.1").stderr).toContain("Expected v1.0.0")
  const refused = check(unreviewed, "v1.0.0")
  expect(refused.status).toBe(1)
  expect(refused.stderr).toContain("The tagged commit is not on main")
})
