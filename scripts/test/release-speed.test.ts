import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished } from "vitest"

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/release.yml", import.meta.url)),
  "utf8",
)

it("publishes only a commit whose latest speed run met the limits", () => {
  expect(workflow).toMatch(/\n {2}publish:\n {4}needs: \[checks, verify, speed\]\n/u)
  // Run the step exactly as the workflow has it, with an answer from GitHub that this test writes.
  const script = /name: Require the speed run[\s\S]*?run: \|\n([\s\S]*?)\n\n {2}publish:/u.exec(
    workflow,
  )?.[1]
  expect(script).toContain("site-speed")
  const cwd = mkdtempSync(join(tmpdir(), "motive-release-speed-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, "gh"), '#!/bin/sh\ncat "$ANSWER"\nexit "$ANSWER_CODE"\n')
  chmodSync(join(cwd, "gh"), 0o755)
  const check = (pages: readonly (readonly (readonly [string, string])[])[], code = 0) => {
    const answer = join(cwd, "answer.json")
    // `gh api --paginate` prints one array for each page.
    writeFileSync(
      answer,
      pages.map((page) => JSON.stringify(page.map(([context, state]) => ({ context, state })))).join("\n"),
    )
    return spawnSync("bash", ["-c", script!], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: cwd + ":" + process.env.PATH,
        ANSWER: answer,
        ANSWER_CODE: String(code),
        GITHUB_REPOSITORY: "o/r",
        GITHUB_SHA: "abc",
      },
    })
  }
  const other = ["build", "success"] as const
  expect(check([[other, ["site-speed", "success"]]]).status).toBe(0)
  expect(check([[other], [["site-speed", "success"]]]).status).toBe(0)
  for (const pages of [
    [[]],
    [[other]],
    [
      [
        ["site-speed", "failure"],
        ["site-speed", "success"],
      ],
    ],
    [[["site-speed", "pending"]]],
  ] as const) {
    const refused = check(pages)
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain("Measure the website")
  }
  // GitHub did not answer.
  expect(check([[["site-speed", "success"]]], 1).status).not.toBe(0)
})
