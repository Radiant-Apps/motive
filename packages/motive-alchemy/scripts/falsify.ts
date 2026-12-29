import { falsify, workspace } from "../../../scripts/falsify.ts"
import assert from "node:assert/strict"
import { basename, join } from "node:path"
import { execute, hash, json, read, write } from "../../motive/scripts/compiler.ts"
import { shard } from "../../../scripts/shard.ts"

const policies = "refuses absent policies at the call site and rechecks forged exposures on validation"
const authorities = "SQLite / keeps inspection, operator actions and Workbench authority independent"
const targets = "targets"
const platform = "platform-proof"
const plan = "plans one real ECS → S3 → Motive → Worker binding per deployment in a shared session"
const topology = "rejects invalid databases and replica counts before a vendor resource exists"
function stageCache(provider: string, type: string) {
  return {
    file: "internal/managed.ts",
    needle: /export function manage\(([\s\S]*?)credentials: new Map\(\),/,
    replacement:
      'const shared: Managed["credentials"] = new Map()\nexport function manage($1credentials: resource.Type === "' +
      type +
      '" ? shared : new Map(),',
    suite: targets,
    test: "isolates direct Neon and Fly credentials by stack, stage, FQN and physical id across provider reuse",
    expected: "AssertionError: " + provider + " reused a credential from another stage",
  }
}

const cases = {
  "platform-real-host-self": {
    file: "platform.ts",
    needle:
      /const author = host === undefined \? build : build\.pipe\(Effect\.provideService\(Self, host\)\)/,
    replacement: "const author = build",
    suite: platform,
    test: plan,
    expected: "AssertionError: S3 used an IAM user instead of the ECS task role",
  },
  "secret-store-unsealed": {
    file: "internal/secretStore.ts",
    needle: /Redacted\.make\(secrets\.put\(type, fqn, "", encode\(value\)\)\)/,
    replacement: "Redacted.make(encode(value))",
    suite: platform,
    test: "resolves only a transient copy for AWS.SecretsManager.Secret and preserves vendor ownership",
    expected: "Error: Secret store returned an unsealed credential",
  },
  "ecs-uncached-construction": {
    file: "aws.ts",
    // Keep the service identity for the second evaluation. Otherwise the
    // missing-host guard would stop it before it reached the author.
    needle:
      /const construct = yield\* Effect\.cached\(\s*Effect\.gen\(function\* \(\) \{\s*const host = yield\* Binding\.Host/,
    replacement:
      "const resolveHost = yield* Effect.cached(Binding.Host)\nconst construct = yield* Effect.succeed(Effect.gen(function* () {\nconst host = yield* resolveHost",
    suite: platform,
    test: plan,
    expected: "AssertionError: ECS constructed the same deployment twice",
  },
  "gateway-forged-headers": {
    file: "internal/gateway.ts",
    needle: /if \(!changed\) return data/,
    replacement: "return data",
    suite: platform,
    test: "runs the same session verifier and frame filtering in the Edge helper and generated Worker",
    expected: "AssertionError: Gateway forwarded browser-supplied RPC headers",
  },
  "sqlite-second-writer": {
    file: "internal/validateTarget.ts",
    needle: /if \(replicas > 1\)/,
    replacement: "if (replicas > 2)",
    suite: targets,
    test: topology,
    expected: "AssertionError: Host accepted a second SQLite writer",
  },
  "pg18-data-subdirectory": {
    file: "docker.ts",
    needle: /Number\(major\) >= 18 && mountPath !== POSTGRES_18_MOUNT_PATH/,
    replacement: "Number(major) > 18 && mountPath !== POSTGRES_18_MOUNT_PATH",
    suite: targets,
    test: topology,
    expected: "AssertionError: Host accepted a PostgreSQL 18 data subdirectory",
  },
  "neon-state-credential-leak": {
    file: "internal/sanitizeProvider.ts",
    needle: /"Neon\.Project": \[/,
    replacement: '"Neon.Project": ["connectionUri",',
    suite: targets,
    test: "keeps Neon credentials out of plain local state and every checkpoint",
    expected: "AssertionError: exposed a credential in props, bindings, state, outputs or logs",
  },
  "neon-cross-stage-cache": stageCache("Neon", "Neon.Project"),
  "fly-cross-stage-cache": stageCache("Fly", "Fly.Postgres"),
  "ecs-rotation-without-rollout": {
    file: "aws.ts",
    needle: /\.\.\.ordered\.map\(\(\[key, secret\]\) =>/,
    replacement: '...ordered.filter(([key]) => key !== "TICKET_TOKEN").map(([key, secret]) =>',
    suite: platform,
    test: plan,
    expected: "AssertionError: ECS task ignored a token-only rotation",
  },
  "e2b-missing-env-revision": {
    file: "sandbox.ts",
    needle: /metadata: \{ motiveProgram: bundle\.hash, motiveEnvRevision \}/,
    replacement: "metadata: { motiveProgram: bundle.hash }",
    suite: targets,
    test: "uses the E2B provider's real replacement rules, then connects from the vault after mounts attach",
    expected: "Error: E2B omitted the environment revision from sandbox metadata",
  },
  "sandbox-sqlite-volume": {
    file: "sandbox.ts",
    needle: /if \(database\._tag === "Sqlite" && persistentVolume !== undefined\)/,
    replacement: 'if (false && database._tag === "Sqlite" && persistentVolume !== undefined)',
    suite: targets,
    test: "e2b refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted SQLite on a persistent volume",
  },
  "sandbox-missing-vault": {
    file: "sandbox.ts",
    needle: /if \(provider !== "modal" && !validVault\(vault, provider === "e2b"\)\)/,
    replacement: "if (false)",
    suite: targets,
    test: "daytona refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted credentials without an external vault",
  },
  "e2b-vault-without-connector": {
    file: "internal/vault.ts",
    needle: /\(!e2b \|\| \("connect" in value && typeof value\.connect === "function"\)\)/,
    replacement: "true",
    suite: targets,
    test: "e2b refuses erased SQLite volume and replica combinations before provisioning",
    expected: "AssertionError: Host accepted an E2B vault without a connector",
  },
  "modal-expired-sandbox": {
    file: "internal/modalSandboxLifecycle.ts",
    needle: /if \(!live\.some\(\(box\) => box\.sandboxId === output\.motiveSandboxId\)\) return update/,
    replacement: "if (!live.some((box) => box.sandboxId === output.motiveSandboxId)) return undefined",
    suite: targets,
    test: "manages running Modal sandboxes across expiration rotation retries and teardown",
    expected: "Error: Modal ignored an expired sandbox",
  },
  "modal-fresh-destroy": {
    file: "internal/modalSandboxLifecycle.ts",
    needle: /if \(managed\(output\) && !Unowned\.is\(output\)\)/,
    replacement: "if (managed(output) && !Unowned.is(output) && (yield* settingsFor(input.fqn)))",
    suite: targets,
    test: "destroys a running Modal sandbox from saved state in a fresh Node process without the app",
    expected: "AssertionError: Fresh destroy left a Modal sandbox running",
    rebuild: true,
  },
  "shared-runner-identity": {
    file: "internal/validateTarget.ts",
    needle: /ALCHEMY_\|MOTIVE_\|LD_/,
    replacement: "ALCHEMY_|MOTIVE_(?!RUNNER_HOST$)|LD_",
    suite: targets,
    test: "rejects shared runner identity captures on every host",
    expected: "AssertionError: Accepted shared runner identity MOTIVE_RUNNER_HOST",
  },
  "descriptor-namespace-override": {
    file: "internal/validateTarget.ts",
    needle: /MOTIVE_RPC_PATH: rpcPath,/,
    replacement: 'MOTIVE_RPC_PATH: rpcPath, MOTIVE_STORAGE_PREFIX: "statechart",',
    suite: targets,
    test: "plans a loopback Command.Dev with a generated bootstrap and sealed captures",
    expected: "AssertionError: Local host overrode the app storage prefix",
  },
  "anonymous-rpc": {
    file: "App.ts",
    needle: /if \(typeof authorize !== "function"\) missing\(surface\.chart\.name\)/,
    replacement: "",
    test: policies,
    expected: "AssertionError: expose accepted a missing authorization policy",
  },
  "split-sql-pool": {
    file: "node.ts",
    needle: /\.pipe\(Layer\.provideMerge\(storage\)\)/,
    replacement: ".pipe(Layer.provideMerge(Layer.fresh(sql)), Layer.provideMerge(storage))",
    test: "SQLite / shares SQL, migrates a cold timer and only purges an ended tree",
    expected: "TypeError: JointTransactionRequiresSharedSqlClient",
  },
  "unauthorized-inspect": {
    file: "node.ts",
    needle: /InspectRpc\.toLayer\(StatechartInspect, app\.inspect\.authorize\)/,
    replacement: "InspectRpc.toLayer(StatechartInspect, () => Effect.void)",
    test: authorities,
    expected: "Error: Anonymous inspection returned a checkpoint",
  },
  "duplicate-rpc": {
    file: "App.ts",
    needle: /    if \(names\.has\(chartName\)\) \{[\s\S]*?\n    \}/,
    replacement: "",
    test: policies,
    expected: "AssertionError: make accepted a duplicate chart exposure",
  },
  "preready-readyz": {
    file: "node.ts",
    needle: /\n  ready = false\n/,
    replacement: "\n  ready = true\n",
    test: "SQLite / serves liveness during seeding, refuses HTTP and upgrade traffic until ready",
    expected: "AssertionError: readyz returned 200 during beforeServe",
  },
  "workbench-auth-bypass": {
    file: "workbench.ts",
    needle: /config\.authorize\(request, headers\)/,
    replacement: "Effect.void",
    test: authorities,
    expected: "AssertionError: Workbench returned 200 without authorization",
  },
}

const hygiene = ["README.md", ".github/workflows/ci.yml"]
const selected = new Set(shard([...Object.keys(cases), ...hygiene], process.argv.slice(2)))

const work = workspace("motive-alchemy")
const { cwd, dir, reports } = work
const probes = Object.fromEntries(
  Object.entries(cases)
    .filter(([name]) => selected.has(name))
    .map(([name, probe]) => [name, { suite: "node", ...probe }]),
)
const results = Object.keys(probes).length
  ? falsify(work, probes, {
      build: ["pnpm", "exec", "tsc", "-b", "packages/motive-alchemy"],
    })
  : []

const files = hygiene.filter((file) => selected.has(file))
if (files.length) {
  // Exercise the tracked-file branch of the scanner in its own repository.
  execute(cwd, ["git", "init", "--quiet"], join(dir, "git-init.log"))
  execute(cwd, ["git", "add", "--", "."], join(dir, "git-add.log"))
  const checks = []
  function scan(stage: string, expected?: string) {
    const failing = expected !== undefined
    const result = execute(
      cwd,
      ["node", "scripts/verify-release.ts", "--only", "hygiene"],
      join(reports, "hygiene-" + stage + ".log"),
      { failing },
    )
    const summary = JSON.parse(result.stdout.trim().split("\n").at(-1)!)
    assert.equal(result.status, Number(failing))
    assert.equal(summary.results.length, 1)
    assert.equal(summary.results[0].gate, "hygiene")
    assert.equal(summary.results[0].failed, Number(failing))
    assert.equal(summary.results[0].findings, Number(failing))
    if (failing) assert.equal(result.output.slice(result.stdout.length).trim(), expected)
  }
  scan("control")
  for (const file of files) {
    const name = "hygiene-" + basename(file)
    const path = join(cwd, file)
    const source = read(path)
    const control = hash(path)
    const expected =
      "FAIL hygiene " + file + " \n" + file + ":" + source.split("\n").length + " local home path"
    let mutant
    try {
      write(path, source + "# fixture " + ["/home", "fictitious", "file"].join("/") + "\n")
      mutant = hash(path)
      assert.notEqual(mutant, control)
      scan(name, expected)
    } finally {
      write(path, source)
      assert.equal(hash(path), control)
    }
    checks.push({ name, file, expected, sha256: { control, mutant, restored: hash(path) } })
    console.log(name, "failed as intended and restored byte for byte")
  }
  scan("restored")
  json(join(reports, "results.json"), [...results, ...checks])
}
