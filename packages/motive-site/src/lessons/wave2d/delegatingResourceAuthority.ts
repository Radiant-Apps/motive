import { admissionLab, delegationLab } from "../../demos/delegatingAuthority/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as direct } from "./charts/scope01.js"
import { chart as chain } from "./charts/scope02.js"
import { chart as claims } from "./charts/scope03.js"
import { sources } from "./sources.js"

const policy = `const Classes = Resource.ServiceClass.make(["urgent", "normal"])
const Limit = Schema.Struct({
  prefix: Schema.String,
  max: Schema.Int,
  tier: Classes.schema,
})

const DocumentStore = Resource.make("DocumentStore", {
  key: Schema.String,
  resource: Schema.String,
})
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })`

const slot = `spawn(worker, () => "acme/public/handbook.md")
  .bind(worker.Docs, PrimaryStore)
  .attenuate(worker.Docs, ({ state }) => state.scope)`

const prefix = "delegating-resource-authority-with-attenuation"
const { lesson } = defineLesson({
  id: "resource-boundaries/delegating-resource-authority-with-attenuation",
  title: "Delegating Resource Authority with Attenuation",
  examplePrefix: prefix,
  pageLayout: "reference",
  deck: "Say a parent state machine can read anything under `acme/`, but its child should only read public documents. You can put that restriction on the Resource and pass each child its own scope when you spawn it.",
  summary: "How to narrow a child’s Resource.Input claims by key, permit count, and service class.",
  keywords: ["delegation", "attenuation", "scope", "prefix", "tier", "DocumentStore", "service class"],
  symbols: [".classify", ".attenuate", "narrows", "allows", "Resource.Unavailable", "Read.Error"],
  diagnostics: [
    "ChildInputMustBeAttenuated",
    "ResourceNeedsAttenuationPolicy",
    "AlreadyAttenuated",
    "AttenuationNeedsMatchingResource",
    "OnlyChildInputsCanBeAttenuated",
    "ResourceCannotBeAttenuated",
    "ResourceScopeMustNarrow",
    "ResourcePolicyMustReturnBoolean",
    "ResourceUnavailable",
    "InvalidResourceDestination",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "delegating-on-spawn",
      heading: "Where to put the policy",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If `Owner` mounts `provide(DocumentStore, ...)` and invokes `Read` locally, it already owns the provider. You don’t need to attenuate that `invoke(...)`. Attenuation starts when you spawn a child that needs `DocumentStore.Input`.",
        },
      ],
    },
    {
      id: "beat-1",
      heading: "",
      blocks: [
        { _tag: "Subheading", text: "Define the resource scope and delegate on spawn" },
        {
          _tag: "Paragraph",
          text: 'Start with the `Resource` definition. Say `DocumentStore` has service classes `"urgent"` and `"normal"`. Call `.classify(Classes)` before `.attenuate(...)` so `claim.serviceClass` is typed inside `allows`. If you only need to check keys and permits, skip classification and leave the tier out of the policy.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "document-policy.ts",
          expand: true,
          code: `import { Resource } from "@radiantops/motive"
import { Schema } from "effect"

${policy}

export { DocumentStore }`,
        },
        {
          _tag: "Paragraph",
          text: "Now look at how authority moves down the tree. `Owner` gives `Middle` a scope with `.attenuate(DocumentStore, scopeValue)`. The value returned by the input callback, `narrower`, is the scope `Middle` will propose for `Reader`. Passing it as ordinary input doesn’t give anyone permission.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "document-delegation.ts",
          code: sources.scope02,
          excerpt: `spawn(middle, () => narrower).attenuate(DocumentStore, { prefix: "acme/", max: 2, tier: "normal" })`,
        },
        {
          _tag: "Paragraph",
          text: "If a child uses a named slot, as in `invoke(Read, ...).using(Docs)`, bind that slot and attenuate it specifically.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "document-slot.ts",
          excerpt: slot,
          code: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

${policy}

const Docs = DocumentStore.slot("Docs")
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
const work = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker", { path: Schema.String }) {
  static rules = work(this, ({ invoke, on }) => [
    invoke(Read, ({ state }) => ({
      document: DocumentStore.acquire(state.path, { serviceClass: "normal" }),
    })).using(Docs),
    on(Read.Done),
    on(Read.Error),
  ])
}
const worker = Statechart.make(Worker, {
  input: Schema.String,
  init: ({ input }) => [new Worker({ path: input })],
})
const PrimaryStore = DocumentStore.as("PrimaryStore")
const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner", { scope: Limit }) {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(PrimaryStore, { discipline: Resource.Discipline.strictPriority }),
    ${slot.replaceAll("\n", "\n    ")},
  ])
}
export const owner = Statechart.make(Owner, {
  input: Limit,
  init: ({ input }) => [new Owner({ scope: input })],
})`,
        },
        {
          _tag: "Paragraph",
          text: 'For a `.batch` or `.each` family, you can supply a callback that receives `{ state, member }`, or a `Query`. Motive evaluates it once per child birth. You could give each member its own directory with `state.scope.prefix + member.key + "/"`.',
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "What to check"],
          rows: [
            [
              "`ChildInputMustBeAttenuated`",
              "TypeScript and assembly both require a scope for each child Input that has an attenuation policy.",
            ],
            [
              "`ResourceNeedsAttenuationPolicy`",
              "TypeScript requires a policy on the Resource before you can pass a scope.",
            ],
            ["`AlreadyAttenuated`", "TypeScript found a second scope for the same target. Apply it once."],
            [
              "`AttenuationNeedsMatchingResource`",
              "TypeScript couldn’t match the target to the child’s requirements. Check the Resource and slot.",
            ],
            [
              "`OnlyChildInputsCanBeAttenuated`",
              "TypeScript found no matching Input. Check whether the child only publishes an Output.",
            ],
            [
              "`ResourceCannotBeAttenuated`",
              "Assembly found a target without a policy or matching Input, or a scope that covers an Output.",
            ],
          ],
        },
      ],
    },
    {
      id: "scope-boundary",
      heading: "Spawn-time narrowing vs. claim-time enforcement",
      blocks: [
        {
          _tag: "Paragraph",
          text: "On `Owner → Middle`, the provider has no incoming scope. Motive validates the proposed scope against `Limit` and pins `{ provider, scope }` in the delegation that travels with `Middle` at birth. There’s no parent scope to compare it with yet.",
        },
        {
          _tag: "Table",
          headers: ["When Motive checks", "What happens if the check returns false"],
          rows: [
            [
              "`narrows({ parent, child })` when `Middle` spawns `Reader`",
              "A `StepDefect` with law `ResourceScopeMustNarrow` rolls back the step in `Middle`. `Reader` is never born.",
            ],
            [
              "`allows({ scope, claim })` when `Reader` asks for a document",
              "The Activity gets a modeled `ResourceUnavailable` failure with reason `Unauthorized`. `Reader` can handle it on `Read.Error`.",
            ],
          ],
        },
      ],
    },
    {
      id: "beat-2",
      heading: "",
      blocks: [
        { _tag: "Subheading", text: "Reject scope widening when a child spawns a grandchild" },
        {
          _tag: "Paragraph",
          text: "Try giving `Reader` urgent service. That’s a widening on `Middle → Reader`. Then drop the scope on `Owner → Middle`. Now `Middle` fails to boot before it can even propose a scope for `Reader`.",
        },
        delegationLab,
        {
          _tag: "Paragraph",
          text: "Motive checks incoming delegations again at boot. A missing scope or a value that doesn’t match `Limit` fails with `ChildInputMustBeAttenuated` before any state activates. Checkpoint validation also rechecks `narrows` across parent and child bindings. Returning a non-boolean from either predicate causes a `ResourcePolicyMustReturnBoolean` defect.",
        },
        {
          _tag: "Paragraph",
          text: "One caveat worth keeping in mind is that Motive can’t prove your predicates agree. Whenever `narrows` accepts a child scope, every claim that `allows` accepts for that child should also be allowed for its parent.",
        },
      ],
    },
    {
      id: "claim-admission",
      heading: "What happens when Reader asks for a document",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose `Reader` has permission to read under `"acme/public/"` and asks for `"acme/payroll.md"`. Calling `DocumentStore.acquire(...)` describes the claim. At admission, Motive checks `allows` against the scope pinned on `Reader`. The request never enters the queue or the provider’s ledger, and your `acquire` hook never runs.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "document-claim.ts",
          code: sources.scope03,
          excerpt: `invoke(Read, ({ state: { request } }) => ({
  document: DocumentStore.acquire(request.path, {
    permits: request.permits,
    serviceClass: request.serviceClass,
  }),
})),
on(Read.Done).update(Reader, ({ event }) => ({ result: event.value })),
on(Read.Error).update(Reader, ({ event }) => ({ result: event.error.reason })),`,
        },
      ],
    },
    {
      id: "beat-3",
      heading: "",
      blocks: [
        { _tag: "Subheading", text: "Handle unauthorized claims on Activity.Error" },
        {
          _tag: "Paragraph",
          text: "Read `event.error.reason` in `on(Read.Error)`. This is an ordinary Activity failure, so a `.retry(...)` policy can apply. Motive checks `Unauthorized` before `Closed`, `Expired`, `Busy`, and `ExceedsCapacity`. A refused caller can’t tell whether the provider was open.",
        },
        {
          _tag: "Paragraph",
          text: "Close the provider, then switch from the handbook to payroll. The probe starts a fresh tree for each claim and simulates closure in the provider ledger just before admission, keeping the children alive.",
        },
        admissionLab,
      ],
    },
    {
      id: "outputs-and-independent-roots",
      heading: "Outputs and independent roots",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Attenuation works only on `Resource.Input`. An output key doesn’t exist until `prepare()` runs on the material an Activity returns. There’s no key to check up front. Trying to attenuate an Output gives you `OnlyChildInputsCanBeAttenuated` in TypeScript and `ResourceCannotBeAttenuated` at assembly.",
        },
        {
          _tag: "Paragraph",
          text: "If a child needs both directions on the same Resource, put the Input behind a named slot and attenuate just that slot. Otherwise the bare Resource target also covers the Output. You can also split reading and publishing into separate Resources.",
        },
        {
          _tag: "Paragraph",
          text: "When independent `Job` roots borrow from a long-lived `Pool` root, leave `.attenuate(...)` off the Resource. Bind the consumer’s slot at registration and put the policy on the provider root. See [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure#cross-root-access-and-slots) for the wiring.",
        },
        {
          _tag: "Table",
          headers: ["Attenuation within a root", "Authorization across roots"],
          rows: [
            [
              "Each parent passes a durable scope on `spawn(...)`.",
              "Bind `slots: { Docs: PoolHandle.instance(...) }` on the consumer and set `access: [PoolHandle.authorize({ input, output })]` on the provider.",
            ],
            [
              "`narrows` checks each further delegation. `allows` checks each fresh Input claim.",
              "The policy sees `provider`, `consumerRoot`, and the exact `claimant`, even for a child. Input adds `key`, `permits`, and, when classified, `serviceClass`.",
            ],
            [
              "A denied Input gets `ResourceUnavailable` with reason `Unauthorized`.",
              "Each fresh request is authorized live. Denial produces `ResourceUnavailable` for Input or `ResourcePublicationRefused` for Output, both with reason `Unauthorized`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you try to bind a consumer slot to an attenuated mount through `PoolHandle.instance(...)`, registration with `register` or `toLayer` rejects it with `InvalidResourceDestination`.",
        },
      ],
    },
  ],
})

export const delegatingResourceAuthority: PublishedLesson = {
  lesson,
  examples: (
    [
      ["01", "Define the parent resource scope", direct, sources.scope01],
      ["02", "Reject scope widening when spawning a child", chain, sources.scope02],
      ["03", "Handle unauthorized claims on Activity.Error", claims, sources.scope03],
    ] as const
  ).map(([number, title, chart, sourceCode], index) => ({
    id: prefix + "-" + number,
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (index + 1),
    title: lesson.title + " · " + title,
    summary: lesson.summary,
    filename: prefix + ".ts",
    mode: "browser",
    chart,
    sourceCode,
  })),
}
