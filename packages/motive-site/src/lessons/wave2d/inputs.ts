import { ResourceProtocol } from "@radiantops/motive/driver"
import { Selection, type Frame } from "@radiantops/motive"
import { Effect, Exit, Option, Schema } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, request, Run } from "./lab.js"
import * as copy from "./charts/overview01.js"
import * as unsafe from "./charts/private01.js"
import * as mount from "./charts/private02.js"
import * as words from "./charts/private03.js"
import * as single from "./charts/input01.js"
import * as nested from "./charts/input02.js"

// The program and Resource definitions are executable declarations. Serialize
// the instance data, including all work, grants and provider records.
export function serialize(frame: Frame) {
  const { program: _program, ...data } = frame
  return JSON.stringify({
    ...data,
    facets: {
      ...data.facets,
      providers: Object.values(frame.facets.providers).map(({ resource, ...p }) => ({
        ...p,
        resource: resource.tag,
      })),
    },
  })
}
function matches(text: string) {
  return text.split(words.sentinel).length - 1
}
function open(frame: Frame) {
  const doc = copy.openDraft(request(frame).key)
  return { doc, material: copy.stage(doc) }
}
const overview01 = lab(copy.chart, () => {
  const run = new Run(copy.chart)
  const original = request(run.snapshot)
  let local: ReturnType<typeof open> | undefined = open(run.snapshot)
  let crashed = false
  let direction: "Input" | "Output" | undefined
  let askKey = false
  let feedback = "Choose Input or Output"
  function inspect(directionName: "Input" | "Output") {
    direction = directionName
    askKey = false
    feedback = directionName === "Input" ? "Does the bearer token cross?" : "Does the staging text cross?"
  }
  function classify(durable: boolean) {
    const sample = askKey ? original.key : direction === "Input" ? local!.doc.bearer : local!.material.text
    const saved = serialize(run.snapshot).includes(sample)
    feedback = (saved === durable ? "Correct · " : "Try again · ") + (saved ? "Saved" : "Process-local")
    if (saved === durable && direction === "Input" && !askKey) {
      askKey = true
      feedback += " · What about draft.md?"
    }
  }
  return () => {
    const key = Option.getOrThrow(run.snapshot.at(copy.Copier)).copy
    const claim = run.member?.claims?.[0]
    return {
      run,
      controls: [
        control("input", "Inspect Input", !!claim, () => inspect("Input")),
        control("output", "Inspect Output", !!claim, () => inspect("Output")),
        control("saved", "Saved", !!local && !!direction, () => classify(true)),
        control("local", "Process-local", !!local && !!direction, () => classify(false)),
        control("crash", "Lose process", !!local && !crashed, () => {
          local = undefined
          crashed = true
          run.restore()
        }),
        control("recover", "Reacquire", !local && !!claim, () => {
          local = open(run.snapshot)
        }),
        control(
          "publish",
          "Publish copy",
          !!local,
          () => {
            run.finish(Exit.succeed({ copy: "copy-1" }))
            run.confirm(run.member.publications![0]!)
            local = undefined
          },
          "resolve",
        ),
      ],
      rows: [
        readout("Direction", direction ?? "Choose a direction"),
        readout("Classify", local ? feedback : "Local scope closed"),
        readout(
          "Crosses checkpoint",
          direction === "Input"
            ? "Key and admitted grant"
            : direction === "Output"
              ? "Committed publication key"
              : "Select Input or Output",
        ),
        readout("Draft key", typeof claim?.key === "string" ? claim.key : "Closed"),
        readout("Original grant", claim?.grant.id === original.grant.id ? "Held" : "Released"),
        readout("Published key", key ?? "Pending"),
        readout("Local text", local?.doc.text ?? "Absent"),
        readout("Bearer token", local?.doc.bearer ?? "Absent"),
        readout("File handle", local ? "Open · " + local.doc.handle.read() : "Absent"),
        readout("Staging material", local?.material.text ?? "Absent"),
        readout("Process", crashed ? (local ? "Reacquired" : key ? "Finished" : "Lost") : "Original"),
      ],
    }
  }
})
const private01 = lab(unsafe.chart, () => {
  let leak = false
  let run = new Run(unsafe.chart, false)
  return () => ({
    run,
    controls: [
      control("field", "Save text as state", !leak, () => {
        leak = true
        run = new Run(unsafe.chart, true)
      }),
      control("key", "Use only the key", leak, () => {
        leak = false
        run = new Run(unsafe.chart, false)
      }),
    ],
    rows: [
      readout("Durable input", JSON.stringify(run.member.input)),
      readout("State fields", JSON.stringify(run.snapshot.states)),
      readout("Snapshot matches", matches(serialize(run.snapshot))),
    ],
  })
})
const private02 = lab(mount.chart, () => {
  let run: Run | undefined
  return () => ({
    ...(run && { run }),
    controls: [
      control("mount", "Mount DraftFiles", !run, () => {
        run = new Run(mount.chart)
      }),
    ],
    rows: [
      readout("chart.resourceRequirements", (run ? mount.chart : mount.open).resourceRequirements.length),
      readout("Claim", run ? request(run.snapshot).key : "No provider"),
    ],
  })
})
const private03 = lab(words.chart, () => {
  const run = new Run(words.chart)
  const initial = run.snapshot
  const grant = request(initial)
  let seen = ""
  let result: ReturnType<Run["finish"]> | undefined
  function count() {
    const document = Effect.runSync(words.hooks.acquire({ ...grant }))
    seen = document.text
    const exit = Exit.succeed(words.count(document))
    Effect.runSync(words.hooks.release({ ...grant, value: document, exit }))
    result = run.finish(exit)
    const index = result.plan.findIndex((item) => item._tag === "Release")
    const release = result.plan[index]
    if (release?._tag !== "Release") throw new Error("Missing draft release")
    Effect.runSync(
      words.hooks.releaseGrant({
        ...grant,
        disposition: release.disposition,
        commit: ResourceProtocol.commit(result.snapshot, result.snapshot.seq, index),
      }),
    )
  }
  return () => {
    const projection = Selection.option(words.projection, run.snapshot)
    const scans = [
      serialize(initial) + serialize(run.snapshot),
      JSON.stringify(initial.activities[0]!.claims),
      JSON.stringify(result?.snapshot.states),
      JSON.stringify(projection),
    ]
    const labels = ["Snapshots", "Claims", "Outcome", "Projection"]
    return {
      run,
      controls: [control("count", "Count and scan", !result, count, "resolve")],
      rows: [
        readout("Handler input", seen || "Waiting"),
        readout("Word count", Option.getOrThrow(projection).words ?? "Pending"),
        ...labels.map((name, i) => readout(name, result ? matches(scans[i]!) : "Not scanned")),
        readout("Durable matches", result ? matches(scans.join("")) : "Not scanned"),
      ],
    }
  }
})
const input01 = lab(single.chart, () => {
  const run = new Run(single.chart)
  let value: single.Acquired | undefined
  const producer: single.Claim = single.Producer.make(single.claim)
  const durable: single.Saved = Schema.decodeUnknownSync(single.Durable)(run.member.input)
  return () => ({
    run,
    controls: [
      control("acquire", "Acquire doc-42", !value, () => {
        value = single.Handler.make({ document: Effect.runSync(single.hooks.acquire()) })
        Effect.runSync(single.hooks.release())
      }),
    ],
    rows: [
      readout("Producer", JSON.stringify(producer)),
      readout("Durable", JSON.stringify(durable)),
      readout("Handler", value ? JSON.stringify(value) : "Waiting"),
    ],
  })
})
const input02 = lab(nested.chart, () => {
  const run = new Run(nested.chart, 1)
  const claim = run.member.claims![0]!
  const paths = [claim.path, ...(claim.aliases ?? [])]
  const value = Effect.runSync(nested.hooks.acquire())
  const plan = run.snapshot.program.mounts[run.member.mount]!.inputPlan!
  const handler = plan.map(run.member.input, "durable", "handler", (_, path) => {
    if (!paths.some((p) => JSON.stringify(p) === JSON.stringify(path)))
      throw new Error("Missing input path")
    return value
  })
  Effect.runSync(nested.hooks.release())
  const projected = Schema.decodeUnknownSync(
    Schema.Struct({ documents: Schema.Array(Schema.Struct({ source: Schema.Unknown })) }),
  )
  let index = 0
  let result = "Compatible"
  return () => {
    const at = (input: unknown) => JSON.stringify(projected(input).documents[index]!.source)
    return {
      run,
      controls: [
        control("alias", "Switch field", true, () => {
          index = 1 - index
        }),
        control(
          "conflict",
          "Ask for 2 on the alias",
          true,
          () => {
            result = law(() => new Run(nested.chart, 2))
          },
          "reject",
        ),
      ],
      rows: [
        readout("Field", paths[index]!.join(".")),
        readout("Producer", at(nested.produce(1))),
        readout("Durable", at(run.member.input)),
        readout("Handler", at(handler)),
        readout("Grants", run.member.claims!.length),
        readout("Admission", result),
      ],
    }
  }
})
export const inputs = { overview01, private01, private02, private03, input01, input02 }
