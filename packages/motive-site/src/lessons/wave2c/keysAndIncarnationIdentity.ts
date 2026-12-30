import { comparison } from "../../demos/incarnation/stage.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { WorkspaceChart as finish } from "./charts/identity01.js"
import { WorkspaceChart as restart } from "./charts/identity02.js"
import { WorkspaceChart as reopen } from "./charts/identity03.js"
import { sources } from "./sources.js"

const prefix = "keys-and-incarnation-identity"
const { lesson } = defineLesson({
  id: "multiplicity/" + prefix,
  title: "Keys and Incarnation Identity",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "An `.each` key names a slot while `ref` and `attempt` identify the work inside it, so Motive can preserve captured input and fence late replies.",
  summary:
    "Compare retry, restart and reopening a watcher, then send a late result and a stale Cancel click to its replacement.",
  keywords: ["guide", "generation", "attempt", "interrupted", "stale", "admitted input", "incarnation"],
  symbols: [
    ".each",
    "ref",
    "revision",
    "microstep",
    "ordinal",
    "attempt",
    ".restart",
    ".cancel",
    "Query.each",
    "idempotencyKey",
    "includeAttempt",
  ],
  diagnostics: [
    "StaleMember",
    "MemberAlreadySettled",
    "FamilyNeedsStringKey",
    "DuplicateMember",
    "KeyTooLong",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "beat-1",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Say you’re watching `guide-v1.md`. Edit the path to `guide-v2.md`, then hit Restart. Which file is the new watcher reading?",
        },
        comparison,
      ],
    },
    {
      id: "coordinates",
      heading: "Key vs. incarnation coordinates",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'It’s still `guide-v1.md`. When you return `{ guide: state.path }`, `"guide"` tells Motive which slot to keep. The watcher captured its path when it started. That particular run is an **incarnation**.',
        },
        {
          _tag: "Paragraph",
          text: "Think of a numbered desk and the person sitting at it. Changing the assignment on the whiteboard doesn’t change the instructions they took back to their desk. Even when they finish, their result stays there for you to read.",
        },
        {
          _tag: "Paragraph",
          text: "You can see the distinction on each `OccurrenceMember` in an `.each` or `.batch` family.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`key`",
              detail: 'The slot name, here `"guide"`. Motive sorts keys lexicographically.',
            },
            {
              lead: "`revision`",
              detail:
                "The commit sequence number (`meta.seq`) of the macrostep that allocated this incarnation. Watch it stay put while the state machine keeps committing edits.",
            },
            {
              lead: "`microstep`",
              detail:
                "The step inside that macrostep. Boot is step `1` here. A `MemberRemoved` handler can put a key back before the macrostep ends. The replacement can therefore share a revision with other work born earlier in that commit.",
            },
            {
              lead: "`ordinal`",
              detail:
                "The zero-based allocation counter within that microstep. The family itself takes the first allocation on entry, which is why the first watcher above starts at ordinal `1`.",
            },
            {
              lead: "`ref`",
              detail:
                "Motive builds this opaque string from the state machine name, instance ID, mount site, key and those three coordinates. Durable engines add a persisted `startId` so recreating the same instance ID gives you distinct refs. Compare refs for equality or pass `{ ref }` back. Read the coordinates from the member instead of parsing the string.",
            },
            {
              lead: "`attempt`",
              detail:
                "The first try is `1`. A retry advances the counter when the next try starts, after the wait.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Motive preserves strings like `""` and `"__proto__"`. Duplicate keys in an iterable give you `DuplicateMember`. A non-string key gives you `FamilyNeedsStringKey`. Keep keys short. Motive counts the UTF-8 bytes of the JSON string, including quotes and escapes. More than **1,100 bytes** triggers `KeyTooLong`. That leaves room for the other fields in a PostgreSQL index row. Use a stable ID or hash and put the payload in `input` or behind a Resource.',
        },
      ],
    },
    {
      id: "operations-matrix",
      headingAlias: "beat-2",
      heading: "When does the watcher pick up the new path?",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'To watch `guide-v2.md`, remove `"guide"` and reopen it. Motive retires the old row, raises `MemberRemoved` and captures the new path on admission.',
        },
        {
          _tag: "Paragraph",
          text: 'While `"guide"` stays in the mapping, reconciliation keeps the mounted row. Try Finish, then edit the path. The `Exit` stays right where it was, even though the desired path has changed.',
        },
        { _tag: "Subheading", text: "Restart, cancel or reopen the watcher?" },
        {
          _tag: "Paragraph",
          text: 'Use `.restart(Watchers, "guide")` to run the exact job you captured again, even after it settles. You get a fresh `ref`, a fresh retry budget and a new idempotency key. The path still comes from the original job.',
        },
        {
          _tag: "Paragraph",
          text: 'Use `.cancel(Watchers, "guide")` to stop a running, waiting or retrying watcher and release its Resource grants. The row keeps its `ref` and `attempt` and records `Exit.interrupt()`. If that was the last unsettled member, the family raises `Settled`. It still contains `"guide"`, so it doesn’t raise `Empty`.',
        },
        {
          _tag: "Paragraph",
          text: 'To reopen the same key, let Motive reconcile a mapping where `"guide"` is absent. Flipping `open` off and back on before reconciliation won’t do it. Motive only sees the final mapping. If each version needs fresh work in one commit, change the key from `"guide@v1"` to `"guide@v2"`.',
        },
        { _tag: "Subheading", text: "Retries and idempotency keys" },
        {
          _tag: "Paragraph",
          text: "Now restart and try Fail & retry. The handler fails with `WatchError`. The retry policy buys you one more try. Click **Advance 1 s** and compare the two attempts. They share a `ref` and the same admitted input.",
        },
        {
          _tag: "Paragraph",
          text: "That matters if your handler calls an external API. By default, Motive hashes `member.ref` to produce the handler’s `idempotencyKey`. Pass it to an API that supports deduplication and both tries can count as one operation. Turn on `includeAttempt` above to compare the digests you’d get with `{ handler, includeAttempt: true }`. That binding gives each try a distinct key. Inside the handler you can read `yield* Runtime.CurrentAttempt`.",
        },
        {
          _tag: "Paragraph",
          text: 'A parent retrying a spawned child state machine works a little differently. The child instance ID comes from `["Child/v1", member.ref, member.attempt]`. Attempt `2` boots a fresh child whose own activities start at attempt `1`.',
        },
        {
          _tag: "Table",
          id: "operations-matrix",
          caption: "Starting with a running watcher on v1, with v2 desired after the edit.",
          headers: [
            "Action",
            "Ref and attempt",
            "Input and result",
            "Default handler key",
            "Earlier reply",
          ],
          rows: [
            ["Edit path", "Same, same try", "v1 · Running", "Same", "Current"],
            ["Retry", "Same, 1 → 2", "v1 · Retrying → Running", "Same", "`Stale`"],
            ["Restart", "New, back to 1", "v1 · Running", "New", "`Stale`"],
            ["Cancel", "Same, same try", "v1 · Settled (Interrupted)", "Stopped", "`Stale`"],
            ["Remove and reopen", "New, back to 1", "v2 · Running", "New", "`Stale`"],
          ],
        },
        {
          _tag: "Code",
          filename: "watcher.ts",
          language: "ts",
          code: sources.incarnation.trimEnd(),
          displayCode: sources.incarnation
            .trimEnd()
            .replace("// oxfmt-ignore\n", "")
            .replace(/Schema\.withConstructorDefault\([\s\S]*?\n    \)/gu, (call) =>
              call.replace(/,?\n +/gu, ""),
            ),
        },
        {
          _tag: "Paragraph",
          text: "These per-member controls work on open `.each` Activity and Timer families. Singular Timers take no selector. A fixed `.batch` has no per-member controls. For an `.each` family of child state machines, use `.send()` with a typed event or retire the key.",
        },
      ],
    },
    {
      id: "fencing-late-work",
      headingAlias: "beat-3",
      heading: "What if the old watcher finishes late?",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose the v1 watcher was halfway through a network call when you removed it. You’ve reopened `"guide"` on v2. Both watchers were on attempt `1` when the old reply arrived. How can Motive tell them apart?',
        },
        {
          _tag: "Paragraph",
          text: "Try [Deliver late result](#beat-1). `Workset.accept` looks up the mounted row and checks both `ref` and `attempt`. The row must still be running, and the reply must belong to the current delivery. The old `ref` fails that check. After a retry, the `ref` still matches but the old attempt fails. Either way you get `Stale`. Nothing commits, so `snapshot.seq` stays put and no `MemberDone` fires.",
        },
        {
          _tag: "Paragraph",
          text: "A Cancel click can arrive late too. In `watcher.ts`, both `.cancel` and `.restart` read the selector from `event.target`. Choose what the click should mean.",
        },
        {
          _tag: "List",
          items: [
            { lead: '`"guide"`', detail: "Act on whoever occupies this slot when the command runs." },
            {
              lead: "`{ ref }`",
              detail:
                "Act on the incarnation the person saw. A retry still belongs to it. A replacement doesn’t. Try Cancel by old ref after restarting and you’ll get `StaleMember` without disturbing the replacement.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "A missing key also gives you `StaleMember`. Cancel twice and the second step rolls back with `MemberAlreadySettled` because the row already has an `Exit`. That includes `Publishing` while Resource outputs finish committing.",
        },
      ],
    },
    {
      id: "playground-examples",
      heading: "Open in Playground",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              detail:
                "[Finish a watcher and inspect its retained result](/playground?example=keys-and-incarnation-identity-01).",
            },
            {
              detail:
                "[Restart with the captured path, then cancel](/playground?example=keys-and-incarnation-identity-02).",
            },
            {
              detail:
                "[Remove and reopen the same key with new input](/playground?example=keys-and-incarnation-identity-03).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "See [Dynamic Family Views](/docs/multiplicity/dynamic-family-views) to read the mounted rows from your UI, or revisit [Dynamic Families](/docs/multiplicity/dynamic-families) for the reconciliation rules.",
        },
      ],
    },
  ],
})

export const keysAndIncarnationIdentity: PublishedLesson = {
  lesson,
  examples: [
    {
      chart: finish,
      sourceCode: sources.identity01,
      title: "Completed members stay in the family until removed",
      summary: "Resolve WatchDocument and inspect the retained exit.",
    },
    {
      chart: restart,
      sourceCode: sources.identity02,
      title: "Restart reuses captured input and cancel records Interrupted",
      summary: "Send Edit, then Restart and Cancel with the key guide.",
    },
    {
      chart: reopen,
      sourceCode: sources.identity03,
      title: "Remove and re-add to capture new input and fence old results",
      summary: "Remove guide and reopen it with a new path.",
    },
  ].map((item, index) => {
    const example = {
      ...item,
      id: prefix + "-0" + (index + 1),
      lessonId: lesson.id,
      lessonAnchor: ["beat-1", "operations-matrix", "fencing-late-work"][index]!,
      title: lesson.title + " · " + item.title,
      mode: "browser" as const,
      filename: prefix + ".ts",
    }
    return { ...example, summary: playgroundSummary(example) }
  }),
}
