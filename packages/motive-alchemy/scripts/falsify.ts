import assert from "node:assert/strict"
import { cpSync, realpathSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import { directory, execute, fresh, hash, json, read, root, write } from "../../motive/scripts/compiler.ts"
import { shard } from "../../../scripts/shard.ts"

const policies = "refuses absent policies at the call site and rechecks forged exposures on validation"
const authorities = "SQLite / keeps inspection, operator actions and Workbench authority independent"
const targets = "packages/motive-alchemy/test/targets.test.ts"
const platform = "packages/motive-alchemy/test/platform-proof.test.ts"
const plan = "plans one real ECS → S3 → Motive → Worker binding per deployment in a shared session"
const topology = "rejects invalid databases and replica counts before a vendor resource exists"
function stageCache(provider: string, type: string) {
  return {
    file: "internal/managed.ts",
    pattern: /export function manage\(([\s\S]*?)credentials: new Map\(\),/,
    replacement:
      'const shared: Managed["credentials"] = new Map()\nexport function manage($1credentials: resource.Type === "' +
      type +
      '" ? shared : new Map(),',
    suite: targets,
    test: "isolates direct Neon and Fly credentials by stack, stage, FQN and physical id across provider reuse",
    expected: "AssertionError: " + provider + " reused a credential from another stage",
  }
}

const cases: Record<
  string,
  {
    file: string
    pattern: RegExp
    replacement: string
    suite?: string
    test: string
    expected: string
    rebuild?: boolean
  }
> = {
  "platform-real-host-self": {
    file: "platform.ts",
    pattern:
      /const author = host === undefined \? build : build\.pipe\(Effect\.provideService\(Self, host\)\)/,
    replacement: "const author = build",
    suite: platform,
    test: plan,
    expected: "AssertionError: S3 used an IAM user instead of the ECS task role",
  },
  "secret-store-unsealed": {
    file: "internal/secretStore.ts",
    pattern: /Redacted\.make\(secrets\.put\(type, fqn, "", encode\(value\)\)\)/,
    replacement: "Redacted.make(encode(value))",
    suite: platform,
    test: "resolves only a transient copy for AWS.SecretsManager.Secret and preserves vendor ownership",
    expected: "Error: Secret store returned an unsealed credential",
  },
  "ecs-uncached-construction": {
    file: "aws.ts",
    // Keep the service identity for the second evaluation. Otherwise the
    // missing-host guard would stop it before it reached the author.
    pattern:
      /const construct = yield\* Effect\.cached\(\s*Effect\.gen\(function\* \(\) \{\s*const host = yield\* Binding\.Host/,
    replacement:
      "const resolveHost = yield* Effect.cached(Binding.Host)\nconst construct = yield* Effect.succeed(Effect.gen(function* () {\nconst host = yield* resolveHost",
    suite: platform,
    test: plan,
    expected: "AssertionError: ECS constructed the same deployment twice",
  },
  "gateway-forged-headers": {
    file: "internal/gateway.ts",
    pattern: /if \(!changed\) return data/,
    replacement: "return data",
    suite: platform,
    test: "runs the same session verifier and frame filtering in the Edge helper and generated Worker",
    expected: "AssertionError: Gateway forwarded browser-supplied RPC headers",
  },
  "sqlite-second-writer": {
    file: "internal/validateTarget.ts",
    pattern: /if \(replicas > 1\)/,
    replacement: "if (replicas > 2)",
    suite: targets,
    test: topology,
    expected: "AssertionError: Host accepted a second SQLite writer",
  },
  "pg18-data-subdirectory": {
    file: "docker.ts",
    pattern: /Number\(major\) >= 18 && mountPath !== POSTGRES_18_MOUNT_PATH/,
    replacement: "Number(major) > 18 && mountPath !== POSTGRES_18_MOUNT_PATH",
    suite: targets,
    test: topology,
    expected: "AssertionError: Host accepted a PostgreSQL 18 data subdirectory",
  },
  "neon-state-credential-leak": {
    file: "internal/sanitizeProvider.ts",
    pattern: /"Neon\.Project": \[/,
    replacement: '"Neon.Project": ["connectionUri",',
    suite: targets,
    test: "keeps Neon credentials out of plain local state and every checkpoint",
    expected: "AssertionError: exposed a credential in props, bindings, state, outputs or logs",
  },
  "neon-cross-stage-cache": stageCache("Neon", "Neon.Project"),
  "fly-cross-stage-cache": stageCache("Fly", "Fly.Postgres"),
  "ecs-rotation-without-rollout": {
    file: "aws.ts",
    pattern: /\.\.\.ordered\.map\(\(\[key, secret\]\) =>/,
    replacement: '...ordered.filter(([key]) => key !== "TICKET_TOKEN").map(([key, secret]) =>',
    suite: platform,
    test: plan,
    expected: "AssertionError: ECS task ignored a token-only rotation",
  },
  "e2b-missing-env-revision": {
    file: "sandbox.ts",
    pattern: /metadata: \{ motiveProgram: bundle\.hash, motiveEnvRevision \}/,
    replacement: "metadata: { motiveProgram: bundle.hash }",
    suite: targets,
    test: "uses the E2B provider's real replacement rules, then connects from the vault after mounts attach",
    expected: "Error: E2B omitted the environment revision from sandbox metadata",
  },
  "sandbox-sqlite-volume": {
    file: "sandbox.ts",
    pattern: /if \(database\._tag === "Sqlite" && persistentVolume !== undefined\)/,
    replacement: 'if (false && database._tag === "Sqlite" && persistentVolume !== undefined)',
    suite: targets,
    test: "e2b refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted SQLite on a persistent volume",
  },
  "sandbox-missing-vault": {
    file: "sandbox.ts",
    pattern: /if \(provider !== "modal" && !validVault\(vault, provider === "e2b"\)\)/,
    replacement: "if (false)",
    suite: targets,
    test: "daytona refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted credentials without an external vault",
  },
  "e2b-vault-without-connector": {
    file: "internal/vault.ts",
    pattern: /\(!e2b \|\| \("connect" in value && typeof value\.connect === "function"\)\)/,
    replacement: "true",
    suite: targets,
    test: "e2b refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted an E2B vault without a connector",
  },
  "modal-expired-sandbox": {
    file: "internal/modalSandboxLifecycle.ts",
    pattern: /if \(!live\.some\(\(box\) => box\.sandboxId === output\.motiveSandboxId\)\) return update/,
    replacement: "if (!live.some((box) => box.sandboxId === output.motiveSandboxId)) return undefined",
    suite: targets,
    test: "manages running Modal sandboxes across expiration rotation retries and teardown",
    expected: "Error: Modal ignored an expired sandbox",
  },
  "modal-fresh-destroy": {
    file: "internal/modalSandboxLifecycle.ts",
    pattern: /if \(managed\(output\) && !Unowned\.is\(output\)\)/,
    replacement: "if (managed(output) && !Unowned.is(output) && (yield* settingsFor(input.fqn)))",
    suite: targets,
    test: "destroys a running Modal sandbox from saved state in a fresh Node process without the app",
    expected: "AssertionError: Fresh destroy left a Modal sandbox running",
    rebuild: true,
  },
  "shared-runner-identity": {
    file: "internal/validateTarget.ts",
    pattern: /ALCHEMY_\|MOTIVE_\|LD_/,
    replacement: "ALCHEMY_|MOTIVE_(?!RUNNER_HOST$)|LD_",
    suite: targets,
    test: "rejects shared runner identity captures on every host",
    expected: "AssertionError: Accepted shared runner identity MOTIVE_RUNNER_HOST",
  },
  "descriptor-namespace-override": {
    file: "internal/validateTarget.ts",
    pattern: /MOTIVE_RPC_PATH: rpcPath,/,
    replacement: 'MOTIVE_RPC_PATH: rpcPath, MOTIVE_STORAGE_PREFIX: "statechart",',
    suite: targets,
    test: "plans a loopback Command.Dev with a generated bootstrap and sealed captures",
    expected: "AssertionError: Local host overrode the app storage prefix",
  },
  "anonymous-rpc": {
    file: "App.ts",
    pattern: /if \(typeof authorize !== "function"\) missing\(surface\.chart\.name\)/,
    replacement: "",
    test: policies,
    expected: "AssertionError: expose accepted a missing authorization policy",
  },
  "split-sql-pool": {
    file: "node.ts",
    pattern: /\.pipe\(Layer\.provideMerge\(storage\)\)/,
    replacement: ".pipe(Layer.provideMerge(Layer.fresh(sql)), Layer.provideMerge(storage))",
    test: "SQLite / shares SQL, migrates a cold timer and only purges an ended tree",
    expected: "TypeError: JointTransactionRequiresSharedSqlClient",
  },
  "unauthorized-inspect": {
    file: "node.ts",
    pattern: /InspectRpc\.toLayer\(StatechartInspect, app\.inspect\.authorize\)/,
    replacement: "InspectRpc.toLayer(StatechartInspect, () => Effect.void)",
    test: authorities,
    expected: "Error: Anonymous inspection returned a checkpoint",
  },
  "duplicate-rpc": {
    file: "App.ts",
    pattern: /    if \(names\.has\(chartName\)\) \{[\s\S]*?\n    \}/,
    replacement: "",
    test: policies,
    expected: "AssertionError: make accepted a duplicate chart exposure",
  },
  "preready-readyz": {
    file: "node.ts",
    pattern: /\n  ready = false\n/,
    replacement: "\n  ready = true\n",
    test: "SQLite / serves liveness during seeding, refuses HTTP and upgrade traffic until ready",
    expected: "AssertionError: readyz returned 200 during beforeServe",
  },
  "workbench-auth-bypass": {
    file: "workbench.ts",
    pattern: /config\.authorize\(request, headers\)/,
    replacement: "Effect.void",
    test: authorities,
    expected: "AssertionError: Workbench returned 200 without authorization",
  },
}

const hygiene = ["README.md", ".github/workflows/ci.yml"]
const selected = new Set(shard([...Object.keys(cases), ...hygiene], process.argv.slice(2)))
const original = realpathSync(join(root, "../.."))
const dir = realpathSync(fresh("alchemy-falsify"))
assert(!dir.startsWith(original + sep), "Plant defects outside the workspace")
const reports = directory(resolve(process.env.ARTIFACTS ?? dir, "falsification"))
const cwd = join(dir, "repo")
cpSync(original, cwd, {
  recursive: true,
  filter: (path) =>
    ![".git", ".jj", ".local", "dist", "dist-site", "node_modules", "verification"].includes(
      basename(path),
    ),
})
// Exercise the tracked-file branch of the real scanner in its own repository.
execute(cwd, ["git", "init", "--quiet"], join(dir, "git-init.log"))
execute(cwd, ["git", "add", "--", "."], join(dir, "git-add.log"))
execute(cwd, ["pnpm", "install", "--frozen-lockfile", "--offline"], join(dir, "install.log"))
const build = ["pnpm", "exec", "tsc", "-b", "packages/motive-alchemy"]
execute(cwd, [...build, "--force"], join(dir, "build.log"))

const results = []
for (const [name, fault] of Object.entries(cases)) {
  if (!selected.has(name)) continue
  const {
    file,
    pattern,
    replacement,
    test,
    expected,
    rebuild = false,
    suite = "packages/motive-alchemy/test/node.test.ts",
  } = fault
  const relative = join("packages/motive-alchemy/src", file)
  const path = join(cwd, relative)
  assert.equal(realpathSync(path), path)
  const source = read(path)
  const control = hash(path)
  assert.equal(hash(join(original, relative)), control)
  assert.equal(source.match(new RegExp(pattern, "g"))?.length, 1, name + " must match exactly once")
  // The fresh Node process resolves the installed export from dist. Unlike
  // Vitest it never imports the workspace source alias.
  const emitted = join(cwd, "packages/motive-alchemy/dist", file.replace(/\.ts$/, ".js"))
  const originalJs = rebuild && hash(emitted)
  function rebuildFor(stage: string) {
    if (!rebuild) return
    execute(cwd, build, join(reports, name + "-" + stage + "-build.log"))
    if (stage === "mutant") assert.notEqual(hash(emitted), originalJs)
    else assert.equal(hash(emitted), originalJs)
  }

  // A fresh process must run exactly the intended test. A compile failure,
  // timeout or unrelated assertion cannot count as detecting this defect.
  function run(stage: string) {
    const prefix = join(reports, name + "-" + stage)
    const result = execute(
      cwd,
      [
        "pnpm",
        "exec",
        "vitest",
        "run",
        suite,
        "-t",
        "^" + RegExp.escape(test) + "$",
        "--reporter=json",
        "--outputFile=" + prefix + ".json",
      ],
      prefix + ".log",
      { failing: stage === "mutant", env: { MOTIVE_DISPOSABLE: "0", MOTIVE_DOCKER_E2E: "0" } },
    )
    const report: import("../../motive/scripts/compiler.ts").TestReport = JSON.parse(read(prefix + ".json"))
    const active = report.testResults
      .flatMap((suite) => suite.assertionResults)
      .filter((item) => item.status === "passed" || item.status === "failed")
    assert.equal(active.length, 1, name + " must run one test")
    assert.equal(active[0]!.fullName, test)
    assert.equal(report.numFailedTestSuites, Number(stage === "mutant"))
    assert.equal(report.numPassedTests, Number(stage !== "mutant"))
    if (stage === "mutant") {
      assert.equal(result.status, 1, name + " survived or failed outside Vitest")
      assert.equal(report.numFailedTests, 1)
      assert.equal(active[0]!.status, "failed")
      assert.equal(active[0]!.failureMessages.length, 1)
      // Strip only Vitest's value diff and stack. Match the exact assertion
      // (including the observed HTTP status) or the engine's typed defect.
      const [message] = active[0]!.failureMessages[0]!.split(/: expected |\r?\n/)
      assert.equal(message, expected)
    } else {
      assert.equal(report.numFailedTests, 0)
    }
    return result.status
  }

  const before = run("control")
  let planted, mutant
  try {
    write(path, source.replace(pattern, replacement))
    mutant = hash(path)
    assert.notEqual(control, mutant)
    rebuildFor("mutant")
    planted = run("mutant")
  } finally {
    write(path, source)
    assert.equal(hash(path), control)
    assert.equal(hash(join(original, relative)), control)
    rebuildFor("restored")
  }
  const after = run("restored")
  const restored = hash(path)
  assert.equal(restored, control)
  results.push({
    name,
    file,
    test,
    expected,
    exit: { before, planted, after },
    sha256: { control, mutant, restored },
  })
  console.log(name, "failed as intended and passed after restoration")
}
for (const file of hygiene) {
  if (!selected.has(file)) continue
  const name = "hygiene-" + basename(file)
  const path = join(cwd, file)
  const source = read(path)
  const control = hash(path)
  const expected = file + ":" + source.split("\n").length + " local home path"
  const run = (stage: string) => {
    const failing = stage === "mutant"
    const result = execute(
      cwd,
      ["node", "scripts/verify-release.ts", "--only", "hygiene"],
      join(reports, name + "-" + stage + ".log"),
      { failing },
    )
    const summary = JSON.parse(result.stdout.trim().split("\n").at(-1)!)
    assert.equal(result.status, Number(failing))
    assert.equal(summary.results.length, 1)
    assert.equal(summary.results[0].gate, "hygiene")
    assert.equal(summary.results[0].failed, Number(failing))
    assert.equal(summary.results[0].findings, Number(failing))
    if (failing)
      assert.equal(
        result.output.slice(result.stdout.length).trim(),
        "FAIL hygiene " + file + " \n" + expected,
      )
    return result.status
  }
  const before = run("control")
  let planted, mutant
  try {
    write(path, source + "# fixture " + ["/home", "fictitious", "file"].join("/") + "\n")
    mutant = hash(path)
    assert.notEqual(mutant, control)
    planted = run("mutant")
  } finally {
    write(path, source)
    assert.equal(hash(path), control)
  }
  const after = run("restored")
  results.push({
    name,
    file,
    expected,
    exit: { before, planted, after },
    sha256: { control, mutant, restored: hash(path) },
  })
  console.log(name, "failed as intended and passed after restoration")
}
json(join(reports, "results.json"), results)
