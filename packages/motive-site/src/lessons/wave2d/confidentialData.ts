import { failureLab, sentinelLab } from "../../demos/confidential/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as unsafe } from "./charts/private01.js"
import { chart as mounted } from "./charts/private02.js"
import { chart as counting } from "./charts/private03.js"
import { sources } from "./sources.js"

const declarations = `const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
})
const DraftFiles = DraftFile.as("DraftFiles")

const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Int,
})`

const counter = `import {
  Activity, Resource, Rules, State, Statechart, StatechartEngine,
} from "@radiantops/motive"
import { Effect, Layer, Option, Schema, Stream } from "effect"

${declarations}

const rules = Rules.of<typeof Counting>()
class Counting extends State.Atomic<Counting>()("Counting", {
  words: Schema.optionalKey(Schema.Int),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({
      document: DraftFile.acquire("draft.md"),
    })),
    on(CountWords.Done).update(Counting, ({ event }) => ({
      words: event.value,
    })),
    on(CountWords.Error),
  ])
}
const chart = Statechart.make(Counting)
const hooks = DraftFile.of({
  acquire: ({ key }) => Effect.succeed({
    text: "Withhold " + key + " from publication TOP-SECRET-SENTINEL-42",
  }),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
const handlers = {
  activities: {
    CountWords: CountWords.of(({ input }) =>
      Effect.succeed(input.document.text.trim().split(/\\s+/u).length),
    ),
  },
}
const live = chart.toLayer(handlers).pipe(
  Layer.provide(DraftFile.toLayer(hooks)),
  Layer.provideMerge(StatechartEngine.layerMemory),
)

const count = Effect.gen(function* () {
  const client = (yield* chart.client)(Statechart.id("draft"))
  yield* client.start()
  const done = yield* client.changes.pipe(
    Stream.filter(snapshot => !snapshot.activities.length),
    Stream.runHead,
  )
  return Option.getOrThrow(Option.getOrThrow(done).at(Counting)).words
})
console.log(await Effect.runPromise(count.pipe(Effect.provide(live)))) // 5`

const redact = `on(CountWords.Defect).update(Counting, ({ event }) => ({
  evidence: Incident.redact(event.incident).cause,
}))`
const handling = `import {
  Activity, Incident, Resource, Rules, State, Statechart,
} from "@radiantops/motive"
import { Schema } from "effect"

${declarations}

const rules = Rules.of<typeof Counting>()
class Counting extends State.Atomic<Counting>()("Counting", {
  evidence: Schema.optionalKey(Schema.Array(Schema.Struct({
    kind: Schema.String,
    index: Schema.Int,
  }))),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFiles),
    invoke(CountWords, () => ({
      document: DraftFile.acquire("draft.md"),
    })),
    on(CountWords.Done),
    on(CountWords.Error),
    ${redact.replaceAll("\n", "\n    ")},
  ])
}
export const chart = Statechart.make(Counting)`

const { lesson } = defineLesson({
  id: "resource-boundaries/confidential-and-external-data",
  title: "Confidential & External Data",
  examplePrefix: "confidential-and-external-data",
  pageLayout: "reference",
  deck: "Your word counter needs the full draft. A runner picking up after a crash only needs a key it can use to open the draft again.",
  opening: [
    "If you put the text in a state field or a plain Activity input, Motive writes it into the checkpoint. Declare the field as `DraftFile.Input` and the state machine keeps a claim for the file. The provider supplies the live document when the handler runs.",
  ],
  summary:
    "Run CountWords and look for the draft in snapshots, claims, the provider ledger, timeline rows, selections, incidents and logs.",
  keywords: ["confidential", "sentinel", "draft.md", "snapshot", "CountWords", "private data", "redaction"],
  symbols: ["DraftFile.Input", "DraftFile.acquire", "provide", "DraftFile.toLayer", "Incident.redact"],
  diagnostics: ["ResourceRequirementsNotClosed"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "private-boundary",
      headingAlias: "beat-1",
      heading: "Keeping draft text out of durable state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The last word of this synthetic draft is `TOP-SECRET-SENTINEL-42`. That gives us a string to search for in the data the state machine saves.",
        },
        {
          _tag: "Paragraph",
          text: "Both runs use `DraftFile.Input`. The first also saves a copy in `unsafeText` at startup. Open **Committed state** to find the copy, then switch the state field to compare the two runs.",
        },
        sentinelLab,
        {
          _tag: "Paragraph",
          text: "Once you switch to **Claim key via DraftFile.Input**, the count stays at five. The draft disappears from the snapshots, timeline and public selection because `init` no longer saves a copy. Adding a Resource elsewhere in the state machine can’t redact an ordinary field.",
        },
        {
          _tag: "Paragraph",
          text: "Declare the serializable `key` and the live `resource` on `DraftFile`. The Activity declares `document: DraftFile.Input` once.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "count-draft.ts",
          excerpt: declarations,
          code: counter,
          foldLabel: "See the complete counter",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                '**In the rule**, `DraftFile.acquire("draft.md")` returns a frozen claim, `{ _tag: "ResourceClaim", resource: "DraftFile", key: "draft.md", permits: 1 }`. It hasn’t opened the file.',
            },
            {
              detail:
                '**In the checkpoint**, the Activity input holds `{ key: "draft.md", permits: 1, contention: "FailFast" }` under `document`. The provider ledger records the grant.',
            },
            {
              detail:
                "**In the handler**, Motive substitutes the value returned by the provider after checking it against the live schema. You read `input.document.text` and return just the word count.",
            },
          ],
        },
      ],
    },
    {
      id: "requirement-closure",
      headingAlias: "beat-2",
      heading: "Closing the requirement before startup",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Try **No provider (OpenCounter)** in the counter. `Statechart.make` and `chart.toLayer(handlers)` both succeed. A child state machine can borrow a provider from its parent, so `chart.resourceRequirements` lists the open `DraftFile.Input` requirement.",
        },
        {
          _tag: "Paragraph",
          text: "Start that same state machine as a root and you get `ResourceRequirementsNotClosed` before `init` runs. There’s no instance and no timeline row. `Simulator.make` checks this too.",
        },
        {
          _tag: "Paragraph",
          text: "Mount `provide(DraftFiles)` on `Counting`, the state that invokes `CountWords`. Now the provider is always active when the Activity needs it, and `chart.resourceRequirements` is `[]`. [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) covers ancestors, parallel peers, named slots and providers in other roots.",
        },
      ],
    },
    {
      id: "acquisition-and-cleanup",
      headingAlias: "beat-3",
      heading: "How DraftFile.toLayer handles acquisition and cleanup",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The rule says when the file is available. You supply the I/O with `chart.toLayer(handlers).pipe(Layer.provide(DraftFile.toLayer(hooks)))`.",
        },
        {
          _tag: "Paragraph",
          text: "Once the grant commits, Motive calls `acquire` and passes the document to `CountWords`. When the handler finishes, fails or gets interrupted, the scoped `release` hook receives the live `value` and the handler’s `exit`. Close a file descriptor or clear a local buffer here. A process crash can skip this step.",
        },
        {
          _tag: "Paragraph",
          text: "On success the state machine commits `words: 5` and frees the grant. Then `releaseGrant` receives the key, grant, `disposition` and `commit` stamp. It never receives `value`. A surviving runner can repeat that cleanup without the original handle.",
        },
      ],
    },
    {
      id: "where-protection-stops",
      heading: "Where Resource.Input protection stops",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Resource.Input` protects the live value of the marked field. In **Copy excerpt**, the handler returns the last word alongside the count and the rule saves it in `preview`. Try putting the text in the key or logging it from the handler. Each choice starts a fresh instance.",
        },
        failureLab,
        {
          _tag: "Paragraph",
          text: "**Modeled failures are data.** The provider can fail with an `acquisitionError` before the handler even runs. The handler can fail with a `ParseError`. In both cases the retry policy here records the excerpt in `retryJournal`. After the retry fails, `on(CountWords.Error)` copies the excerpt into state.",
        },
        {
          _tag: "Paragraph",
          text: "In these runs, **Timeline event** shows zero matches because the memory engine records only the `Outcome` tag for the event. **Timeline row** shows one match because it also includes the state with the saved excerpt.",
        },
        {
          _tag: "Paragraph",
          text: "**A defect can still reach your logger.** On this input-only Activity, `Effect.die(new Error(excerpt))` reaches `on(CountWords.Defect)` with the native `event.defect` and `event.incident.cause`. Use `Incident.redact` before you log or export an incident. Here’s how to keep just the evidence in state.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "draft-incident.ts",
          excerpt: redact,
          code: handling,
          foldLabel: "See the complete rule",
        },
        {
          _tag: "Paragraph",
          text: 'The redacted cause is `[{ kind: "Die", index: 0 }]`. Leave the defect unhandled and the root parks. `StatechartOps.incident` also keeps payload-free evidence. In **both** runs Motive reports the original error to the host Effect logger, including its stack. Keep private text out of the error message in the first place.',
        },
        {
          _tag: "Paragraph",
          text: "A child that ends as `Escalated` can retain the native cause in its terminal snapshot. Exporting the timeline can serialize the error message.",
        },
        {
          _tag: "Table",
          headers: ["Where the text goes", "What to keep there"],
          rows: [
            ["`DraftFile.Input`", "The provider supplies the live text. The checkpoint keeps the claim."],
            [
              "State, `init`, events and plain Activity fields",
              "Pass opaque references or safe results. Check what you copy from `Done` too.",
            ],
            [
              "Resource `key`",
              "Use an opaque identifier. Keep private text and bearer tokens out of the key.",
            ],
            ["Modeled errors", "Return a code and a field offset instead of an excerpt."],
            ["Defects and incidents", "Use a safe message and redact the incident before sharing it."],
            [
              "Logs, traces and HTTP requests",
              "Choose the fields you send. Calls such as `Effect.log` inside the provider or handler bypass Motive’s serialization boundary.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "This example only reads a draft. If the handler also writes private material, use [Resource.Output](/docs/resource-boundaries/durable-publication-with-resource-output) to prepare it outside the checkpoint. When the error schema carries a `Resource.Output`, Motive replaces handler defects with `ActivityHandlerDefect`. For a staged copy that should disappear after acknowledgement or on a deadline, see [Resource.eraseOnAcknowledged and Resource.expires](/docs/capacity-and-settlement/expiration-and-acknowledgement).",
        },
      ],
    },
  ],
})

export const confidentialData: PublishedLesson = {
  lesson,
  examples: (
    [
      [
        "01",
        "A copy in ordinary state",
        unsafe,
        sources.private01,
        "Inspect `unsafeText` on `Counting` and compare it with the `draft.md` claim under `CountWords`. Resolve the Activity and check which field remains.",
      ],
      [
        "02",
        "Closing the provider requirement",
        mounted,
        sources.private02,
        "Compare `OpenCounter` with `Counting` in the source. The Simulator starts `Counting` with its provider mounted. Resolve `CountWords` with 5 and inspect `words`.",
      ],
      [
        "03",
        "A simulated word count",
        counting,
        sources.private03,
        "Inspect the claim under `CountWords`, then resolve it with an integer of your choice. The Simulator saves that number in `words` without opening the file or running the handler.",
      ],
    ] as const
  ).map(([number, title, chart, sourceCode, summary]) => ({
    id: "confidential-and-external-data-" + number,
    lessonId: lesson.id,
    title: lesson.title + " · " + title,
    summary,
    filename: "confidential-and-external-data.ts",
    mode: "browser",
    chart,
    sourceCode,
  })),
}
