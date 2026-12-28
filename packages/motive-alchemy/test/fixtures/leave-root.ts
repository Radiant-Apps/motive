import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import { userInfo } from "node:os"
import { fileURLToPath } from "node:url"
import { leaveRoot } from "../../src/internal/leaveRoot.ts"

// docker-e2e.test.ts runs this as root in a container of its own. It changes users and owners.
const directory = "/data"
const file = directory + "/motive.sqlite"
const names = ["", "-wal", "-shm", "-journal"].map((suffix) => file + suffix)
const stop = process.argv[2]

if (stop !== undefined) {
  // Stop as if by a power failure, before this change of owner.
  const chown = fs.lchownSync
  let left = Number(stop)
  fs.lchownSync = (...args) => {
    if (left-- === 0) process.kill(process.pid, "SIGKILL")
    chown(...args)
  }
  syncBuiltinESMExports()
  leaveRoot(1000, file)
  assert.deepEqual([process.getuid!(), process.getgid!(), process.getgroups!()], [1000, 1000, [1000]])
  assert.equal(userInfo().username, "node")
  assert.equal(process.env.HOME, userInfo().homedir)
  assert.throws(() => process.setuid!(0))
} else {
  assert.throws(() => leaveRoot(0), /non-root/)
  const others = [directory + "/backup", directory + "/theirs", "/outside/file"]
  const owners = (paths: string[]) => paths.map((path) => fs.lstatSync(path).uid)
  const reset = () => {
    for (const name of fs.readdirSync(directory)) fs.rmSync(directory + "/" + name, { recursive: true })
    fs.chownSync(directory, 0, 0)
    fs.mkdirSync("/outside", { recursive: true })
    for (const path of [...names, ...others]) fs.writeFileSync(path, "")
    fs.chownSync(others[1]!, 2000, 2000)
    fs.symlinkSync("/outside", directory + "/link")
  }
  const start = (changes = 100) => {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), String(changes)], {
      encoding: "utf8",
    })
    assert.deepEqual(owners(others), [0, 2000, 0])
    return run
  }

  const all = [directory, ...names]
  for (let stop = 0; stop < all.length; stop++) {
    reset()
    assert.equal(start(stop).signal, "SIGKILL")
    assert.equal(owners(all).filter((uid) => uid === 1000).length, stop)
    const next = start()
    assert.equal(next.status, 0, next.stderr)
    assert.deepEqual(new Set(owners(all)), new Set([1000]))
  }

  const wal = names[1]!
  const refused: [RegExp, () => void][] = [
    [/-wal belongs to user 2000/, () => fs.chownSync(wal, 2000, 2000)],
    [/-wal is a link/, () => (fs.rmSync(wal), fs.symlinkSync("/outside/file", wal))],
    [/-wal is a link/, () => (fs.rmSync(wal), fs.linkSync(directory + "/backup", wal))],
    [/-wal is a link or no ordinary file/, () => (fs.rmSync(wal), fs.mkdirSync(wal))],
    [/data belongs to user 2000/, () => fs.chownSync(directory, 2000, 2000)],
  ]
  for (const [reason, plant] of refused) {
    reset()
    plant()
    const before = owners(all)
    const run = start()
    assert.equal(run.status, 1)
    assert.match(run.stderr, reason)
    assert.deepEqual(owners(all), before)
  }

  // A user who cannot write to the database cannot serve it.
  reset()
  fs.chmodSync(file, 0o400)
  assert.match(start().stderr, /EACCES.*motive\.sqlite/)
  reset()
  for (const path of names) fs.rmSync(path)
  fs.chmodSync(directory, 0o600)
  assert.match(start().stderr, /EACCES.*\/data/)
  console.log("done")
}
