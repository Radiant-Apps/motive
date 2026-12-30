import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { Limit } from "./documents.js"
import { admit, delegate, handbook, publicScope } from "./engine.js"
import { styles } from "./styles.js"

const Options = Schema.Struct({
  incoming: Schema.Literals(["Valid", "Dropped", "Malformed"]),
  path: Schema.String,
  permits: Schema.Int,
  tier: Limit.fields.tier,
  closed: Schema.Boolean,
})
type Options = typeof Options.Type
type UI = SiteView<Options>

function choices<K extends keyof Options>(
  h: UI,
  o: Options,
  label: string,
  field: K,
  values: readonly Options[K][],
) {
  return h.div
    .class(field === "path" ? "da-choice da-presets" : "da-choice")
    .attrs({ role: "group", "aria-label": label })
    .children(
      h.strong(label),
      h.div.children(
        values.map((value) => {
          const text = typeof value === "boolean" ? (value ? "Closed" : "Open") : String(value)
          return h.button
            .key(text)
            .attrs({
              type: "button",
              "aria-pressed": o[field] === value ? "true" : "false",
              "data-command": text,
            })
            .on("click", { ...o, [field]: value })
            .children(text)
        }),
      ),
    )
}

function controls(h: UI, o: Options, spawn: boolean) {
  const skipped = spawn && o.incoming !== "Valid"
  return h.fieldset
    .class("da-controls")
    .attrs({
      disabled: skipped ? "" : undefined,
      "aria-label": spawn ? "Middle → Reader" : "Reader’s claim",
    })
    .children(
      skipped && h.span.class("da-skipped").children("Skipped because Middle did not boot."),
      h.label.children(
        h.strong(spawn ? "Middle → Reader · prefix" : "Document path"),
        h.input
          .attrs({
            type: "text",
            name: spawn ? "prefix" : "path",
            autocomplete: "off",
            spellcheck: "false",
            maxlength: "160",
          })
          .value(o.path)
          .on("input", ({ value }) => ({ ...o, path: value })),
      ),
      choices(
        h,
        o,
        spawn ? "Prefixes" : "Documents",
        "path",
        spawn
          ? [publicScope.prefix, "acme/public/faq/", "acme/", "other/"]
          : [handbook.path, "acme/payroll.md", "other/readme.md"],
      ),
      h.div
        .class("da-options")
        .children(
          choices(h, o, spawn ? "Max permits" : "Permits", "permits", spawn ? [1, 2, 3] : [1, 2]),
          choices(h, o, spawn ? "Tier" : "Service class", "tier", ["normal", "urgent"]),
          !spawn && choices(h, o, "Provider", "closed", [false, true]),
        ),
    )
}

function checks(h: UI, name: string, tests: string[], values: readonly boolean[] | undefined) {
  return h.div
    .class("da-checks")
    .children(
      h.strong(name),
      h.dl.children(
        tests.map((test, i) =>
          h.div
            .key(test)
            .children(
              h.dt(
                h.code.children(
                  test.split(/(?<=[.(])/u).flatMap((part, index) => (index ? [h.wbr, part] : [part])),
                ),
              ),
              h.dd
                .attr("data-pass", values && String(values[i]))
                .children(!values ? "Skipped" : values[i] ? "✓ Pass" : "× Fail"),
            ),
        ),
      ),
    )
}
function outcome(h: UI, ok: boolean, result: string, detail: string) {
  return h.div
    .class("da-outcome")
    .attrs({ role: "status", "data-pass": String(ok) })
    .children(h.strong((ok ? "✓ " : "× ") + result), h.span(detail))
}

function describe(scope: Limit) {
  return `{ prefix: ${JSON.stringify(scope.prefix)}, max: ${scope.max}, tier: "${scope.tier}" }`
}

function delegation(h: UI, o: Options) {
  const run = delegate({ prefix: o.path, max: o.permits, tier: o.tier }, o.incoming)
  const missing = run.law === "ChildInputMustBeAttenuated"
  return [
    choices(h, o, "Owner → Middle", "incoming", ["Valid", "Dropped", "Malformed"]),
    h.div
      .class("da-chain")
      .children(
        h.div.children(h.strong("Owner"), h.code("DocumentStore")),
        h.div.children(
          h.strong("Middle"),
          h.code(
            Schema.is(Limit)(run.incoming)
              ? describe(run.incoming)
              : run.incoming
                ? "{} fails the Limit schema"
                : "Missing scope",
          ),
        ),
        h.div.children(h.strong("Reader"), h.code(run.scope ? describe(run.scope) : "Not created")),
      ),
    controls(h, o, true),
    checks(
      h,
      "narrows({ parent, child })",
      [
        "child.prefix.startsWith(parent.prefix)",
        "child.max <= parent.max",
        "Classes.isNoHigherThan(child.tier, parent.tier)",
      ],
      run.checks,
    ),
    outcome(
      h,
      !run.law,
      run.law ? "StepDefect · " + run.law : "Accepted",
      missing
        ? "Owner → Middle failed before Middle entered its initial state."
        : run.law
          ? "Middle → Reader failed. Motive rolled back Middle’s entry step."
          : "Middle → Reader passed. Reader’s scope is pinned at birth.",
    ),
  ]
}

function admission(h: UI, o: Options) {
  const run = admit({ path: o.path, permits: o.permits, serviceClass: o.tier }, o.closed)
  const error = typeof run.payload === "object" ? run.payload : undefined
  return [
    h.div.class("da-scope").children(h.strong("Reader’s scope"), h.code(describe(run.scope))),
    controls(h, o, false),
    checks(
      h,
      "allows({ scope, claim })",
      [
        "claim.key.startsWith(scope.prefix)",
        "claim.permits <= scope.max",
        "Classes.isNoHigherThan(claim.serviceClass, scope.tier)",
      ],
      run.checks,
    ),
    h.dl
      .class("da-facts")
      .children(
        h.div.children(h.dt("Ledger entries at admission"), h.dd(String(run.entries))),
        h.div.children(h.dt("acquire hook called"), h.dd(run.calls.length ? "Yes" : "No")),
        h.div.children(h.dt("Reader status"), h.dd(run.status)),
      ),
    outcome(
      h,
      !error,
      run.channel + (error ? " · " + error.reason : ""),
      JSON.stringify(run.payload, null, 2),
    ),
  ]
}

function lab(spawn: boolean, title: string, outcome: string): Explorable {
  const id = spawn ? "delegation" : "admission"
  const Panel = Html.component({
    name: "ResourceAuthority-" + id,
    props: Schema.Struct({}),
    model: Options,
    message: Options,
    restore: false,
  }).make({
    init: () => ({
      incoming: "Valid",
      path: spawn ? publicScope.prefix : handbook.path,
      permits: 1,
      tier: "normal",
      closed: false,
    }),
    head: () => (spawn ? [HtmlHead.style(styles)] : []),
    update: (_, message) => message,
    view: (h, o) =>
      h.section
        .class("da-lab")
        .attrs({ "aria-label": title, "data-explorable": id })
        .children(h.h4(title), spawn ? delegation(h, o) : admission(h, o)),
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const delegationLab = lab(
  true,
  "What can Middle give Reader?",
  "Try giving Reader urgent service, then drop the scope on Owner → Middle. Only the first attempt reaches narrows.",
)
export const admissionLab = lab(
  false,
  "What does Read.Error receive?",
  "Close the provider and switch from the handbook to payroll. Unauthorized takes precedence over Closed.",
)
