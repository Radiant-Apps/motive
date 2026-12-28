import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { shard } from "../../../scripts/shard.ts"

// Never edit the checkout. Install the exact frozen workspace in an isolated
// directory per mutant, and give each trial a fresh SQL namespace and files.
const root = fileURLToPath(new URL("../../../", import.meta.url))
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const mutants: Record<
  string,
  { file: string; plant: (s: string) => string; proof: string; expected: string; cuts?: string }
> = {
  cas: {
    file: "motive-storage/src/Heads.ts",
    proof: "handoff",
    expected: "stale storage epoch accepted",
    plant: (s) => replace(s, /AND epoch = \$\{epoch\} AND seq = \$\{previous\}/, "AND seq = ${previous}"),
  },
  provider: {
    file: "motive-storage/src/ProviderFence.ts",
    proof: "handoff",
    expected: "stale provider epoch accepted",
    plant: (s) => replace(s, /!row\s*\|\|\s*row\.epoch\s*!==\s*grant\.epoch(?=\s*\|\|)/, "!row"),
  },
  joint: {
    file: "motive-cluster/src/Transport.ts",
    proof: "crash",
    expected: "joint dispatch missing after committed admission",
    plant: (s) => {
      // Remove only Apply's shared transaction. Commit the complete decision
      // on its own, then dispatch the exact same work in a second unit.
      const split = replace(s, /\.annotate\(ClusterSchema\.WithTransaction,\s*true\)(?=\s*class Alarm)/, "")
      return replace(
        split,
        /apply\(\s*session\(payload\.id,\s*String\(requestId\)\),\s*command,\s*payload\.id,?\s*\)/,
        `Effect.gen(function*(){
        const outbox:Array<Effect.Effect<void>>=[]
        const runner=session(payload.id,String(requestId))
        const answer=yield* protect(owner,db.transaction(apply({...runner,enqueue:(...args)=>Effect.sync(()=>{
          outbox.push(runner.enqueue(...args))
        })},command,payload.id)))
        yield* Effect.all(outbox,{discard:true})
        return answer
      })`,
      )
    },
  },
  marker: {
    file: "motive-cluster/src/Staging.ts",
    proof: "crash",
    cuts: "later",
    expected: "missing preparation marker before provider call",
    plant: (s) =>
      replace(
        s,
        /return !!record/,
        "if (record) yield* sql`DELETE FROM ${table} WHERE run_id=${key.run_id}`\n      return !!record",
      ),
  },
  disposition: {
    file: "motive-cluster/src/Staging.ts",
    proof: "crash",
    expected: "lost committed publication disposition",
    plant: (s) =>
      replace(
        s,
        /disposition: "Committed", obligation_id: publication/,
        'disposition: "Abandoning", obligation_id: publication',
      ),
  },
  expiry: {
    file: "motive-cluster/src/Commit.ts",
    proof: "crash",
    cuts: "expiry",
    expected: "expiry consumed without retiring the closed child generation",
    plant: (s) =>
      replace(s, /if \(!held\) return \{ type: "Stale" \}/, 'if (birth || !held) return { type: "Stale" }'),
  },
  receipt: {
    file: "motive-storage/src/Heads.ts",
    proof: "crash",
    expected: "receipt content mismatch must conflict",
    plant: (s) =>
      replace(s, /if \(row\.content_digest !== digest\)(?= return new Engine\.Conflict)/, "if (!digest)"),
  },
}
function replace(source: string, pattern: RegExp, text: string) {
  assert.equal(source.match(new RegExp(pattern, "g"))?.length, 1, "Mutation must be unique")
  return source.replace(pattern, () => text)
}
function run(
  cwd: string,
  [command, ...args]: [string, ...string[]],
  env: NodeJS.ProcessEnv = {},
  allowFailure = false,
) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, ...env },
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  const output = result.stdout + result.stderr
  if (!allowFailure) assert.equal(result.status, 0, output)
  return { output, exit: result.status }
}
const requested = process.argv.slice(2)
const selected =
  requested.length && requested[0] !== "--shard" ? requested : shard(Object.keys(mutants), requested)
for (const name of selected) {
  assert(Object.hasOwn(mutants, name))
  const { file, plant, proof, expected, cuts = "send" } = mutants[name]!
  if (proof === "handoff")
    assert.equal(process.env.MOTIVE_DISPOSABLE, "1", "Requires a disposable PostgreSQL database")
  const workspace = mkdtempSync(join(tmpdir(), "mutant-" + name + "-"))
  const cwd = join(workspace, "copy")
  cpSync(root, cwd, {
    recursive: true,
    filter: (p) =>
      ![".git", ".jj", ".local", "node_modules", "notes", "probes", "verification", "dist"].includes(
        basename(p),
      ),
  })
  run(cwd, ["pnpm", "install", "--frozen-lockfile", "--offline"])
  const path = join(cwd, "packages", file)
  const original = readFileSync(path)
  const changed = plant(original.toString("utf8"))
  assert.notEqual(sha(original), sha(changed))
  function test(stage: string) {
    const directory = join(workspace, stage)
    mkdirSync(directory)
    const tsc = join(cwd, "node_modules/.bin/tsc")
    run(cwd, [tsc, "-b", "packages/motive-cluster", "--force"])
    run(cwd, [tsc, "-p", "packages/motive-cluster/tsconfig.proof.json"])
    const script = proof === "handoff" ? "Handoff.js" : "Crash.js"
    const result = run(
      cwd,
      ["node", join("packages/motive-cluster/.local/proof/motive-cluster/proof", script)],
      {
        MOTIVE_DISPOSABLE: process.env.MOTIVE_DISPOSABLE ?? "0",
        MOTIVE_TRIALS: "1",
        MOTIVE_CUTS: cuts,
        MOTIVE_PROOF_PREFIX: name + stage,
        MOTIVE_PROOF_DIR: directory,
        ARTIFACTS: directory,
      },
      true,
    )
    writeFileSync(join(directory, "result.log"), result.output)
    if (stage === "mutated") {
      assert.notEqual(result.exit, 0, "Mutant survived")
      assert(result.output.includes(expected), result.output)
    } else assert.equal(result.exit, 0, result.output)
    return result.exit
  }
  const control = test("baseline")
  let mutant
  try {
    writeFileSync(path, changed)
    mutant = test("mutated")
  } finally {
    writeFileSync(path, original)
    assert.equal(sha(readFileSync(path)), sha(original))
    assert.equal(sha(readFileSync(join(root, "packages", file))), sha(original))
  }
  const restored = test("restored")
  const report = {
    name,
    file,
    backend: process.env.MOTIVE_DISPOSABLE === "1" ? "postgres18" : "sqlite",
    proof,
    expected,
    exit: { control, mutant, restored },
    sha256: { control: sha(original), mutant: sha(changed), restored: sha(readFileSync(path)) },
  }
  writeFileSync(
    join(process.env.ARTIFACTS ?? workspace, "falsify-" + name + ".json"),
    JSON.stringify(report, null, 2) + "\n",
  )
  console.log("killed", name, expected)
}
