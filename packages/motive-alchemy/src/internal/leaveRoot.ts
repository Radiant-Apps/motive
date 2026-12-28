import { accessSync, constants, lchownSync, lstatSync } from "node:fs"
import { userInfo } from "node:os"
import { dirname, resolve } from "node:path"

/**
 * Let the process continue as user `id`, who then owns the SQLite database.
 *
 * Motive's own Docker image starts as root for two reasons. Only root can read secret files that
 * belong to whoever deployed, and only root can take over a volume that an earlier release filled.
 * If this throws, the process must end. It may still be root, or may not be able to write.
 */
export function leaveRoot(id: number, sqlite?: string) {
  if (id <= 0) throw new Error("Expected a non-root user")
  const found: { path: string; uid: number; mode: number }[] = []
  if (sqlite !== undefined) {
    const file = resolve(sqlite)
    const directory = dirname(file)
    // Check everything before the first change. Every other file in the volume keeps its owner.
    for (const path of [directory, file, file + "-wal", file + "-shm", file + "-journal"]) {
      const info = lstatSync(path, { throwIfNoEntry: path === directory })
      if (!info) continue
      // A link can lead out of the volume.
      if (path === directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1)
        throw new Error(
          path + (path === directory ? " is not a directory" : " is a link or no ordinary file"),
        )
      if (info.uid !== 0 && info.uid !== id) throw new Error(path + " belongs to user " + String(info.uid))
      const mode = constants.R_OK | constants.W_OK | (path === directory ? constants.X_OK : 0)
      found.push({ path, uid: info.uid, mode })
    }
  }
  // If the process stops in between, the next start takes over the rest.
  for (const { path, uid } of found) if (uid === 0) lchownSync(path, id, id)
  process.setgroups!([])
  process.setgid!(id)
  process.setuid!(id)
  process.env.HOME = userInfo().homedir
  for (const { path, mode } of found) accessSync(path, mode)
}
