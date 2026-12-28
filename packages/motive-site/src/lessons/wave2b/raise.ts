import type { Statechart } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, restoredFrame, valueOf } from "../runtime.js"
import * as external from "./charts/raise01.js"
import * as internal from "./charts/raise02.js"
import * as fifo from "./charts/raise03.js"
import { otherQueue } from "./comparisons.js"
import { sources } from "./sources.js"
import { commits, send, start, type Run } from "./trials.js"

const orderId = "order-123"
interface Trial {
  run: Run
  records: readonly string[]
  listener: string
  order: string
}

function checkout(
  model: typeof external | typeof internal | typeof fifo,
  chart: Statechart.AnyStatechart,
  source: string,
  focus: string,
) {
  function trial(run: Run): Trial {
    return {
      run,
      records: Option.getOrThrow(run.snapshot.at(model.Checkout)).recordedIds,
      listener: "Submitted",
      order: model === fifo ? "Primary then audit" : model === internal ? "Primary" : "Client sends",
    }
  }
  const createRuntime = experiment(
    () => trial(start(chart)),
    ({ run, records, listener, order }) => {
      const editing = run.snapshot.configuration.includes("Editing")
      const view = evidence(
        run,
        [
          action("Submit", "Submit order-123", "send", editing),
          ...(model === external
            ? [action("RecordSubmission", "Record submission", "send", !editing)]
            : []),
          ...(model === fifo
            ? [
                action("reverse", "Submit audit first", "preset"),
                action("inactive", "Submit with listener on Editing", "preset"),
                action("original", "Submit primary first", "preset"),
              ]
            : []),
        ],
        [
          readout("Public commands", run.snapshot.program.manifest.accepts.join(", ")),
          readout("Checkout.recordedIds", JSON.stringify(records)),
          ...commits(run),
          readout("Order", order),
          readout("Listener", listener),
        ],
      )
      if (run.snapshot.program.chart !== chart)
        restoredFrame(run.snapshot.program.chart, view.trace.at(-1)!)
      return view
    },
    ({ run }, id) => {
      if (id === "reverse" || id === "inactive") {
        const inactive = id === "inactive"
        const result = otherQueue(orderId, inactive)
        return {
          run: result.run,
          records: result.recordedIds,
          listener: inactive ? "Editing" : "Submitted",
          order: inactive ? "Primary then audit" : "Audit then primary",
        }
      }
      const event = id === "RecordSubmission" ? external.RecordSubmission : model.Submit
      return trial(send(id === "original" ? start(chart) : run, event.make({ orderId })))
    },
  )
  return { chart, source, focus: [focus], createRuntime }
}

export const raise = defineLesson({
  id: "actions/raise",
  title: ".raise",
  examplePrefix: "raise",
  deck: "Queue follow-up internal events with .raise() so multi-step updates commit in a single macrostep.",
  summary:
    "Move RecordSubmission inside the chart with .raise(), compare FIFO ordering across two raises, and see what happens when no active state listens.",
  keywords: ["Checkout", "Submit", "RecordSubmission", "internal", "queue", "FIFO", "macrostep"],
  symbols: [".raise", ".update", "accepts"],
  diagnostics: ["RaisedEventNeedsListener"],
  beats: [
    {
      ...checkout(external, external.CheckoutChart, sources.raise01, "accepts:"),
      title: "Two separate public commands",
      body: "Click `Submit order-123`. Checkout enters `Submitted` with an empty `recordedIds` list until the caller sends `Record submission` in a second commit. If the caller disconnects between the two calls, the order is never recorded.",
    },
    {
      ...checkout(internal, internal.CheckoutChart, sources.raise02, ".raise(RecordSubmission"),
      title: "Raise an internal event on transition",
      body: "Only `Submit` is public now. Its transition raises `RecordSubmission` onto the internal queue. `Submitted` is active when that event runs, appends the ID, and both microsteps commit in one snapshot.",
    },
    {
      ...checkout(fifo, fifo.CheckoutChart, sources.raise03, '"audit:"'),
      title: "FIFO queue order and inactive listeners",
      body: "Click `Submit order-123`, then `Submit audit first`. Multiple raised events run in first-in, first-out order. Click `Submit with listener on Editing` to see that a raised event with no active listener is dropped.",
      note: "`Submit primary first` resets to the displayed program; the other presets reverse the raise order or move the listener onto `Editing`.",
    },
  ],
  proseSections: [
    {
      id: "internal-delivery",
      heading: "When to use .raise() vs. .update() or public events",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `.update()` when the current transition can write the data directly. Use `.raise()` when another active state needs to handle a follow-up event inside the same atomic commit. Keep an event public when an external caller must make a separate decision.",
        },
        {
          _tag: "Paragraph",
          text: "`.raise()` constructs the event locally with `.make(...)` rather than running wire decoding. Eventless (`always`) transitions settle before the next queued internal event runs, and callers only observe the final committed snapshot.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Unheard raised events are dropped",
          text: "Chart validation reports `RaisedEventNeedsListener` if no state anywhere handles a raised event. A listener on an inactive state passes validation, but at runtime Motive drops a raised event if no currently active state handles it; it is not buffered for later.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Run the primary-first checkout submission.",
      expected: "One commit records `order-123` followed by `audit:order-123`.",
      check: (s) =>
        valueOf(s, "Checkout.recordedIds") === '["order-123","audit:order-123"]' &&
        valueOf(s, "Commits after start") === "1",
    },
  ],
})
