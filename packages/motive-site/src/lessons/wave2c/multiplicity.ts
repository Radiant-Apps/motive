import { Selection, type OccurrenceMember } from "@radiantops/motive"
import { Delivery } from "@radiantops/motive/driver"
import { Cause, Exit, Option, Result, Schema } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, control, Run, type Chart } from "./lab.js"
import * as named01 from "./charts/named01.js"
import * as named02 from "./charts/named02.js"
import * as fixed01 from "./charts/fixed01.js"
import * as fixed02 from "./charts/fixed02.js"
import * as dynamic01 from "./charts/dynamic01.js"
import * as dynamic02 from "./charts/dynamic02.js"
import * as identity01 from "./charts/identity01.js"
import * as identity02 from "./charts/identity02.js"
import * as identity03 from "./charts/identity03.js"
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

function artwork(m: typeof named01 | typeof named02) {
  return demonstration(
    m.ArtworkChart,
    lab(m.ArtworkChart, (run) => {
      const binding =
        "Thumbnail" in m
          ? named02.ArtworkChart.registration(m.bindings)
          : named01.ArtworkChart.registration(m.bindings)
      return () => {
        const at = (name: string) =>
          run.frame.activities.find((member) => run.frame.program.mounts[member.mount]!.name === name)
        const hero = at(m.RenderAsset.name)
        const thumbnail = "Thumbnail" in m ? at(m.Thumbnail.name) : undefined
        return {
          rows: [
            readout("Implementation", "activities." + m.RenderAsset.tag),
            readout("Hero", Option.getOrThrow(run.frame.at(m.Hero)).file || "Running"),
            readout("Hero ref", hero?.ref ?? "—"),
            ...("Thumbnail" in m
              ? [
                  readout("Thumbnail", Option.getOrThrow(run.frame.at(m.Preview)).file || "Running"),
                  readout("Thumbnail ref", thumbnail?.ref ?? "—"),
                ]
              : []),
          ],
          controls: [
            control("hero", "Render hero", !!hero, () => run.execute(hero!, binding), "resolve"),
            control("restartHero", "Restart hero", true, () =>
              run.accept(run.sim.send(m.RestartHero.make({}))),
            ),
            ...("Thumbnail" in m
              ? [
                  control(
                    "thumbnail",
                    "Render thumbnail",
                    !!thumbnail,
                    () => run.execute(thumbnail!, binding),
                    "resolve",
                  ),
                  control("restartThumbnail", "Restart thumbnail", true, () =>
                    run.accept(run.sim.send(m.RestartThumbnail.make({}))),
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

const singles = demonstration(
  fixed01.ShippingChart,
  lab(fixed01.ShippingChart, (run) => () => {
    const sites = [fixed01.Alpha, fixed01.Beta, fixed01.Gamma]
    const pending = run.frame.activities.map((member) => run.frame.program.mounts[member.mount]!.name)
    return {
      rows: sites.map((site) => readout(site.name, pending.includes(site.name) ? "Running" : "Delivered")),
      controls: sites.map((site) =>
        control(
          site.name,
          "Deliver " + site.name,
          pending.includes(site.name),
          () => run.accept(run.sim.resolve(site, undefined), site.name + ".Done"),
          "resolve",
        ),
      ),
    }
  }),
)

const batch = demonstration(
  fixed02.ShippingChart,
  lab(fixed02.ShippingChart, (run) => {
    let result = "Armed"
    const edit = (keys: string[]) => {
      run.accept(run.sim.send(fixed02.Edit.make({ keys })))
      result = "Edited"
    }
    return () => {
      const desired = Option.getOrThrow(run.frame.at(fixed02.Shipping)).desired
      const receipts = Option.getOrThrow(run.frame.at(fixed02.Delivering)).receipts
      const next = outstanding(run)[0]
      return {
        rows: [
          readout("Desired", list(desired)),
          readout("Captured", roster(run.frame.activities)),
          readout("Outstanding", roster(outstanding(run))),
          readout("Deliveries.Done", receipts ? (receipts.length ? list(receipts) : "{}") : "Pending"),
          readout("Capture", result),
        ],
        controls: [
          control("edit", "Request beta and delta", true, () => edit(["beta", "delta"])),
          control("empty", "Clear request", true, () => edit([])),
          control("duplicate", "Request alpha twice", true, () => edit(["alpha", "alpha"])),
          control("rearm", "Rearm deliveries", true, () => {
            const response = run.sim.send(fixed02.Rearm.make({}))
            if (Result.isFailure(response)) result = response.failure._tag
            else {
              run.accept(response)
              result = "Armed"
            }
          }),
          control(
            "deliver",
            next ? "Deliver " + next.key : "Deliver next",
            !!next,
            () =>
              run.accept(
                run.sim.resolve(fixed02.Deliveries, undefined, { key: next!.key! }),
                "Deliver " + next!.key,
              ),
            "resolve",
          ),
        ],
      }
    }
  }),
)

function documents(m: typeof dynamic01 | typeof dynamic02) {
  return demonstration(
    m.WorkspaceChart,
    lab(m.WorkspaceChart, (run) => {
      let previous = "∅"
      const capture = () => {
        previous = roster(run.frame.activities)
      }
      const open = (keys: readonly string[]) => {
        capture()
        run.accept(run.sim.send(m.OpenDocuments.make({ keys })))
      }
      return () => {
        const state = Option.getOrThrow(run.frame.at(m.Watching))
        const desired = state.desired
        const pending = outstanding(run)
        return {
          rows: [
            readout("Desired", list(desired)),
            readout("Previous roster", previous),
            readout("Mounted", roster(run.frame.activities)),
            readout("Outstanding", roster(pending)),
            ...("events" in state ? [readout("Lifecycle", state.events.join(" → ") || "—")] : []),
          ],
          controls: [
            control("open", "Open changelog", !desired.includes("changelog"), () =>
              open([...desired, "changelog"]),
            ),
            control("close", "Close guide", desired.includes("guide"), () =>
              open(desired.filter((key) => key !== "guide")),
            ),
            control(
              "both",
              "Open guide and spec",
              !desired.includes("guide") || !desired.includes("spec"),
              () => open([...new Set([...desired, "guide", "spec"])]),
            ),
            control("clear", "Close all", !!desired.length, () => open([])),
            control(
              "finish",
              "Finish all watchers",
              !!pending.length,
              () => {
                capture()
                for (const { key } of pending)
                  run.accept(run.sim.resolve(m.Watchers, undefined, { key: key! }), "Finish " + key)
              },
              "resolve",
            ),
            ...("StartEmpty" in m
              ? [
                  control("empty", "Start Watching empty", true, () => {
                    capture()
                    run.accept(run.sim.send(m.Stop.make({})))
                    run.accept(run.sim.send(m.StartEmpty.make({})))
                  }),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

function identity(m: typeof identity01 | typeof identity02 | typeof identity03) {
  return demonstration(
    m.WorkspaceChart,
    lab(m.WorkspaceChart, (run) => {
      let retired: OccurrenceMember | undefined
      let delivery = "—"
      return () => {
        const member = run.frame.activities[0]
        const desired =
          "Edit" in m ? Option.getOrThrow(run.frame.at(m.Watching)).path : String(member!.input)
        const running = member?.status === "Running"
        return {
          rows: [
            readout("Key", member?.key ?? "Absent"),
            readout("Desired path", desired),
            readout("Admitted input", member ? String(member.input) : "—"),
            readout("revision", member?.revision ?? "—"),
            readout("microstep", member?.microstep ?? "—"),
            readout("ordinal", member?.ordinal ?? "—"),
            readout("ref", member?.ref ?? "—"),
            readout("attempt", member?.attempt ?? "—"),
            readout("Exit", member?.exit ? describeExit(member.exit) : member ? "Pending" : "—"),
            ...("SetOpen" in m
              ? [readout("Old ref", retired?.ref ?? "—"), readout("Delivery", delivery)]
              : []),
          ],
          controls: [
            control(
              "finish",
              "Finish guide",
              running,
              () => run.accept(run.sim.resolve(m.Watchers, undefined, { key: "guide" }), "Finish guide"),
              "resolve",
            ),
            ...("Edit" in m
              ? [
                  control("edit", "Edit path to v2", desired !== "guide-v2.md", () =>
                    run.accept(run.sim.send(m.Edit.make({ path: "guide-v2.md" }))),
                  ),
                  control("restart", "Restart captured work", !!member, () =>
                    run.accept(run.sim.send(m.Restart.make({ key: "guide" }))),
                  ),
                  control("cancel", "Cancel guide", running, () =>
                    run.accept(run.sim.send(m.Cancel.make({ key: "guide" }))),
                  ),
                ]
              : []),
            ...("SetOpen" in m
              ? [
                  control("remove", "Remove guide", !!member, () => {
                    retired = member
                    delivery = "Held"
                    run.accept(run.sim.send(m.SetOpen.make({ open: false })))
                  }),
                  control("add", "Reopen guide", !member, () =>
                    run.accept(run.sim.send(m.SetOpen.make({ open: true }))),
                  ),
                  control(
                    "late",
                    "Deliver old result",
                    !!retired && running,
                    () => {
                      delivery = run.step(
                        {
                          ...retired!,
                          _tag: "Outcome",
                          finish: Delivery.finish(retired!.delivery!),
                          exit: Exit.succeed(undefined),
                        },
                        "Old guide",
                      )
                    },
                    "resolve",
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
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
  named01: artwork(named01),
  named02: artwork(named02),
  fixed01: singles,
  fixed02: batch,
  dynamic01: documents(dynamic01),
  dynamic02: documents(dynamic02),
  identity01: identity(identity01),
  identity02: identity(identity02),
  identity03: identity(identity03),
  epochs01: epochs(epochs01),
  epochs02: epochs(epochs02),
  regions01: rollout(regions01),
  regions02: rollout(regions02),
  regions03: rollout(regions03),
  views01: views(views01),
  views02: views(views02),
}
