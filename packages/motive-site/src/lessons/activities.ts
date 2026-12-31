import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { defineLesson, demonstration } from "./authoring.js"
import * as bare from "./charts/review01.js"
import { Accepted, Cancel, Cancelled, Checking, ReviewChart, ReviewOrder } from "./charts/review02.js"
import { action, evidence, experiment, readout, valueOf } from "./runtime.js"
import { sources } from "./sources/activities.js"

const idle = experiment(
  () => Effect.runSync(Simulator.make(bare.ReviewChart)),
  (run) =>
    evidence(
      run,
      [],
      [
        readout("snapshot.at(Checking)", run.snapshot.at(bare.Checking)._tag, "active"),
        readout("Mounted activities", run.snapshot.activities.length),
      ],
    ),
  (run) => run,
)

function respond(run: Simulator.Simulator<typeof ReviewChart>, id: string) {
  const next =
    id === "resolve" ? run.resolve(ReviewOrder, { approvalCode: "approved-42" }) : run.send(Cancel.make({}))
  return Result.getOrThrow(next)
}

const reviewing = experiment(
  () => Effect.runSync(Simulator.make(ReviewChart)),
  (run) => {
    const { snapshot } = run
    const member = snapshot.activities[0]
    const mounted = member?.status === "Running"
    const input = member && Schema.decodeUnknownSync(ReviewOrder.spec.input)(member.input)
    return evidence(
      run,
      [
        action("resolve", "Resolve ReviewOrder", "resolve", mounted),
        action("cancel", "Cancel", "send", mounted),
      ],
      [
        readout("Mounted activities", snapshot.activities.length, mounted ? "active" : "neutral"),
        readout("ReviewOrder.input.orderId", input?.orderId ?? "None"),
        readout("snapshot.at(Checking)", snapshot.at(Checking)._tag),
        readout(
          "snapshot.at(Accepted)",
          snapshot.at(Accepted)._tag,
          Option.isSome(snapshot.at(Accepted)) ? "ok" : "neutral",
        ),
        readout("snapshot.at(Cancelled)", snapshot.at(Cancelled)._tag),
      ],
      { resolve: "ReviewOrder.Done" },
    )
  },
  respond,
)

export const activities = defineLesson({
  id: "side-effects/activities-and-invoke",
  title: "Activities & invoke",
  examplePrefix: "review",
  deck: "Bind async work to a state with invoke so it starts on entry and cancels automatically on exit.",
  summary:
    "Resolve a running order review or cancel it early, and see how mounted activities follow the state lifetime.",
  keywords: ["ReviewOrder", "Activity", "cancel", "owner", "lifetime", "invoke"],
  symbols: ["Activity.make", "invoke", "ReviewOrder.Done", "simulator.resolve"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      ...demonstration(bare.ReviewChart, idle),
      source: sources.review01,
      focus: ["class Checking"],
      title: "A state without invoke runs no work",
      body: "`Checking` is active, but nothing in its rules starts an async review. Check `Mounted activities`: it stays at `0`.",
    },
    {
      ...demonstration(ReviewChart, reviewing),
      source: sources.review02,
      focus: ["Activity.make", "invoke(ReviewOrder", "on(ReviewOrder.Done", "on(Cancel"],
      title: "Start the review with invoke",
      body: "Entering `Checking` captures `orderId` and mounts `ReviewOrder`. Resolve it to reach `Accepted`, or reset and send `Cancel` to leave `Checking` and cancel the in-flight review automatically.",
      note: "The simulator injects a typed completion directly. In production, supply the Effect handler through `ReviewChart.toLayer`.",
    },
  ],
  proseSections: [
    {
      id: "where-work-runs",
      heading: "Separating declaration, scheduling, and execution",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Activity.make` defines the input and outcome schemas, `invoke` ties the work to a state’s active lifetime, and the engine runs the bound Effect handler. Omitting a required `Done` or `Error` handler fails chart validation with `WorkOutcomeNeedsHandler`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Leave Checking before approval arrives.",
      expected: "`Cancelled` is present, `Accepted` is absent and no Activity remains mounted.",
      check: (s) =>
        valueOf(s, "snapshot.at(Cancelled)") === "Some" &&
        valueOf(s, "snapshot.at(Accepted)") === "None" &&
        valueOf(s, "Mounted activities") === "0",
    },
  ],
})
