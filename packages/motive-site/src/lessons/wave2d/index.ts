import type { LessonBeatSnapshot, LessonDefinition } from "../../contracts.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { inputs } from "./inputs.js"
import { outputs } from "./outputs.js"
import { authority } from "./authority.js"
import { capacity } from "./capacity.js"
import { settlement } from "./settlement.js"
import { expiry } from "./expiry.js"
import { sources } from "./sources.js"
import { recursion } from "./recursion.js"
import { restart } from "./restart.js"
import { propagation } from "./propagation.js"
import { placements } from "./placements.js"
import { factories } from "./factories.js"
const labs = {
  ...recursion,
  ...restart,
  ...propagation,
  ...placements,
  ...factories,
  ...inputs,
  ...outputs,
  ...authority,
  ...capacity,
  ...settlement,
  ...expiry,
}
type Step = {
  readonly program: keyof typeof sources
  readonly title: string
  readonly body: string
  readonly focus: readonly string[]
  readonly prompt: string
  readonly expected: string
  readonly check: (s: LessonBeatSnapshot) => boolean
}
type Page = Pick<
  LessonDefinition,
  | "id"
  | "title"
  | "summary"
  | "deck"
  | "keywords"
  | "symbols"
  | "diagnostics"
  | "boundaryCards"
  | "applicationsHeading"
  | "applications"
  | "proseSections"
> & { readonly steps: readonly Step[] }
function page({ steps, ...meta }: Page) {
  return defineLesson({
    ...meta,
    examplePrefix: meta.id.split("/")[meta.id.endsWith("/overview") ? 0 : 1]!,
    beats: steps.map(({ program, title, body, focus }) => ({
      ...labs[program],
      title,
      body,
      focus,
      source: sources[program],
    })),
    exercises: steps.map(({ prompt, expected, check }, index) => ({
      beatId: "beat-" + (index + 1),
      prompt,
      expected,
      check,
    })),
  })
}
function shows(fields: Readonly<Record<string, string>>) {
  return (s: LessonBeatSnapshot) =>
    Object.entries(fields).every(([key, value]) => valueOf(s, key) === value)
}

export const wave2dLessons: readonly PublishedLesson[] = [
  page({
    id: "resource-boundaries/overview",
    title: "Resource Boundaries",
    deck: "Keep process-local handles and sensitive payloads outside durable checkpoints by storing only canonical resource keys.",
    summary:
      "Compare Resource.Input and Resource.Output, simulate a process crash mid-copy, and reacquire the draft from its saved grant.",
    keywords: ["checkpoint", "grant", "process loss", "file handle", "staging"],
    symbols: ["DraftFile.Input", "PublishedCopy.Output", "Resource.make"],
    diagnostics: [],
    boundaryCards: [
      {
        title: "Resource.Input vs. Resource.Output",
        columns: [
          {
            title: "Input",
            items: ["Store a durable key claim", "Acquire a process-local handle inside the handler"],
          },
          {
            title: "Output",
            items: ["Stage handler output out of band", "Commit a durable key and confirm publication"],
          },
        ],
        caption:
          "A replacement process can reopen a draft from its grant or finish a committed publication.",
      },
    ],
    proseSections: [
      {
        id: "overview-boundary",
        heading: "Recovering handles after a process restart",
        blocks: [
          {
            _tag: "Paragraph",
            text: "When a process restarts mid-copy, the replacement uses the persisted grant to ask the provider for a fresh handle, and only a committed output key identifies the published copy. Keeping handles behind a `Resource` keeps them out of checkpoints, while bearer tokens and secrets must also stay out of resource keys, state fields, and logs.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "overview01",
        title: "Input and Output across a simulated process restart",
        body: "Select `Input` or `Output` and simulate a process loss before publication. The local handle and staging buffer disappear, while the durable `draft.md` grant lets the replacement process reacquire the draft.",
        focus: ["document: DraftFile.Input", "copy: PublishedCopy.Output"],
        prompt: "Simulate process loss and reacquire the draft.",
        expected: "`Process` is `Reacquired` and `Original grant` stays `Held`.",
        check: shows({ Process: "Reacquired", "Original grant": "Held" }),
      },
    ],
  }),
  page({
    id: "resource-boundaries/confidential-and-external-data",
    title: "Confidential & External Data",
    deck: "Pass confidential documents through Resource.Input so handlers can read them without writing their contents into durable snapshots.",
    summary:
      "Contrast an ordinary state field against an acquired DraftFile.Input and scan the serialized outputs for a synthetic sentinel.",
    keywords: ["confidential", "sentinel", "draft.md", "snapshot", "CountWords"],
    symbols: ["DraftFile.Input", "provide", "DraftFile.toLayer", "ResourceProtocol.acquisition"],
    diagnostics: ["ResourceRequirementsNotClosed"],
    proseSections: [
      {
        id: "private-boundary",
        heading: "What the sentinel scan checks",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Ordinary state fields are always persisted in checkpoints; adding a `Resource` field elsewhere does not redact them. Scanning all four serialized surfaces (the pre- and post-count snapshots, admitted claims, committed count, and public selection) verifies that private material stays out of durable state.",
          },
          {
            _tag: "Callout",
            tone: "warning",
            title: "Resource boundaries are opt-in per field",
            text: "Zero matches across those four serialized surfaces confirms `DraftFile.Input` kept this draft out of persisted state. It cannot protect text copied into ordinary state fields, error payloads, or logs.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "private01",
        title: "Ordinary state fields persist verbatim",
        body: "Save the sample text into an ordinary `unsafeText` field and compare it with `CountWords`'s `DraftFile.Input` claim. Both snapshots record the claim, while `unsafeText` writes the sentinel directly into the snapshot.",
        focus: ["unsafeText: Schema", "document: DraftFile.Input"],
        prompt: "Save the sample text in ordinary state.",
        expected: "`Snapshot matches` reports `1` sentinel.",
        check: shows({ "Snapshot matches": "1" }),
      },
      {
        program: "private02",
        title: "Mount a provider to satisfy the requirement",
        body: "The word counter declares a `DraftFile.Input` requirement. Mount `DraftFiles` on `Counting` to drop `chart.resourceRequirements` to `0` before acquiring any file.",
        focus: ["provide(DraftFiles)", "DraftFile.acquire"],
        prompt: "Mount `DraftFiles` on `Counting`.",
        expected: "`chart.resourceRequirements` is `0` and `Claim` is `draft.md`.",
        check: shows({ "chart.resourceRequirements": "0", Claim: "draft.md" }),
      },
      {
        program: "private03",
        title: "Acquire, count, and scan durable surfaces",
        body: "Run `CountWords` through `DraftFile.toLayer` on a five-word draft containing the sentinel, then inspect the scan across all four serialized representations.",
        focus: ["acquire:", "DraftFile.toLayer"],
        prompt: "Count the document words and scan all four durable surfaces.",
        expected: "`Word count` is `5` and `Durable matches` is `0`.",
        check: shows({ "Word count": "5", "Durable matches": "0" }),
      },
    ],
  }),
  page({
    id: "resource-boundaries/durable-keys-and-resource-input",
    title: "Durable Keys and Resource.Input",
    deck: "One Resource.Input schema projects to three distinct types: a producer claim, a durable checkpoint record, and an acquired handler value.",
    summary:
      "Inspect all three schema projections for doc-42 and see how matching keys coalesce while conflicting permit requests fail.",
    keywords: ["SourceDocument", "coalescing", "aliases", "field paths", "projections"],
    symbols: [
      "Resource.ProducerSchemaOf",
      "Resource.DurableSchemaOf",
      "Resource.HandlerSchemaOf",
      "Resource.recursive",
    ],
    diagnostics: ["ResourceClaimConflict", "ResourceMarkerWrongDirection"],
    proseSections: [
      {
        id: "input-boundary",
        heading: "Three projections of a single Resource.Input field",
        blocks: [
          {
            _tag: "Table",
            headers: ["Stage", "Projection helper", "Runtime shape"],
            rows: [
              [
                "Rule producer",
                "`Resource.ProducerSchemaOf`",
                '`{ _tag: "ResourceClaim", resource, key, permits, serviceClass? }`',
              ],
              [
                "Durable checkpoint",
                "`Resource.DurableSchemaOf`",
                "`{ key, permits, contention, serviceClass? }`",
              ],
              ["Activity handler", "`Resource.HandlerSchemaOf`", "Decoded `resource` value"],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Nest `Input` inside structs, arrays, tuples, records, or unions, and wrap recursive schemas in `Resource.recursive` so marker paths stay discoverable. Placing an `Output` marker in an Activity input fails with `ResourceMarkerWrongDirection`. Compatible claims for the same key coalesce into one grant while keeping separate field paths.",
          },
          {
            _tag: "Code",
            filename: "projections.ts",
            language: "ts",
            caption: "One `Document.Input` field projects to producer, checkpoint, and handler types.",
            code: `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

const Document = Resource.make("Document", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ body: Schema.String }),
})
const Read = Activity.make("Read", {
  input: Schema.Struct({ source: Document.Input }),
  success: Schema.Int,
})
export type Request = Activity.ActivityProducerInputOf<typeof Read>
export type Saved = Activity.ActivityDurableInputOf<typeof Read>
export type Local = Activity.ActivityInputOf<typeof Read>`,
          },
        ],
      },
    ],
    steps: [
      {
        program: "input01",
        title: "Inspect producer, checkpoint, and handler shapes",
        body: "The rule producer emits a `ResourceClaim`, admission persists the key/permits/contention record, and acquiring `doc-42` delivers the decoded `title` and `body` object to the handler.",
        focus: ["Resource.ProducerSchemaOf", "Resource.DurableSchemaOf", "Resource.HandlerSchemaOf"],
        prompt: "Acquire `doc-42`.",
        expected: '`Handler` receives `{ document: { title: "Launch notes", body: ... } }`.',
        check: shows({
          Handler:
            '{"document":{"title":"Launch notes","body":"Keep the draft outside the saved chart frame."}}',
        }),
      },
      {
        program: "input02",
        title: "Coalescing matching keys and rejecting permit conflicts",
        body: "Inspect both `documents` entries sharing one grant, then request two permits on the second alias for the same key to trigger `ResourceClaimConflict` without disturbing the prior valid grant.",
        focus: ["documents: Schema.Array", "SourceDocument.acquire"],
        prompt: "Select `documents.1.source` and request two permits.",
        expected: "`Admission` reports `ResourceClaimConflict` while `Grants` stays `1`.",
        check: shows({ Field: "documents.1.source", Admission: "ResourceClaimConflict", Grants: "1" }),
      },
    ],
  }),
  page({
    id: "resource-boundaries/durable-publication-with-resource-output",
    title: "Durable Publication with Resource.Output",
    deck: "Stage external outputs with prepare(), commit keys in a publication manifest, and confirm settle() before delivering Done or Error.",
    summary:
      "Compare abandoning staged work before manifest commit against replaying idempotent settle() calls after commit.",
    keywords: ["publication", "manifest", "token evidence", "settlement", "recovery"],
    symbols: ["TokenEvidence.Output", "prepare", "abandon", "settle", "Publication.manifest"],
    diagnostics: ["BoundOutputAuthorityConflict", "PublicationRequired"],
    boundaryCards: [
      {
        title: "Before vs. after manifest commit",
        columns: [
          {
            title: "Before manifest commit",
            items: [
              "`prepare` stages output out of band",
              "Crash or failure calls `abandon` with the original grant and path",
            ],
          },
          {
            title: "After manifest commit",
            items: [
              "Attempt enters `Publishing` with committed output keys",
              "Recovery replays `settle` under the same commit ID without abandoning or re-preparing",
            ],
          },
        ],
        caption: "`Done` or modeled `Error` reaches the chart only after every output path confirms.",
      },
    ],
    applicationsHeading: "Before you write a store",
    applications: [
      {
        eyebrow: "Late calls",
        title: "Ignore a settlement that arrives late",
        body: "A commit ID identifies a repeated `settle` call, not a late one. That is enough here, because this store only adds evidence. A write that replaces a value or deletes one that can come back needs `order` instead.",
        href: "/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order",
      },
    ],
    proseSections: [
      {
        id: "output-boundary",
        heading: "Abandon vs. settle across the manifest commit",
        blocks: [
          {
            _tag: "Paragraph",
            text: 'Before the publication manifest commits, failures discard staged material via `abandon` using the original `grant` and `path`. After the manifest commits, recovery always replays `settle` (`{ _tag: "Publish", key, commit, grant, path }`) under the same commit identity, even if the mounting state exits or the runner crashes.',
          },
          {
            _tag: "Callout",
            tone: "warning",
            title: "Independent providers do not publish atomically together",
            text: "The chart waits for every output path to confirm before delivering the outcome, even when two paths share a key. If multiple outputs must become visible atomically, model them as one composite `Resource`.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "output01",
        title: "Publish a Resource.Output on a modeled error",
        body: "`TokenEvidence.Output` works in both `success` and modeled `error` schemas. Prepare a rejection, inspect its `Cause`-relative path, and confirm settlement to deliver `evidence-1` to `IssueToken.Error`.",
        focus: ["error: Schema.Struct", "success: Schema.Struct"],
        prompt: "Prepare and confirm a rejection.",
        expected: "`IssueToken` delivers `Error · evidence-1`.",
        check: shows({ IssueToken: "Error · evidence-1" }),
      },
      {
        program: "output02",
        title: "Abandon before commit vs. confirm each path after commit",
        body: "Simulate a crash before manifest commit to invoke `abandon` on both staged outputs. Then prepare success, commit the manifest, and confirm only `evidence`: the attempt stays in `Publishing` until `audit` also confirms.",
        focus: ["provide(EvidenceStore)", "abandon:"],
        prompt: "Prepare success, commit the manifest, and confirm only `evidence`.",
        expected: "`Attempt` stays `Publishing` with `Confirmations: 1` and `Staged: 1`.",
        check: shows({ Attempt: "Publishing", Confirmations: "1", Staged: "1" }),
      },
      {
        program: "output03",
        title: "Deduplicate a replayed settle() after a lost reply",
        body: "Drop a `settle` reply after the provider accepts it, replay the same committed operation, and check deduplication. Exiting `Issuing` before the second path confirms still requires completing settlement for the committed manifest.",
        focus: ["settle:", "on(Leave"],
        prompt: "Commit success, drop a reply, replay it, and confirm the second path.",
        expected:
          "`IssueToken` delivers `Done · evidence-1` with `Visible publications: 2` and `Replay deduplicated: Yes`.",
        check: shows({
          IssueToken: "Done · evidence-1",
          "Visible publications": "2",
          "Replay deduplicated": "Yes",
        }),
      },
    ],
  }),
  page({
    id: "resource-boundaries/providers-and-requirement-closure",
    title: "Providers and Requirement Closure",
    deck: "Close every chart.resourceRequirements entry with a dominating ancestor provider, an explicit .bind() slot, or an authorized cross-root pool.",
    summary:
      "Start an unclosed leaf chart, disambiguate two providers with .bind(), and inspect cross-root claimant authorization.",
    keywords: ["provider", "dominance", "named slot", "ModelPool", "authorization"],
    symbols: ["chart.resourceRequirements", "ModelPool.slot", ".using", ".bind", "Pools.authorize"],
    diagnostics: ["ResourceRequirementsNotClosed", "AmbiguousResourceProvider"],
    proseSections: [
      {
        id: "provider-boundary",
        heading: "How open resource requirements resolve",
        blocks: [
          {
            _tag: "Paragraph",
            text: "An unresolved entry in `chart.resourceRequirements` bubbles up the child tree until a single active ancestor provider or an explicit `.bind(...)` slot closes it. The child pins that provider route when spawned. For cross-root providers, `Pools.authorize` checks both `consumerRoot` and the requesting `claimant` on every admission.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "provider01",
        title: "Unclosed requirements fail at startup",
        body: "Inspect `chart.resourceRequirements` to see the open `source`, `direction`, and `mount`. Starting the leaf directly as a root fails immediately with `ResourceRequirementsNotClosed`.",
        focus: ["chart.resourceRequirements", "invoke(CompletePrompt"],
        prompt: "Try starting the open leaf as a root chart.",
        expected: "`Start` fails with `ResourceRequirementsNotClosed`.",
        check: shows({ Start: "ResourceRequirementsNotClosed" }),
      },
      {
        program: "provider02",
        title: "Disambiguate multiple providers with .bind()",
        body: "An exclusive sibling cannot satisfy `Working`, and two active ancestor providers are `Ambiguous`. Use `.bind(...)` through `Relay` to wire `WorkerCompletion` to an explicit provider slot.",
        focus: [".using(WorkerCompletion)", ".bind("],
        prompt: "Use `.bind()` when two providers are available.",
        expected: "`Implicit or named` is `bind` and `Resolution` is `Closed`.",
        check: shows({ "Implicit or named": "bind", Resolution: "Closed" }),
      },
      {
        program: "provider03",
        title: "Authorize by actual claimant across roots",
        body: '`Application` provides `ModelPool` locally. When `Job` binds to a separate `PoolChart`, both `Job` and its `Sandbox` child share `consumerRoot: "Job"`, yet `Pools.authorize` inspects `claimant` and denies `Sandbox`.',
        focus: ["Pools.authorize", "Pools.instance"],
        prompt: "Request the model as `Sandbox`.",
        expected:
          "`consumerRoot` is `Job`, `claimant` is `Sandbox`, and `Authorization` is `Unauthorized`.",
        check: shows({ consumerRoot: "Job", claimant: "Sandbox", Authorization: "Unauthorized" }),
      },
    ],
  }),
  page({
    id: "resource-boundaries/delegating-resource-authority-with-attenuation",
    title: "Delegating Resource Authority with Attenuation",
    deck: "Narrow resource permissions when spawning children using .attenuate(), rejecting widening at spawn time and unauthorized claims as modeled errors.",
    summary:
      "Attenuate prefix, permit count, and service class across child spawns and verify both spawn-time and claim-time checks.",
    keywords: ["delegation", "attenuation", "scope", "prefix", "tier"],
    symbols: [".classify", ".attenuate", "narrows", "allows", "Resource.Unavailable"],
    diagnostics: ["ResourceScopeMustNarrow", "ChildInputMustBeAttenuated"],
    proseSections: [
      {
        id: "scope-boundary",
        heading: "Spawn-time narrowing vs. claim-time enforcement",
        blocks: [
          {
            _tag: "Table",
            headers: ["Stage", "Policy predicate", "On failure"],
            rows: [
              [
                "Child spawn (delegation)",
                "`narrows({ parent, child })`",
                "Rejects spawn with `ResourceScopeMustNarrow` (or `ChildInputMustBeAttenuated` if omitted)",
              ],
              [
                "Claim admission (usage)",
                "`allows({ scope, claim })`",
                'Modeled Activity failure: `ResourceUnavailable` with `reason: "Unauthorized"`',
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "An out-of-scope claim under a valid delegation is a modeled `ResourceUnavailable` error (never a supervisory defect) that routes to `Read.Error` before opening any document. Attenuation applies only to inputs because output keys do not exist before `prepare()`.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "scope01",
        title: "Define the parent resource scope",
        body: "The root grants prefix `acme/`, up to two permits, and `normal` service class. `DocumentStore.attenuate` checks all three dimensions via `narrows` and `allows`.",
        focus: [".attenuate({", "allows:", "narrows:"],
        prompt: "Inspect the initial `Reader` binding.",
        expected: "`Reader` is `Running` with `handbook.md` inside scope.",
        check: shows({ Reader: "Running" }),
      },
      {
        program: "scope02",
        title: "Reject scope widening when spawning a child",
        body: "Delegate `acme/public/` through `Middle`, then try widening the prefix, requesting three permits, or requesting `urgent` service (`ResourceScopeMustNarrow`), or dropping the scope (`ChildInputMustBeAttenuated`).",
        focus: ["spawn(reader", "spawn(middle"],
        prompt: "Try delegating `urgent` service to `Middle`.",
        expected: "`Middle boot` fails with `ResourceScopeMustNarrow`.",
        check: shows({ "Middle boot": "ResourceScopeMustNarrow" }),
      },
      {
        program: "scope03",
        title: "Handle unauthorized claims on Activity.Error",
        body: "Read `handbook.md` and then `payroll.md` under the narrowed scope. Reading outside the prefix (or requesting extra permits or `urgent` service) returns modeled `ResourceUnavailable` (`Unauthorized`) to `Read.Error`.",
        focus: ["on(Read.Error)", "DocumentStore.acquire"],
        prompt: "Request `payroll.md` from the narrowed reader.",
        expected: "`Failure` is `ResourceUnavailable` and `Reader result` is `Unauthorized`.",
        check: shows({ Failure: "ResourceUnavailable", "Reader result": "Unauthorized" }),
      },
    ],
  }),
  page({
    id: "capacity-and-settlement/contention-and-weighted-capacity",
    title: "Contention and Weighted Capacity",
    deck: "Enforce per-key exclusivity, weighted permit pools, and durable wait queues across four scheduling disciplines.",
    summary:
      "Compare exclusive keys, permit limits, fail-fast vs. queued claims, and FIFO, strict priority, bounded priority, and weighted fair scheduling.",
    keywords: ["wait", "FailFast", "weighted permits", "priority", "fairness", "GPU"],
    symbols: [
      "Resource.Capacity",
      "Resource.wait",
      "Resource.ServiceClass.make",
      "Resource.Discipline",
      "ResourceScheduling.acquire",
    ],
    diagnostics: ["ResourceClaimConflict", "MultipleWaitingResourceClaims"],
    proseSections: [
      {
        id: "capacity-boundary",
        heading: "Scheduling disciplines on a shared provider ledger",
        blocks: [
          {
            _tag: "Table",
            headers: ["Discipline", "Selection rule", "Trade-off"],
            rows: [
              [
                "`fifo`",
                "Lowest arrival `order` first",
                "Prevents starvation. Every request waits for the ones that came before it.",
              ],
              [
                "`strictPriority`",
                "Highest declared service class, then arrival order",
                "Active holders keep their grants; lower-priority classes can starve under sustained high-priority load.",
              ],
              [
                "`boundedPriority`",
                "Priority ordering up to `maximumOvertakes` per waiter",
                "Limits priority inversion by preventing a waiter from being overtaken indefinitely.",
              ],
              [
                "`weightedFair`",
                "Earliest virtual finish, then arrival order",
                "Classes with work waiting share the permits by weight. How long a job holds its permits does not count.",
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Under every discipline, nobody passes the request that is next. If it needs two permits and one is free, a request for one permit behind it waits too. With `exclusive: true`, a request for a taken key also holds up requests for free keys. If small jobs should not wait for large ones, give the large jobs a Resource of their own. Do that only if both kinds can have a capacity of their own and never need the same lock, because two pools do not know about each other. If the order does not matter, leave out `Resource.wait` on every claim and add `.retry(...)` with a policy that tries again after `Busy`.",
          },
          {
            _tag: "Paragraph",
            text: "Each request gets a virtual finish when it arrives. Start at the latest live finish in its class. For a new class, use the earliest finish across all live requests, including holders. An empty pool starts at zero. Add `permits / weight`. The earliest finish wins, with ties in arrival order.",
          },
          {
            _tag: "Paragraph",
            text: "The `background` holder finishes at 2. The two permits for `interactive` job `preview` add 2/3, giving 8/3. Compare the finishes when you grow capacity to 4. Releasing a holder or cancelling a waiter leaves every surviving finish unchanged.",
          },
          {
            _tag: "Paragraph",
            text: "Every claimant of a provider (including descendants and cross-root consumers) shares one ledger observable via `client.observe(Chart.resource(Provider).ledger)`. It shows the settings of the pool, and the key, permits, status and claimant of each request. Setting capacity to `0` pauses new grants while letting active holders finish.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "capacity01",
        title: "Permit capacity vs. exclusive keys",
        body: "The current holder uses both permits on `gpu`. Probing 3 permits returns `ExceedsCapacity`; raising capacity to 4 still returns `Busy` for `gpu` because `exclusive: true` blocks concurrent claims on the same key.",
        focus: ["Resource.Capacity.make", "exclusive: true"],
        prompt: "Raise capacity to 4 and probe the `gpu` key again.",
        expected: "`Held` is `2 of 4` and `Probe` is `Busy`.",
        check: shows({ Held: "2 of 4", Probe: "Busy" }),
      },
      {
        program: "capacity02",
        title: "Compare all four disciplines on the same queue",
        body: "The holder and `export` are `background`; `preview` and `scrub` are `interactive`. Pause capacity at `0`, grow to `4`, and release the holder to compare `fifo`, `strictPriority`, `boundedPriority`, and `weightedFair` side by side.",
        focus: ["Resource.wait", "boundedPriority", "weightedFair"],
        prompt: "Pause capacity at `0`, then raise it to `4`.",
        expected: "`Capacity` is `4` and `FIFO permits held` is `4`.",
        check: shows({ Capacity: "4", "FIFO permits held": "4" }),
      },
      {
        program: "capacity03",
        title: "Fail fast vs. queue and withdraw",
        body: "Run `FailFast` while the pool is busy to see immediate `Busy` with zero handler runs. Then queue with `Resource.wait` and cancel out of `Queued` to withdraw cleanly without releasing a grant.",
        focus: ["on(FailFast.Error", "on(Cancel"],
        prompt: "Run `FailFast`, queue a waiting claim, and exit `Queued`.",
        expected:
          "`FailFast` is `Busy`, `Waiting` is `0`, `Withdrawn` is `Yes`, and `Grants released` is `0`.",
        check: shows({ FailFast: "Busy", Waiting: "0", Withdrawn: "Yes", "Grants released": "0" }),
      },
    ],
  }),
  page({
    id: "capacity-and-settlement/resource-settlement-and-retention",
    title: "Resource Settlement and Retention",
    deck: "Separate releasing a grant from consuming the underlying resource key with Resource.retain and Resource.consumeOnSuccess.",
    summary:
      "Compare retaining a voucher by default, consuming it on Activity success before Done, and keeping it intact on error or cancellation.",
    keywords: ["voucher", "retention", "consumption", "receipt", "cancellation"],
    symbols: ["Resource.retain", "Resource.consumeOnSuccess", "releaseGrant", "settle"],
    diagnostics: [],
    applicationsHeading: "Before you write a store",
    applications: [
      {
        eyebrow: "Late calls",
        title: "Ignore a settlement that arrives late",
        body: "This wallet only deletes vouchers, and nobody puts one back, so there is nothing to check. A write that replaces a value, or deletes one that can come back, needs `order`.",
        href: "/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order",
      },
    ],
    proseSections: [
      {
        id: "voucher-boundary",
        heading: "Grant release vs. key consumption",
        blocks: [
          {
            _tag: "Paragraph",
            text: 'Providers only consume a resource on a committed `Consume` settlement (`{ _tag: "Consume", key, grant, commit, path }`). `Resource.retain` is the default and skips retention settlement. Providers with concurrent external readers still enforce single-use externally while deduplicating retries by commit ID.',
          },
          {
            _tag: "Callout",
            tone: "warning",
            title: "Closing a grant does not delete the resource",
            text: "Local `release` and durable `releaseGrant` end an attempt's access to the handle. Only `Resource.consumeOnSuccess` issues a committed `Consume` disposition, and only when the Activity succeeds.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "voucher01",
        title: "Retain on success (default)",
        body: 'Redeem `voucher-1` for 25 credits under `Resource.retain`. `release` and `releaseGrant("Succeeded")` run with zero `Consume` commits, leaving the voucher intact.',
        focus: ["Resource.retain", "releaseGrant:"],
        prompt: "Redeem the voucher under `Resource.retain`.",
        expected:
          "`Credit` is `25`, `Voucher` is `Intact`, `releaseGrant` is `Succeeded`, and `Consume commits` is `0`.",
        check: shows({
          Credit: "25",
          Voucher: "Intact",
          releaseGrant: "Succeeded",
          "Consume commits": "0",
        }),
      },
      {
        program: "voucher02",
        title: "Consume on success before Done delivers",
        body: "Adding `Receipt.Output` holds the attempt in `Publishing`. Redeem the voucher, replay `Consume` under the same commit ID to verify deduplication, and confirm the receipt to deliver `Done`.",
        focus: ["Resource.consumeOnSuccess", "receipt: Receipt.Output"],
        prompt: "Redeem and replay `Consume` while the receipt is still in `Publishing`.",
        expected:
          "`Voucher` is `Consumed`, `Activity` is `Publishing`, `Consume commits` is `1`, and `Replays` is `1`.",
        check: shows({ Voucher: "Consumed", Activity: "Publishing", "Consume commits": "1", Replays: "1" }),
      },
      {
        program: "voucher03",
        title: "Keep the voucher on failure or cancellation",
        body: "Reject with `RedemptionFailed` or cancel the attempt. Both run `releaseGrant` (`Failed` or `Cancelled`) without issuing `Consume`, so the voucher stays intact.",
        focus: ["on(Redeem.Error)", "on(Cancel"],
        prompt: "Reject the redemption with `RedemptionFailed`.",
        expected: "`releaseGrant` is `Failed`, `Voucher` stays `Intact`, and `Consume commits` is `0`.",
        check: shows({
          releaseGrant: "Failed",
          Failure: "RedemptionFailed",
          Voucher: "Intact",
          "Consume commits": "0",
        }),
      },
    ],
  }),
  page({
    id: "capacity-and-settlement/expiration-and-acknowledgement",
    title: "Expiration and Acknowledgement",
    deck: "Pair Resource.expires with Resource.eraseOnAcknowledged so each published key generation settles once and fences stale timers.",
    summary:
      "Track a 100 ms keyed expiration timer past provider state exit, then race it against .acknowledge() and republishing.",
    keywords: ["deadline", "expiration", "acknowledgement", "generation", "stale alarm"],
    symbols: ["Resource.expires", "Timer.relative", "Resource.eraseOnAcknowledged", ".acknowledge"],
    diagnostics: [],
    proseSections: [
      {
        id: "expiry-boundary",
        heading: "Per-generation retention deadlines",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Each published key gets its own retention generation. Whichever terminal disposition commits first (`Acknowledge` or `Expire`) closes that generation and cancels its alarm. Publishing the key again after disposal opens a new generation.",
          },
          {
            _tag: "Callout",
            tone: "note",
            title: "Republishing keeps the active deadline",
            text: "Republishing an already-retained key does not extend its current deadline, and the acknowledgement schema checks only payload shape. Chart rules still decide who may submit an acknowledgement.",
          },
        ],
      },
      {
        id: "settlement-order",
        heading: "Ignore a settlement that arrives late",
        blocks: [
          {
            _tag: "Paragraph",
            text: "The chart ignores an old alarm, but your store needs its own check. A `settle` call can be slow or run again, so an old `Expire` can arrive after the key was published again. A slow `Publish` can also arrive after its key was erased or expired.",
          },
          {
            _tag: "Paragraph",
            text: "Every call has an `order`. A later decision by the same provider has a higher one, and a repeated call keeps its own. One call can make several writes, so look at each write separately:",
          },
          {
            _tag: "Table",
            headers: ["The write", "What to do", "For example"],
            rows: [
              [
                "Replaces a value, or deletes one that can come back",
                "Save `order` with the value, and change it only for a higher `order`. Keep the number after a delete.",
                "A code, or the latest receipt for it",
              ],
              [
                "Adds one history row per call",
                "Use `commit.id` as the row's key. A late row still counts, and a repeated one is already there.",
                "A history of receipts",
              ],
              [
                "Adds to or subtracts from a total",
                "Insert a row under `commit.id`. In the same transaction, apply the change only if the row is new.",
                "A count of admissions",
              ],
              [
                "Deletes something that nobody puts back",
                "Nothing to check.",
                "Staged text, or a voucher that is used once",
              ],
            ],
          },
          {
            _tag: "Paragraph",
            text: "Give each replaceable value its own number. If a code is published again before an older acknowledgement arrives, the code must stay. The receipt may still be the latest one you have, so compare its order with the last receipt's order.",
          },
          {
            _tag: "Paragraph",
            text: "Compare and write in one transaction. Save each value under the provider as well as the key, because another provider can use the same key and has its own numbers. A machine that reuses a purged instance ID counts from 1 again, so give the replacement a fresh ID.",
          },
          {
            _tag: "Paragraph",
            text: "One activity can publish several codes with one grant, so `prepare` stages each text under its grant and path. A `Publish` deletes only its own staged text, even when it is late. Deleting everything under the grant would lose the other codes.",
          },
          {
            _tag: "Code",
            filename: "settle-code.ts",
            language: "ts",
            caption:
              "The code and its latest receipt each compare their own `last`. If a new `Publish` finds no staged text, the transaction fails and saves nothing, so the call can be retried.",
            code: `import { type Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// A code and its latest receipt are two values, so each has its own \`last\`.
// A deleted code keeps its row and its \`last\`, and its text becomes NULL.
// codes    (provider TEXT, key TEXT, text TEXT, last BIGINT, PRIMARY KEY (provider, key))
// receipts (provider TEXT, key TEXT, receipt TEXT, last BIGINT, PRIMARY KEY (provider, key))
// staged   (grant_id TEXT, path TEXT, text TEXT, PRIMARY KEY (grant_id, path))
type Call = Pick<Resource.Settlement<Resource.Base>, "_tag" | "provider" | "order" | "grant" | "path"> & {
  readonly key: string
  readonly evidence?: unknown
}
export const settle = ({ _tag, provider, key, order, grant, path, evidence }: Call) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const drafts =
          _tag === "Publish"
            ? yield* sql<{ text: string }>\`DELETE FROM staged
                WHERE grant_id = \${grant.id} AND path = \${JSON.stringify(path)} RETURNING text\`
            : []
        const text = drafts[0]?.text ?? null
        const [newer] = yield* sql\`INSERT INTO codes (provider, key, text, last)
          VALUES (\${provider}, \${key}, \${text}, \${order})
          ON CONFLICT (provider, key) DO UPDATE SET text = excluded.text, last = excluded.last
          WHERE codes.last < excluded.last RETURNING last\`
        if (_tag === "Publish" && newer && text === null)
          return yield* Effect.die(new Error("Nothing was staged for " + key))
        if (_tag === "Acknowledge")
          yield* sql\`INSERT INTO receipts (provider, key, receipt, last)
            VALUES (\${provider}, \${key}, \${JSON.stringify(evidence) ?? null}, \${order})
            ON CONFLICT (provider, key) DO UPDATE SET receipt = excluded.receipt, last = excluded.last
            WHERE receipts.last < excluded.last\`
      }),
    )
  }).pipe(Effect.orDie)`,
          },
          {
            _tag: "Paragraph",
            text: "When your store keeps a typed cell per `(provider, key)` inside a transaction (or in-memory store), `Resource.orderedSettlement(current, operation, loadMaterial)` applies the same rule for you: it returns the existing `SettlementCell` unchanged on replay or late arrival, calls `loadMaterial` only for a newer `Publish`, and returns a `Deleted` tombstone cell with `order` so older deliveries cannot resurrect a removed key. Persist the returned `Deleted` cell and reclaim stale staged material separately by preparation ID.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "expiry01",
        title: "Arm a per-key expiration deadline",
        body: "Publish `code-1`. The `Timer.relative(...).each(...)` family receives the resource key and sets a retention deadline `100 ms` after publication.",
        focus: ["Timer.relative", "Resource.expires"],
        prompt: "Publish `code-1`.",
        expected: "`Generation` is `Original` with `Deadline` at `100` (100 ms).",
        check: shows({ Generation: "Original", Deadline: "100" }),
      },
      {
        program: "expiry02",
        title: "Detached expiry outlives the publishing state",
        body: "Republish at 40 ms to verify the deadline stays at 100 ms. Exit `Open` and advance to 100 ms: the detached timer still commits `Expire`. On a fresh run, an active reader holding a grant finishes normally even after soft expiry.",
        focus: ["on(Close", "invoke(Check"],
        prompt: "Publish, exit `Open`, and advance to the deadline.",
        expected: "`Provider` is `Closed`, `First disposition` is `Expire`, and `Expiry count` is `1`.",
        check: shows({ Provider: "Closed", "First disposition": "Expire", "Expiry count": "1" }),
      },
      {
        program: "expiry03",
        title: "Acknowledge early and fence stale alarms",
        body: "Admit `code-1` before the deadline so `.acknowledge()` cancels the first generation's alarm. Republish `code-1` and inject the old alarm: it returns `Stale` while the new generation stays active.",
        focus: [".acknowledge(Codes", "Resource.eraseOnAcknowledged"],
        prompt: "Publish, admit, republish, and inject the old alarm.",
        expected:
          "`First disposition` is `Acknowledge`, `Old alarm` is `Stale`, and `Generation` is `New`.",
        check: shows({ "First disposition": "Acknowledge", "Old alarm": "Stale", Generation: "New" }),
      },
      {
        program: "expiry04",
        title: "Ignore an Expire that arrives late",
        body: "Publish `code-1` and reach its deadline. The `Expire` call is held, as if the network were slow. Publish the code again, then deliver the old call to two stores. The one that compares `order` keeps the new code.",
        focus: ["if (checksOrder", "last.set(entry"],
        prompt: "Publish, reach the deadline, republish, and deliver the held `Expire`.",
        expected: "`Without check` is `Empty` and `With check` is `code-1`.",
        check: shows({ "Without check": "Empty", "With check": "code-1" }),
      },
    ],
  }),
  page({
    id: "recursive-systems/overview",
    title: "Recursive Systems",
    deck: "Bound recursive machine trees with four independent limits: depth (maximumDepth), fan-out breadth, pool capacity, and resource attenuation.",
    summary:
      "Adjust depth, breadth, capacity, and scope prefix on one recursive WorkNode definition and watch active, waiting, and denied leaves respond.",
    keywords: ["maximumDepth", "breadth", "capacity", "attenuation"],
    symbols: ["Statechart.contract", "Resource.Capacity", ".attenuate"],
    diagnostics: [],
    proseSections: [
      {
        id: "tree-boundary",
        heading: "Four independent limits",
        blocks: [
          {
            _tag: "Paragraph",
            text: "The root `WorkNode` starts at depth `0`. Each branch chooses its own child count (breadth), and only leaf nodes request permits from the pool. `maximumDepth` bounds nesting depth alone; unauthorized keys fail even on an empty pool, and raising capacity only unblocks authorized leaves.",
          },
        ],
      },
    ],
    boundaryCards: [
      {
        title: "Static definition vs. runtime instance tree",
        columns: [
          {
            title: "Definition Graph",
            items: ["One `Owner` and one `WorkNode`", "One `Descendants` family referencing `WorkNode`"],
          },
          {
            title: "Runtime Instance Tree",
            items: [
              "A distinct instance ID for every spawned child",
              "Each node maintains its own state, work, and terminal result",
            ],
          },
        ],
        caption: "`maximumDepth` limits chain length; breadth limits sibling count per parent.",
      },
    ],
    steps: [
      {
        program: "tree01",
        title: "Vary depth, breadth, capacity, and scope",
        body: "Each control rebuilds the tree (`/root/0` is the root worker's first child). Set breadth to `2`, allow both keys in the scope, and check how many leaves queue before raising capacity.",
        focus: ["recursive: { maximumDepth", "length: breadth", "capacity: Resource", "Slot, prefix"],
        prompt: "Keep depth `1` and `1` permit while allowing both keys across `2` branches.",
        expected: "`Workers` is `3`, `Waiting` is `1`, and `Denied` is `0`.",
        check: shows({ Workers: "3", Waiting: "1", Denied: "0" }),
      },
    ],
  }),
  page({
    id: "recursive-systems/statechart-contract",
    title: "Statechart.contract",
    deck: "Declare a forward reference with Statechart.contract so a state machine can spawn instances of itself before its root class is defined.",
    summary:
      "Create a Self contract handle, verify single-closure checks, and bubble a four-node ancestry result back to the root.",
    keywords: ["closure", "ancestry", "lineage", "family"],
    symbols: ["Statechart.contract", "Self.each", "Self.make", "Query.ancestry", "Children.MemberDone"],
    diagnostics: ["ContractRootNameMustMatch", "ContractOutputMustMatchClosure", "ContractMayCloseOnce"],
    proseSections: [
      {
        id: "contract-boundary",
        heading: "How contract closure works",
        blocks: [
          {
            _tag: "Paragraph",
            text: "`Statechart.contract` fixes a recursive chart's `input`, `output`, `error`, `accepts`, `emits`, and resource contract up front. Calling `Self.make(WorkNode)` verifies those promises once (`ContractMayCloseOnce`) and returns the runnable chart with `client`, `register`, and `toLayer`.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "contract01",
        title: "Declare the forward handle",
        body: "Define an `Ancestry` schema of `{ chartName, instanceId }` entries, inspect the child references `Self` can construct before closure, then close `WorkNode` and send `Begin`.",
        focus: ["Self = Statechart.contract", "Ancestry = Schema.Array"],
        prompt: "Close `WorkNode` and send `Begin`.",
        expected: "`State` reaches `Complete` with its own ancestry.",
        check: shows({ State: "Complete" }),
      },
      {
        program: "contract02",
        title: "Verify contract closure diagnostics",
        body: '`Children = Self.each("Children")` exposes member channels before `WorkNode` is closed. Try a mismatched root name, mismatched output schema, or double closure to inspect `ContractRootNameMustMatch`, `ContractOutputMustMatchClosure`, and `ContractMayCloseOnce`.',
        focus: ["Children = Self.each", "wrongOutput"],
        prompt: "Attempt to close the valid handle a second time.",
        expected: "`Closure` reports `ContractMayCloseOnce`.",
        check: shows({ Closure: "ContractMayCloseOnce" }),
      },
      {
        program: "contract03",
        title: "Stop recursion with Self.depth",
        body: "Guard child spawning on `Self.depth < 3`. At depth 3, the family returns `[]` and the leaf completes immediately with `Query.ancestry` while its parent waits.",
        focus: ["depth < 3", "always(Complete"],
        prompt: "Spawn down to depth 3 where `Next keys` is empty.",
        expected: "`Next keys` is `[]` and `Completed` is `1`.",
        check: shows({ "Next keys": "[]", Completed: "1" }),
      },
      {
        program: "contract04",
        title: "Propagate the leaf result back to the root",
        body: "Deliver `Children.MemberDone` one hop at a time from depth 3 back to depth 0 and watch all four instances complete with the same four-entry lineage.",
        focus: ["Self.make(WorkNode)", "on(Children.MemberDone"],
        prompt: "Descend three levels and deliver all three replies back up.",
        expected: "`Completed` is `4` and `Root` is `Done`.",
        check: shows({ Completed: "4", Root: "Done" }),
      },
    ],
  }),
  page({
    id: "recursive-systems/depth-and-recursion-queries",
    title: "Depth & Recursion Queries",
    deck: "Distinguish total ancestry depth (Query.ancestryDepth) from recursive group depth (Self.depth) and inspect RecursiveDepthExceeded refusals.",
    summary:
      "Compare depth counters inside a Wrapper parent, finish cleanly at depth 3, and inspect a refused depth-4 spawn request.",
    keywords: ["wrapper", "ancestry", "refusal", "generation"],
    symbols: ["Query.ancestryDepth", "Self.depth", "Query.option", "Children.MemberDefect", "Exit.die"],
    diagnostics: ["ContractDepthRequiresRecursiveGroup", "RecursiveDepthExceeded"],
    proseSections: [
      {
        id: "depth-boundary",
        heading: "What happens when a spawn exceeds maximumDepth",
        blocks: [
          {
            _tag: "Paragraph",
            text: 'The parent allocates a work `ref` before checking the depth limit. When the spawn exceeds `maximumDepth`, that slot settles immediately as refused with `Exit.die({ _tag: "RecursiveDepthExceeded", chart, maximumDepth, depth })`.',
          },
          {
            _tag: "Callout",
            tone: "guarantee",
            title: "Refused slots never spawn a child instance",
            text: "The parent receives `MemberDefect` with the refused slot's allocated `ref`, while `childOption` returns `None` because no child ever started. On a `.batch` family, a depth refusal also suppresses aggregate `.Done`.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "depth01",
        title: "Wrapper depth vs. group-local Self.depth",
        body: "In `Wrapper` (outside the recursive group), strict `Self.depth` throws `ContractDepthRequiresRecursiveGroup` while `Query.option(Self.depth)` returns `None`. Inside `WorkNode`, `Query.ancestryDepth` is `1` while `Self.depth` starts at `0`.",
        focus: ["Query.option(Self.depth)", "Query.ancestryDepth"],
        prompt: "Enter `WorkNode` under `Wrapper`.",
        expected: "`Ancestry depth` is `1` and `Optional depth` is `Some(0)`.",
        check: shows({ "Ancestry depth": "1", "Optional depth": "Some(0)" }),
      },
      {
        program: "depth02",
        title: "Clean base case at depth 3",
        body: "Stopping at `depth < 3` completes all four instances with zero depth refusals.",
        focus: ["depth < 3", "Query.ancestry"],
        prompt: "Complete all four instances at depth 0 through 3.",
        expected: "`Completed` is `4` and `Refusals` is `0`.",
        check: shows({ Completed: "4", Refusals: "0" }),
      },
      {
        program: "depth03",
        title: "Trigger RecursiveDepthExceeded at depth 4",
        body: "This batch always requests another child. After three valid spawns, the depth-4 request settles with `RecursiveDepthExceeded`, emits `MemberDefect`, creates no child instance, and suppresses aggregate `Done`.",
        focus: ["on(Children.MemberDefect", "on(Children.Done"],
        prompt: "Advance to the depth-4 refusal.",
        expected:
          "`Member` is `Settled`, `Outcome` is `MemberDefect`, `Child birth` is `None`, and `Aggregate Done` is `Suppressed`.",
        check: shows({
          Member: "Settled",
          Outcome: "MemberDefect",
          "Child birth": "None",
          "Aggregate Done": "Suppressed",
        }),
      },
    ],
  }),
  page({
    id: "recursive-systems/child-lifecycle-and-restart",
    title: "Child Lifecycle & Restart",
    deck: "Child instance IDs derive deterministically from (ref, attempt): recovery reuses the same child, retries mint a fresh child under the same ref, and key replacement allocates a new ref.",
    summary:
      "Validate and restore parent/child wire checkpoints after runner loss, then compare recovery, modeled retry, and remove/re-add.",
    keywords: ["checkpoint", "retry", "recovery", "generation", "incarnation"],
    symbols: ["Identity.child", "Snapshot.validate", "ChildRetry", "Retry", "childThrough"],
    diagnostics: ["CheckpointIncompatible"],
    proseSections: [
      {
        id: "restart-boundary",
        heading: "Comparing recovery, retry, and key replacement",
        blocks: [
          {
            _tag: "Paragraph",
            text: "Before spawning a child, the parent commits its `revision`, `microstep`, `ordinal`, `ref`, and `attempt`, and `Identity.child` derives the child's instance ID from `(ref, attempt)`.",
          },
          {
            _tag: "Table",
            headers: ["Operation", "Parent `ref`", "Attempt", "Child instance ID"],
            rows: [
              ["Runner recovery", "Same", "Same", "Same"],
              [
                "Modeled retry (`ChildRetry` → `Retry`)",
                "Same",
                "Incremented",
                "Fresh (resets `childThrough`)",
              ],
              ["Remove and re-add key", "Fresh", "1", "Fresh"],
            ],
          },
        ],
      },
    ],
    steps: [
      {
        program: "restart01",
        title: "Deterministic child ID from parent metadata",
        body: "Before spawning `alpha`, the parent already holds its `ref` and `attempt`. Predict `Identity.child(member)` and start the child to verify the exact ID match.",
        focus: ["spawn(", "Self.each"],
        prompt: "Start `alpha` once.",
        expected: "`Births` is `1` and the child ID matches `Identity.child(member)`.",
        check: shows({ Births: "1" }),
      },
      {
        program: "restart02",
        title: "Validate and restore wire checkpoints",
        body: "Snapshot both charts and discard the live runners. Reject a corrupted copy with `Snapshot.validate` (`CheckpointIncompatible`), then restore the intact pair: the parent deduplicates the replayed `Ready` emission via `childThrough` without spawning a second child.",
        focus: ["entry().emit(Ready)", "chart.at(Active)"],
        prompt: "Reject the corrupted checkpoint and restore both valid frames.",
        expected:
          "`Negative control` is `CheckpointIncompatible`, `Recovered` is `Both frames`, `Ready replay` is `Duplicate`, and `Extra births` is `0`.",
        check: shows({
          "Negative control": "CheckpointIncompatible",
          Recovered: "Both frames",
          "Ready replay": "Duplicate",
          "Extra births": "0",
        }),
      },
      {
        program: "restart03",
        title: "Modeled retry vs. remove and re-add",
        body: "Modeled retry keeps the parent `ref` and captured input while incrementing `attempt`, resetting `childThrough`, and deriving a new child ID. Removing and re-adding `alpha` allocates a fresh parent `ref` at attempt `1`.",
        focus: [".retry(Again)", "on(Remove)", "on(Add)"],
        prompt: "Run modeled retry on `alpha`.",
        expected:
          "`Operation` is `Retry`, `Attempt` is `2`, `childThrough` is `0`, `Parent reference` is `Same`, and `Child identity` is `Fresh`.",
        check: shows({
          Operation: "Retry",
          Attempt: "2",
          childThrough: "0",
          "Parent reference": "Same",
          "Child identity": "Fresh",
        }),
      },
    ],
  }),
  page({
    id: "recursive-systems/mutually-recursive-groups",
    title: "Mutually Recursive Groups",
    deck: "Close mutually recursive charts together in one Statechart.contract group so consecutive hops share a single maximumDepth limit.",
    summary:
      "Validate group closure rules for Planner and Executor, compare a detour through Wrapper, and step through a depth-2 mutual chain.",
    keywords: ["Planner", "Executor", "wrapper", "mutual", "recursion"],
    symbols: ["Statechart.contract", "recursive", "members", "maximumDepth"],
    diagnostics: [
      "RecursiveGroupNeedsMembers",
      "ContractGroupMustCloseEveryMember",
      "ContractGroupMustCloseOwnMember",
      "RecursiveDepthMustBeNatural",
    ],
    proseSections: [
      {
        id: "mutual-boundary",
        heading: "Group closure and shared depth accounting",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A group contract passes every peer handle into one builder and checks that every member closes its own handle (`ContractGroupMustCloseOwnMember`) with none omitted (`ContractGroupMustCloseEveryMember`). Register both charts with the engine; consecutive hops between `Planner` and `Executor` share one `maximumDepth` counter.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "mutual01",
        title: "Group closure validation",
        body: "Declare `Planner` and `Executor` with `maximumDepth: 2`. Test an empty group, an omitted closure, swapped charts, or a negative limit to inspect each diagnostic.",
        focus: ["members =", "maximumDepth: 2"],
        prompt: "Return swapped charts from the group builder.",
        expected: "`Group check` reports `ContractGroupMustCloseOwnMember`.",
        check: shows({ "Group check": "ContractGroupMustCloseOwnMember" }),
      },
      {
        program: "mutual02",
        title: "Non-member children reset consecutive group depth",
        body: "Spawning `Executor` through an unrelated `Wrapper` child resets the consecutive group-depth counter to `0` while total `Ancestry depth` keeps increasing to `2`.",
        focus: ["Bridge.each", "peers.Executor.each"],
        prompt: "Spawn `Executor` through `Wrapper`.",
        expected: "`Ancestry depth` is `2` while `Group depth` resets to `0`.",
        check: shows({ "Ancestry depth": "2", "Group depth": "0" }),
      },
      {
        program: "mutual03",
        title: "Run Planner → Executor → Planner",
        body: "`Statechart.contract({ recursive, members }, ...)` closes both charts together. Step through `Planner → Executor → Planner` to watch shared `Group depth` increment `0 → 1 → 2`.",
        focus: ["group = Statechart.contract", "planner.make(Planner)"],
        prompt: "Spawn `Executor` and its child `Planner`.",
        expected: "`Lineage` is `Planner → Executor → Planner` and `Group depth` is `0 → 1 → 2`.",
        check: shows({ Lineage: "Planner → Executor → Planner", "Group depth": "0 → 1 → 2" }),
      },
    ],
  }),
  page({
    id: "recursive-systems/recursive-resource-propagation",
    title: "Recursive Resource Propagation",
    deck: "Forward named resource slots down recursive child edges with .bind() while sharing one ancestor provider's capacity and publication ledger.",
    summary:
      "Verify contract resource declarations, forward and attenuate PoolSlot through a relay, and publish two reports under single-permit contention.",
    keywords: ["delegation", "scope", "forwarding", "contention", "publication"],
    symbols: ["Pool.Input", "PoolSlot", ".bind", ".attenuate", "Report.Output"],
    diagnostics: [
      "ContractResourcesMustMatchClosure",
      "ContractSlotsMustMatchClosure",
      "ResourceRequirementsNotClosed",
    ],
    proseSections: [
      {
        id: "propagate-boundary",
        heading: "Forwarding named slots down recursive trees",
        blocks: [
          {
            _tag: "Paragraph",
            text: "An unnamed requirement resolves automatically to a dominating ancestor provider, whereas a named slot requires explicit `.bind(Self.PoolSlot, Self.PoolSlot)` forwarding at every recursive edge. Attenuation narrows scope along the chain while the single ancestor provider owns the permit ledger and `prepare`/`abandon`/`settle` output protocol.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "propagate01",
        title: "Match contract resource and slot declarations",
        body: "Compare `WorkNode` with a free `Pool.Input` against the named `PoolSlot` variant, then omit a resource or slot from a contract to see `ContractResourcesMustMatchClosure` and `ContractSlotsMustMatchClosure`.",
        focus: ["resources: [Pool.Input]", "Pool.Input.pipe"],
        prompt: "Omit `PoolSlot` from the named contract declaration.",
        expected: "`Closure` reports `ContractSlotsMustMatchClosure`.",
        check: shows({ Closure: "ContractSlotsMustMatchClosure" }),
      },
      {
        program: "propagate02",
        title: "Forward and attenuate PoolSlot across edges",
        body: "The first edge delegates `public` and the second narrows to `public/`. Drop `.bind(Self.PoolSlot, ...)` on the leaf spawn to see the refusal, then restore it.",
        focus: [".bind(Self.PoolSlot", 'depth === 0 ? "public"'],
        prompt: "Drop and then restore the leaf slot binding.",
        expected: "`Route` is `Restored` and `Leaf boot` is `Accepted`.",
        check: shows({ Route: "Restored", "Leaf boot": "Accepted" }),
      },
      {
        program: "propagate03",
        title: "Contend for one permit and publish both reports",
        body: "Two recursive leaves compete for one permit at the ancestor provider. `prepare` the first report, commit or abandon its manifest, and watch the grant release wake the waiting sibling before `settle` publishes each key.",
        focus: ["provide(Pool", "prepare:", "abandon:", "settle:"],
        prompt: "Publish both leaf reports in order.",
        expected: "`Published` lists `report/public/a, report/public/b`.",
        check: shows({ Published: "report/public/a, report/public/b" }),
      },
    ],
  }),
  page({
    id: "components/component-definitions-and-placements",
    title: "Component Definitions and Placements",
    deck: "Reuse state machine subtrees inline with Component.make and .as() when transitions should commit in the host's own macrostep.",
    summary:
      "Extract a Playback component, contrast an inline placement with a spawned child, and extend it with a host Reset rule.",
    keywords: ["playback", "placement", "host", "mailbox"],
    symbols: ["Component.make", "Playback.as", "Player.Paused", "Player.Playing", "chart.paths"],
    diagnostics: ["HostArmMustNotShadowDefinitionArm"],
    boundaryCards: [
      {
        title: "Component placement vs. spawned child",
        columns: [
          {
            title: "Component placement (`Playback.as`)",
            items: [
              "Inlines into the host's state tree and `chart.paths`",
              "Transitions commit inside the host's single macrostep",
              "No separate mailbox, instance ID, or chart registration",
            ],
          },
          {
            title: "Spawned child (`spawn(...)`)",
            items: [
              "Runs as an independent instance with its own sequence and mailbox",
              "Parent commits `.send` before the child processes mail",
              "Requires separate registration and lifecycle supervision",
            ],
          },
        ],
        caption:
          "Place a Component to reuse states inside one chart; spawn a child when you want an isolated runtime instance.",
      },
    ],
    proseSections: [
      {
        id: "playback-boundary",
        heading: "Single macrostep vs. separate mailbox",
        blocks: [
          {
            _tag: "Paragraph",
            text: "A placed Component becomes part of the host chart, so `Toggle` updates `Player` inside the same macrostep. A spawned child runs with its own sequence and mailbox, so the parent commits its `.send()` first. Host rules can add transitions to a placement, but shadowing an unguarded component rule triggers `HostArmMustNotShadowDefinitionArm`.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "playback01",
        title: "Inline states before extraction",
        body: "`Paused` and `Playing` live directly under `Playback`. Send `Toggle` twice to move between `Playback.Playing` and `Playback.Paused`.",
        focus: ["class Playback", "on(Toggle, Playing)"],
        prompt: "Send `Toggle` to start playback.",
        expected: "`Active path` is `Playback.Playing`.",
        check: shows({ "Active path": "Playback.Playing" }),
      },
      {
        program: "playback02",
        title: "Compare Component placement vs. spawned child",
        body: '`Component.make` packages the subtree and `Playback.as<Player>()("Player")` places it inside `MediaApp`. Toggle both hosts while holding child mail: `Player` is already `Playing` while the spawned child\'s `Toggle` still waits in its mailbox.',
        focus: ["Playback.as<Player>", "spawn(transport)"],
        prompt: "Toggle both hosts without delivering child mail.",
        expected: "`State` is `Playing` while `Mailbox` shows `Toggle queued`.",
        check: shows({ Mailbox: "Toggle queued", State: "Playing" }),
      },
      {
        program: "playback03",
        title: "Extend a placement from the host",
        body: "The Component handles `Toggle`, while `MediaApp` adds `on(Reset, Player.Paused)` on `Player`. Adding a duplicate unguarded `Toggle` on the host triggers `HostArmMustNotShadowDefinitionArm`.",
        focus: ["on(Reset, Player.Paused)", "Player.Playing"],
        prompt: "Toggle playback on, then send `Reset`.",
        expected: "`State` returns to `Paused` with `Last command: Reset`.",
        check: shows({ State: "Paused", "Last command": "Reset" }),
      },
    ],
  }),
  page({
    id: "components/repeated-placements-and-occurrence-identity",
    title: "Repeated Placements and Occurrence Identity",
    deck: "Mount the same Component twice with isolated event addresses, shared namespaces, and placement-qualified timer references.",
    summary:
      "Place Left and Right indicator components in parallel, send local vs. global pings, and test stale timer delivery.",
    keywords: ["indicator", "placement", "occurrence", "namespace", "timer"],
    symbols: [
      "Component.Context",
      "Namespace.make",
      "Left.events.Ping",
      "Left.Waiting.timers.Pulse",
      "run.fireTimer",
    ],
    diagnostics: ["AmbiguousInjection", "NotArmed", "Superseded"],
    proseSections: [
      {
        id: "indicator-boundary",
        heading: "Qualified event addresses and timer paths",
        blocks: [
          {
            _tag: "Paragraph",
            text: 'The host declares which event addresses it accepts: `Left.events.Ping` and `Right.events.Ping` target individual placements, while `Namespace.make("Global", [Ping])` reaches both. Mounted timers carry both a placement path (`Left.Waiting.timers.Pulse`) and an arming generation, so inactive sites return `Stale · NotArmed` and replaced refs return `Stale · Superseded`.',
          },
        ],
      },
    ],
    steps: [
      {
        program: "indicator01",
        title: "Single placement with local event and timer",
        body: "`Left` declares a relative `namespace([Ping])` event and a 5-second `Pulse` timer. Send `Left.events.Ping` once and advance 5 seconds to reach `Lit` with no timer armed.",
        focus: ["namespace([Ping])", "arm(Pulse)"],
        prompt: "Ping `Left` once and advance 5 seconds.",
        expected: "`Pings` is `1` and `Armed` is `0` (`Lit` is active).",
        check: shows({ Pings: "1", Armed: "0" }),
      },
      {
        program: "indicator02",
        title: "Local vs. shared namespaces across two placements",
        body: "`Dashboard` mounts `Left` and `Right` in parallel and accepts `Left.events.Ping`, `Right.events.Ping`, and `Global.Ping`. Send one local `Left` ping, then one `Global.Ping`, and compare both counters.",
        focus: ["accepts: [Left.events.Ping", "Namespace.make"],
        prompt: "Ping `Left` once, then send the shared global ping.",
        expected: "`Left` is `2` and `Right` is `1`.",
        check: shows({ Left: "2", Right: "1" }),
      },
      {
        program: "indicator03",
        title: "Qualify timer refs per placement",
        body: "Firing an unqualified `Pulse` fails with `AmbiguousInjection`. Fire `Left.Waiting.timers.Pulse`, try again while `Lit` (`NotArmed`), then ping `Left` to arm a new generation and replay the old ref (`Superseded`) while `Right` stays armed.",
        focus: ["sim.fireTimer(Left", "sim.fireTimer(Right"],
        prompt: "Fire `Left`, ping `Left`, and replay its original timer ref.",
        expected: "`Last delivery` is `Stale · Superseded` and `Armed` is `2`.",
        check: shows({ "Last delivery": "Stale · Superseded", Armed: "2" }),
      },
    ],
  }),
  page({
    id: "components/parameterized-component-factories",
    title: "Parameterized Component Factories",
    deck: "Use factory functions for finite structural variants and typed state fields for runtime data like the assigned reviewer.",
    summary:
      "Validate structural modes with Schema before chart assembly, compare standard vs. escalated overloads, and update reviewers at runtime.",
    keywords: ["approval", "topology", "reviewer", "factory", "overload"],
    symbols: ["Schema.Literals", "Schema.decodeUnknownSync", "Component.make", "Assign", ".update"],
    diagnostics: ["SchemaError"],
    proseSections: [
      {
        id: "factory-boundary",
        heading: "Structural parameters vs. runtime state",
        blocks: [
          {
            _tag: "Paragraph",
            text: 'Validate finite structural options with `Schema.decodeUnknownSync(ApprovalMode)` before calling `Statechart.make`. Literal function overloads preserve exact variant types so `Escalated` exists statically only in `"escalated"` mode. Per-instance values such as `reviewer` belong in state data updated by `Assign`.',
          },
        ],
      },
    ],
    steps: [
      {
        program: "factory01",
        title: "Fixed two-state Approval component",
        body: "The base `Approval` component has `Pending` and `Approved`. Placed as `OrderApproval` inside `Order`, it accepts `Approve`.",
        focus: ["const Approval = Component.make", "on(Approve, Approved)"],
        prompt: "Send `Approve` to complete the order.",
        expected: "`State` transitions to `Approved`.",
        check: shows({ State: "Approved" }),
      },
      {
        program: "factory02",
        title: "Validate factory parameters before assembly",
        body: "Select `escalated` to include `Escalated` and `Confirm`. Select `urgent` to see `Schema.decodeUnknownSync` reject the unsupported mode before building a chart.",
        focus: ["Schema.decodeUnknownSync", "function approval(mode:"],
        prompt: "Try building the invalid `urgent` mode.",
        expected: "`Assembly` reports `SchemaError · no chart`.",
        check: shows({ Assembly: "SchemaError · no chart" }),
      },
      {
        program: "factory03",
        title: "Store runtime data in state fields",
        body: "Assign `Ada` or `Grace` via `Assign` and `.update(OrderApproval, ...)` while the order runs. Because `reviewer` lives on `OrderApproval`, transitioning between `Pending` and `Escalated` preserves it without changing topology.",
        focus: [".update(OrderApproval", "reviewer: Schema.optionalKey"],
        prompt: "Approve in `escalated` mode and assign `Grace`.",
        expected: "`State` is `Escalated` and `Reviewer` is `Grace`.",
        check: shows({ State: "Escalated", Reviewer: "Grace" }),
      },
    ],
  }),
  page({
    id: "components/parameterization-safety-and-identity",
    title: "Parameterization Safety and Identity",
    deck: "Check deterministic canonical manifests across factory rebuilds, record release lineage with Migration.versioned, and resolve the five placement conflicts.",
    summary:
      "Compare canonical manifests from fresh factory calls, track an escalated release bump, and trigger and fix each placement conflict.",
    keywords: ["compatibility", "deterministic", "factory", "identity", "migration"],
    symbols: ["check", "Migration.canonical", "Migration.versioned"],
    diagnostics: [
      "SiblingTagsMustBeDistinct",
      "EventAddressConflict",
      "ConflictingDefinition",
      "HostArmMustNotShadowDefinitionArm",
      "StateMountsAtMostOnce",
    ],
    proseSections: [
      {
        id: "identity-boundary",
        heading: "Canonical manifests and placement collisions",
        blocks: [
          {
            _tag: "Paragraph",
            text: "`Migration.canonical(check(chart).manifest)` serializes state paths, mounts, event addresses, and slots deterministically. Identical manifests confirm structural equivalence, not identical runtime guards or transitions, so upgrades still require `Migration.versioned` review.",
          },
          {
            _tag: "Table",
            headers: ["Diagnostic", "Collision", "Fix"],
            rows: [
              [
                "`SiblingTagsMustBeDistinct`",
                "Two sibling states share a tag",
                "Give each placement a distinct tag",
              ],
              [
                "`StateMountsAtMostOnce`",
                "One state class mounted twice",
                "Place a `Component` twice via `.as(...)`",
              ],
              [
                "`EventAddressConflict`",
                "Two schemas claim the same event address",
                "Share one schema or qualify with `namespace(...)`",
              ],
              [
                "`ConflictingDefinition`",
                "Two distinct Activity definitions share one tag",
                "Reuse a single shared Activity definition",
              ],
              [
                "`HostArmMustNotShadowDefinitionArm`",
                "Host rule shadows a Component's own rule",
                "Use a distinct host event or non-overlapping guard",
              ],
            ],
          },
          {
            _tag: "Callout",
            tone: "note",
            title: "Equal Component root names are valid",
            text: "Placing one Component twice, or mounting two separately constructed definitions under distinct qualified placement tags, is valid in 0.1.0. Collisions occur only when state tags, event addresses, or Activity definitions conflict.",
          },
        ],
      },
    ],
    steps: [
      {
        program: "identity01",
        title: "Inspect the canonical manifest",
        body: "Decode `standard` and inspect `Migration.canonical(check(chart).manifest)` to locate the accepted `Approve` address and approval state paths.",
        focus: ["check(chart).manifest", "Migration.canonical"],
        prompt: "Reveal the canonical manifest.",
        expected: "`Canonical` includes `OrderApproval.Pending`.",
        check: (s) => valueOf(s, "Canonical")?.includes("OrderApproval.Pending") === true,
      },
      {
        program: "identity02",
        title: "Deterministic manifests across fresh factory calls",
        body: "Rebuild `standard` from fresh class declarations. Keep clocks, randomness, and mutable state out of factory functions so the canonical manifest stays identical even when class references differ.",
        focus: ["const fresh = assemble", "Migration.canonical(check(fresh)"],
        prompt: "Rebuild `standard` from fresh classes.",
        expected: "`Same root` is `false` while `Same representation` is `true`.",
        check: shows({ "Same root": "false", "Same representation": "true" }),
      },
      {
        program: "identity03",
        title: "Track release changes with Migration.versioned",
        body: "Switch to `escalated`: `OrderApproval.Escalated` and `Confirm` enter the manifest, and `Migration.versioned` names the release and the build. List another release in `readsMessagesFrom` only if this one can read its messages.",
        focus: ["Migration.versioned"],
        prompt: "Switch to the `escalated` build.",
        expected: "`Added path` is `OrderApproval.Escalated` and `Release` is `2`.",
        check: shows({ "Added path": "OrderApproval.Escalated", Release: "2" }),
      },
      {
        program: "identity04",
        title: "Isolate and repair placement conflicts",
        body: "Reusing `Approval` twice and mounting two separate definitions at distinct placements both succeed. Test and repair each conflict: duplicate sibling, reused class, competing event schema, duplicate `RecordVote` Activity, and shadowed host rule.",
        focus: ["const second =", "class Right extends second"],
        prompt: "Trigger duplicate `RecordVote` and repair it with one shared Activity.",
        expected: "`Probe` reports `ConflictingDefinition` and `Repair` is `Accepted`.",
        check: shows({ Probe: "ConflictingDefinition", Repair: "Accepted" }),
      },
    ],
  }),
]
