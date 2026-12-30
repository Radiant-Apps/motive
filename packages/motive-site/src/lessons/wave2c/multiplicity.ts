import { Selection, type OccurrenceMember } from "@radiantops/motive"
import { Cause, Exit, Option, Schema } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, control, Run, type Chart } from "./lab.js"
import * as epochs01 from "./charts/epochs01.js"
import * as epochs02 from "./charts/epochs02.js"
import * as regions01 from "./charts/regions01.js"
import * as regions02 from "./charts/regions02.js"
import * as regions03 from "./charts/regions03.js"
import * as views01 from "./charts/views01.js"
import * as views02 from "./charts/views02.js"

function list(keys: readonly string[]) {
  return keys.join(" · ") || "∅"
}
function roster(members: readonly OccurrenceMember[]) {
  return list(members.map((member) => member.key!))
}
function outstanding(run: Run) {
  return run.frame.activities.filter((member) => member.status === "Running")
}

function epochs(m: typeof epochs01 | typeof epochs02) {
  return demonstration(
    m.QueueChart,
    lab(m.QueueChart, (run) => {
      const sizes = [run.frame.activities.length]
      let added = false
      return () => {
        const { queue, width } = Option.getOrThrow(run.frame.at(m.JobQueue))
        const next = outstanding(run)[0]
        return {
          rows: [
            readout("Captured", roster(run.frame.activities)),
            readout("Queue", list(queue)),
            readout("Remaining", queue.length),
            readout("Next width", width),
            readout("Epoch sizes", sizes.join(" → ")),
          ],
          controls: [
            control(
              "index",
              next ? "Index " + next.key : "Index next",
              !!next,
              () => {
                const ref = run.frame.activities[0]!.ref
                run.accept(run.sim.resolve(m.Jobs, undefined, { key: next!.key! }), "Index " + next!.key)
                const first = run.frame.activities[0]
                if (first && first.ref !== ref) sizes.push(run.frame.activities.length)
              },
              "resolve",
            ),
            control("enqueue", "Enqueue F", !!next && !added, () => {
              run.accept(run.sim.send(m.Enqueue.make({ job: "F" })))
              added = true
            }),
            control("resize", width === 2 ? "Capture one next time" : "Capture two next time", !!next, () =>
              run.accept(run.sim.send(m.Resize.make({ width: width === 2 ? 1 : 2 }))),
            ),
          ],
        }
      }
    }),
  )
}

function describeExit(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return "Success"
  if (Cause.hasDies(exit.cause)) return "Defect"
  return Cause.hasFails(exit.cause) ? "Failure" : "Interrupted"
}

function rollout(m: typeof regions01 | typeof regions02 | typeof regions03) {
  const createRuntime = lab(m.RolloutChart, (parent) => {
    const children = parent.frame.children.map((member) => ({
      key: member.key!,
      child: new Run(m.RegionChart, parent, member.key),
    }))
    let last = "—"
    function complete(key: string, child: Run, outcome: "finish" | "reject" | "die") {
      if (outcome === "die") {
        child.step({ _tag: "Escalate", cause: Cause.die("Adapter offline") })
        last = "—"
      } else {
        const command = outcome === "reject" && "RejectRegion" in m ? m.RejectRegion : m.FinishRegion
        parent.accept(parent.sim.send(command.make({ key })))
        const mail = parent.plan.find((intent) => intent._tag === "Send")!
        if (mail.member.key !== key) throw new Error("Unexpected region recipient")
        last = mail.address + " → " + mail.member.key
        const event = mail.address === "Reject" && "Reject" in m ? m.Reject : m.Finish
        child.accept(child.sim.send(Schema.decodeUnknownSync(event)(mail.event)))
      }
      parent.deliver(child, "Outcome " + key)
    }
    return () => {
      const members = parent.frame.children
      const pending = members.filter((member) => member.status === "Running")
      const results =
        "Reviewed" in m ? Option.getOrUndefined(parent.frame.at(m.Reviewed))?.results : undefined
      const stop = "StopOnDefect" in m && Option.getOrUndefined(parent.frame.at(m.RollingOut))?.stopOnDefect
      return {
        rows: [
          readout("Last mail", last),
          readout("Outstanding", roster(pending)),
          readout("Mounted", members.length),
          ...children.map(({ key }) => {
            const member = members.find((item) => item.key === key)
            const exit = results?.[key] ?? member?.exit
            return readout(key, exit ? describeExit(exit) : (member?.status ?? "Retired"))
          }),
          ...("RejectRegion" in m
            ? [readout("Progress", list(Option.getOrThrow(parent.frame.at(m.Rollout)).progress))]
            : []),
          ...("Reviewed" in m
            ? [
                readout("On defect", members.length ? (stop ? "Halt" : "Record") : "—"),
                readout(
                  "Regions.Done",
                  results
                    ? Object.entries(results)
                        .map(([key, exit]) => key + " " + describeExit(exit))
                        .join(" · ")
                    : members.length
                      ? "Pending"
                      : "Retired",
                ),
              ]
            : []),
        ],
        controls: [
          ...children.flatMap(({ key, child }) => {
            const active = pending.some((member) => member.key === key)
            return [
              control(
                "finish-" + key,
                "Finish " + key,
                active,
                () => complete(key, child, "finish"),
                "resolve",
              ),
              ...("RejectRegion" in m
                ? [
                    control(
                      "reject-" + key,
                      "Reject " + key,
                      active,
                      () => complete(key, child, "reject"),
                      "reject",
                    ),
                    control(
                      "die-" + key,
                      "Break " + key,
                      active,
                      () => complete(key, child, "die"),
                      "reject",
                    ),
                  ]
                : []),
            ]
          }),
          ...("StopOnDefect" in m
            ? [
                control("stop", "Halt on next defect", !!pending.length && !stop, () =>
                  parent.accept(parent.sim.send(m.StopOnDefect.make({}))),
                ),
              ]
            : []),
        ],
      }
    }
  })
  const relatedCharts: Chart[] = [m.RegionChart]
  return { ...demonstration(m.RolloutChart, createRuntime), relatedCharts }
}

function views(m: typeof views01 | typeof views02) {
  return demonstration(
    m.WorkspaceChart,
    lab(m.WorkspaceChart, (run) => () => {
      const strict = Selection.option(m.watcherView, run.frame)
      const site =
        "workspaceView" in m ? Option.getOrThrow(Selection.option(m.workspaceView, run.frame)) : strict
      const rows = Option.getOrUndefined(site)
      const keys = Object.keys(rows ?? {})
      const settled = Object.values(rows ?? {}).filter((item) => Option.isSome(item.exit)).length
      // This deliberately counts deliveries without accounting for replacement.
      const count = run.trace
        .flatMap((entry) => entry.step?.family ?? [])
        .filter((change) => change._tag === "Settled").length
      const set = (keys: string[]) => run.accept(run.sim.send(m.SetDocuments.make({ keys })))
      return {
        rows: [
          readout("Watching selection", strict._tag),
          readout("Site", rows ? (keys.length ? "Some({" + keys.join(", ") + "})" : "Some({})") : "None"),
          ...["guide", "spec"].flatMap((key) => {
            const row = rows?.[key]
            return [
              readout(
                key,
                !row
                  ? "Missing"
                  : Option.isNone(row.exit)
                    ? "None"
                    : "Some(" + describeExit(row.exit.value) + ")",
              ),
              readout(key + " ref", row?.ref ?? "—"),
            ]
          }),
          readout("Settled now", rows ? settled : "—"),
          ...("Replace" in m ? [readout("Counted events", count)] : []),
        ],
        controls: [
          ...["guide", "spec"].flatMap((key) => {
            const row = rows?.[key]
            const pending = !!row && Option.isNone(row.exit)
            return [
              control(
                "finish-" + key,
                "Finish " + key,
                pending,
                () => run.accept(run.sim.resolve(m.Watchers, key + ".md", { key }), "Finish " + key),
                "resolve",
              ),
              control(
                "fail-" + key,
                "Fail " + key,
                pending,
                () => run.accept(run.sim.reject(m.Watchers, Cause.fail("offline"), { key }), "Fail " + key),
                "reject",
              ),
            ]
          }),
          control("remove", "Remove guide", !!rows?.guide, () =>
            set(keys.filter((key) => key !== "guide")),
          ),
          control("clear", "Close all", !!keys.length, () => set([])),
          control("open", "Open both", !!rows && keys.length < 2, () => set(["guide", "spec"])),
          ...("Pause" in m
            ? [
                control("replace", "Replace guide", !!rows?.guide, () =>
                  run.accept(run.sim.send(m.Replace.make({ key: "guide" }))),
                ),
                control("pause", "Pause watching", !!rows, () =>
                  run.accept(run.sim.send(m.Pause.make({}))),
                ),
                control("resume", "Resume empty", !rows, () => run.accept(run.sim.send(m.Resume.make({})))),
              ]
            : []),
        ],
      }
    }),
  )
}

export const multiplicity = {
  epochs01: epochs(epochs01),
  epochs02: epochs(epochs02),
  regions01: rollout(regions01),
  regions02: rollout(regions02),
  regions03: rollout(regions03),
  views01: views(views01),
  views02: views(views02),
}
