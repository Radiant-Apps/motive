import { Effect, Exit, Option } from "effect"
import { Publication, ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { readout } from "../runtime.js"
import { control, lab, operation, Run } from "./lab.js"
import * as first from "./charts/output01.js"
import * as second from "./charts/output02.js"
import * as last from "./charts/output03.js"

function publication(example: typeof first | typeof second | typeof last) {
  return lab(example.chart, () => {
    const run = new Run(example.chart)
    const member = run.member
    const provider = Object.values(run.snapshot.facets.providers)[0]!
    const calls: string[] = []
    const { hooks, visible, staged } = example.store(calls)
    const paths: ResourceProtocol.Output[] = []
    const settled = new Set<string>()
    let manifest: Decision | undefined
    let failure = false
    let lost = false
    let replay = "None"
    let publication: ReturnType<typeof operation> | undefined
    let confirmations = 0
    let ack = "None"
    const scope = (path: ResourceProtocol.Output["path"]) => ({
      ...ResourceProtocol.operation(provider, member, path),
      provenance: { _tag: "ExternalAdmission" as const, admissionId: member.ref },
      profile: undefined,
    })
    function prepare(error: boolean, distinct = false) {
      failure = error
      const fields = [error ? "rejection" : "evidence", ...(example === first ? [] : ["audit"])]
      for (const field of fields) {
        const path = Publication.pathFor([field], error ? 0 : undefined)
        const material = { rawToken: distinct && field === "audit" ? "second" : "sample" }
        const key = Effect.runSync(hooks.prepare({ ...scope(path), material }))
        paths.push({ path, key, provider: provider.id })
      }
    }
    function commit() {
      const value = Object.fromEntries(paths.map((o) => [o.path.at(-1)!, o.key]))
      manifest = run.finish(failure ? Exit.fail(value) : Exit.succeed(value))
      // Keep each button attached to its original path when the manifest orders fields differently.
      const rows = run.member.publications!
      for (const [i, path] of paths.entries())
        paths[i] = rows.find((row) => Publication.address(row) === Publication.address(path))!
    }
    function settle(row: ResourceProtocol.Output, drop = false) {
      const step = manifest!
      const index = step.plan.findIndex(
        (i) => i._tag === "Settle" && Publication.address(i.operation) === Publication.address(row),
      )
      const op = operation(step, index)
      publication = op
      const repeated = visible.has(op.commit.id)
      Effect.runSync(hooks.settle({ ...op }))
      if (drop) {
        lost = true
        ack = "Lost"
        run.restore()
        return
      }
      if (repeated) {
        replay = op.commit.id
        lost = false
      }
      ack = run.confirm(row, member).outcome
      if (ack === "Handled") confirmations++
      settled.add(Publication.address(row))
    }
    return () => {
      const fresh = paths.length === 0
      const pending = paths.filter((o) => !settled.has(Publication.address(o)))
      const current = run.member
      const state = Option.getOrUndefined(run.snapshot.at(example.Issuing))
      return {
        run,
        controls: [
          control("success", "Prepare success", fresh, () => {
            prepare(false)
            if (example === first) commit()
          }),
          control(
            "error",
            "Prepare rejection",
            fresh,
            () => {
              prepare(true)
              if (example === first) commit()
            },
            "reject",
          ),
          ...(example !== first
            ? [
                control("distinct", "Prepare different keys", fresh, () => prepare(false, true)),
                control("crash", "Crash before commit", !fresh && !manifest, () => {
                  run.restore()
                  for (const row of paths) Effect.runSync(hooks.abandon(scope(row.path)))
                  paths.length = 0
                }),
                control("commit", "Commit manifest", !fresh && !manifest, commit),
              ]
            : []),
          ...(example === last
            ? [
                control("lose", "Settle and lose reply", !!manifest && !!pending.length && !lost, () =>
                  settle(pending[0]!, true),
                ),
                control("leave", "Exit owner", !!manifest && !!current, () =>
                  run.step({ _tag: "Event", event: last.Leave.make({}) }, "Leave"),
                ),
              ]
            : []),
          ...paths.map((o, i) =>
            control(
              "confirm" + i,
              (lost && pending[0] === o ? "Replay " : "Confirm ") + o.path.join("."),
              !!manifest && pending.includes(o),
              () => settle(o),
              "resolve",
            ),
          ),
        ],
        rows: [
          readout("Attempt", current?.status ?? (state ? "Delivered" : "Retired")),
          readout(
            "Prepared paths",
            paths.map((p) => p.path.join(".") + " → " + String(p.key)).join(", ") || "None",
          ),
          readout("Staged", staged.size),
          readout("Manifest", manifest ? "#" + manifest.snapshot.seq : "Absent"),
          readout("Confirmations", confirmations),
          readout("Last settlement", publication ? JSON.stringify(publication) : "None"),
          readout("Replay deduplicated", replay === "None" ? "No" : "Yes"),
          readout("Visible publications", visible.size),
          readout("Last reply", ack),
          readout("Replayed commit", replay),
          readout("Provider calls", calls.join(" → ") || "None"),
          readout("IssueToken", state?.result ?? (current ? "Pending" : "Owner exited")),
        ],
      }
    }
  })
}
export const outputs = {
  output01: publication(first),
  output02: publication(second),
  output03: publication(last),
}
