import { aliasLab, raceLab } from "../../demos/namedTimers/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { SessionChart as single } from "./charts/namedTimerOccurrences01.js"
import { SessionChart as pair } from "./charts/namedTimerOccurrences02.js"
import { sources } from "./sources.js"

const binding = `import { SessionChart } from "./session.js"
export const SessionLive = SessionChart.toLayer({
  timers: {
    Deadline: ({ address, input }) => {
      console.log(address.occurrence)
      return input.milliseconds
    },
  },
})`

const { lesson } = defineLesson({
  id: "time/named-timer-occurrences",
  title: "Named Timer occurrences",
  pageLayout: "reference",
  examplePrefix: "named-timer-occurrences",
  deck: "A session needs a reminder at 800 ms and a hard expiration at 1,900 ms. Use `Deadline.as(name)` to run both clocks from one `Deadline` definition.",
  summary: "Arm Reminder and Expiration on Waiting, swap their delays and restart just the reminder.",
  keywords: [
    "Reminder",
    "Expiration",
    "Deadline",
    "reminded",
    "occurrence",
    "binding",
    "mount order",
    "address.occurrence",
  ],
  symbols: ["Timer.relative", ".as", "arm", "run.advanceTo", ".restart", ".cancel", ".each"],
  diagnostics: [
    "OccurrenceNameReserved",
    "InvalidOccurrenceName",
    "DuplicateOccurrence",
    "WorkOutcomeNeedsHandler",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "beat-1",
      heading: "One clock on Waiting",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If the session just needs to expire, arm `Deadline` directly on `Waiting`. You get one timer occurrence and one `on(Deadline.Done, Expired)` handler. [Try the single clock in Playground](/playground?example=named-timer-occurrences-01).",
        },
        {
          _tag: "Code",
          filename: "single-deadline.ts",
          language: "ts",
          expand: false,
          code: sources.namedTimerOccurrences01,
          foldLabel: "Single timer rule",
        },
        {
          _tag: "Paragraph",
          text: "To warn someone before the session expires, give each clock a name. Both share the input schema and the same runtime binding.",
        },
        {
          _tag: "Code",
          filename: "deadline-aliases.ts",
          language: "ts",
          expand: true,
          code: `import { Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(
  Schema.isGreaterThan(0),
)
export const Deadline = Timer.relative("Deadline", {
  input: Schema.Struct({ milliseconds: Milliseconds }),
})
export const Reminder = Deadline.as("Reminder")
export const Expiration = Deadline.as("Expiration")`,
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Two named clocks on Waiting",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`arm(Reminder, ...)` reads `state.reminderMs` and `arm(Expiration, ...)` reads `state.expirationMs`. Each clock gets its own ref and its own `.Done` handler. [Open both clocks in Playground](/playground?example=named-timer-occurrences-02).",
        },
        {
          _tag: "Code",
          filename: "session.ts",
          language: "ts",
          expand: false,
          code: sources.namedTimerOccurrences02,
          foldLabel: "Both timer rules",
        },
        {
          _tag: "Paragraph",
          text: "Try restarting `Reminder` at 400 ms and see which ref changes.",
        },
        raceLab,
        {
          _tag: "Table",
          headers: ["Delays", "What happens at 800 ms", "What happens next"],
          rows: [
            [
              "Reminder first",
              "`Reminder.Done` sets `Waiting.reminded` to `true` without leaving `Waiting`.",
              "At 1,900 ms, `Expiration.Done` moves the session to `Expired`.",
            ],
            [
              "Expiration first",
              "`Expiration.Done` leaves `Waiting` and cancels `Reminder`. The last value of `reminded` is `false`.",
              "A late wake for the canceled ref can’t affect another session.",
            ],
            [
              "Both at 800 ms",
              "The Simulator breaks the tie in mount order. `arm(Reminder, ...)` comes first, so `Reminder.Done` sets `reminded` to `true`.",
              "`Expiration.Done` runs at the same instant and the session expires.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "You can also [cancel just the reminder](/docs/time/restart-and-cancel) with `.cancel(Reminder)`. Like `.restart(Reminder)`, it leaves `Expiration` alone.",
        },
      ],
    },
    {
      id: "names",
      heading: "How .as() aliases share a binding",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Motive looks up the binding by the definition tag, `Deadline`. Implement it once in `SessionChart.toLayer(...)`. If you need to know which clock asked for a duration, `address.occurrence` gives you `"Reminder"` or `"Expiration"`.',
        },
        {
          _tag: "Code",
          filename: "deadline-binding.ts",
          language: "ts",
          expand: true,
          code: binding,
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Names.",
              detail:
                "Choose a nonempty name without dots. The default occurrence already uses the definition’s own tag.",
            },
            {
              lead: "Mounts.",
              detail:
                "You can mount `Reminder` only once on `Waiting`. Another state can have its own `Reminder`. Timer names are separate from Activity and child names.",
            },
            {
              lead: "Handlers.",
              detail:
                "Every singular timer needs [total .Done coverage](/docs/time/timer-done) whenever its arming state is active. The arming state, an ancestor or a guaranteed active parallel peer can handle it. Descendants can also cover it together if every possible active configuration includes a handler.",
            },
          ],
        },
        aliasLab,
        { _tag: "Subheading", text: "When to use .each()" },
        {
          _tag: "Paragraph",
          text: 'Use `.as("Reminder")` when you know the clocks as you write the state machine. If each reserved seat needs its own hold timer, the number of clocks depends on runtime data. Use [a dynamic family](/docs/multiplicity/dynamic-families) like `Deadline.each("Holds")`.',
        },
      ],
    },
  ],
})

const session = { lessonId: lesson.id, filename: "named-timer-occurrences.ts", mode: "browser" } as const
export const namedTimerOccurrences: PublishedLesson = {
  lesson,
  examples: [
    {
      ...session,
      id: "named-timer-occurrences-01",
      lessonAnchor: "beat-1",
      title: "Named Timer occurrences · Single unaliased timer",
      chart: single,
      sourceCode: sources.namedTimerOccurrences01,
      summary: "Send BeginWaiting and advance 1400 ms to fire Deadline.",
    },
    {
      ...session,
      id: "named-timer-occurrences-02",
      lessonAnchor: "beat-2",
      title: "Named Timer occurrences · Two named deadlines on one state",
      chart: pair,
      sourceCode: sources.namedTimerOccurrences02,
      summary:
        "Send BeginWaiting with reminderMs set to 800 and expirationMs to 1900. Advance 800 ms, check which timer remains and advance to the next deadline.",
    },
  ],
}
