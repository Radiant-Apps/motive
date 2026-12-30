import { Effect, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import {
  initial,
  inspect,
  openComparison,
  preset,
  presets,
  type Comparison,
  type Field,
  type Review,
} from "./model.js"
import { styles } from "./styles.js"

type Inspector = SiteView<string>
type Projection = Exclude<ReturnType<typeof inspect>, string>

class ReviewCursor extends Schema.Class<ReviewCursor, { readonly brand: unique symbol }>("ReviewCursor")(
  {},
) {
  options: Review = initial
  view = inspect(initial)
  live?: ReturnType<Projection["acquire"]>

  change(command: string) {
    if (command === "acquire" && typeof this.view !== "string" && !this.live) {
      this.live = this.view.acquire()
      return
    }
    this.live?.release()
    delete this.live
    const o = this.options
    if (command === "reset") this.options = initial
    else if (command.startsWith("key:")) this.options = { ...o, key: command.slice(4) }
    else if (command === "classify") this.options = { ...o, classified: !o.classified }
    else if (command === "breaking" || command === "standard")
      this.options = { ...o, serviceClass: command }
    else if (command === "FailFast" || command === "Wait") this.options = { ...o, contention: command }
    else if (command === "plus") this.options = { ...o, permits: Math.min(3, o.permits + 1) }
    else if (command === "minus") this.options = { ...o, permits: Math.max(1, o.permits - 1) }
    else if (command === "zero") this.options = { ...o, permits: 0 }
    this.view = inspect(this.options)
  }
}

function control(h: Inspector, id: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .key(id === "release" ? "acquire" : id)
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
      "aria-label":
        id === "plus"
          ? "Increase permits"
          : id === "minus"
            ? "Decrease permits"
            : id.startsWith("key:")
              ? "Use " + id.slice(4)
              : undefined,
    })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}

function panel(h: Inspector, title: string, helper: string, value: unknown, highlight: readonly string[]) {
  return h.div.class("ri-panel").children(
    h.strong(title),
    h.code("Resource." + helper + "SchemaOf"),
    value
      ? h.pre.children(
          JSON.stringify(value, null, 2)
            .split("\n")
            .map((line) =>
              h.span
                .attr(
                  "data-mark",
                  highlight.some((name) => line.trimStart().startsWith('"' + name + '":'))
                    ? "true"
                    : undefined,
                )
                .children(line + "\n"),
            ),
        )
      : h.div.class("ri-wait").children("Waiting for provider ", h.code("acquire()")),
  )
}
const title = "What crosses the checkpoint?"
const ProjectionPanel = Html.component({
  name: "ManuscriptProjection",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: ReviewCursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new ReviewCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.change(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { options: o, view, live } }) {
    const invalid = typeof view === "string"
    const matches = invalid ? 0 : view.matches()
    const choices = (name: string, values: readonly string[], selected: string) =>
      h.div
        .class("ri-field")
        .attrs({ role: "group", "aria-label": name })
        .children(
          h.span(name),
          h.div
            .class("ri-switch")
            .children(values.map((value) => control(h, value, value, value === selected))),
        )
    return h.div
      .class("ri-lab")
      .attrs({ "data-explorable": "manuscript-projections", role: "group", "aria-label": title })
      .children(
        h.div.class("ri-head").children(h.h3(title), control(h, "reset", "Reset")),
        h.div.class("ri-tools").children(
          h.div.class("ri-field").children(
            h.label.attr("for", "manuscript-key").children("Manuscript key"),
            h.div.class("ri-key").children(
              h.input
                .attrs({
                  id: "manuscript-key",
                  type: "text",
                  autocomplete: "off",
                  spellcheck: "false",
                  "aria-invalid": invalid && view !== "PositivePermitsRequired" ? "true" : undefined,
                })
                .value(o.key)
                .on("input", ({ value }) => "key:" + value),
              control(h, "key:embargo-42", "42", o.key === "embargo-42"),
              control(h, "key:embargo-43", "43", o.key === "embargo-43"),
            ),
          ),
          h.div
            .class("ri-field")
            .attrs({ role: "group", "aria-label": "Permits" })
            .children(
              h.span("Permits"),
              h.div
                .class("ri-row")
                .children(
                  h.div
                    .class("ri-step")
                    .children(
                      control(h, "minus", "−", undefined, o.permits <= 1),
                      h.strong(String(o.permits)),
                      control(h, "plus", "+", undefined, o.permits >= 3),
                    ),
                  control(h, "zero", "Test 0", o.permits === 0),
                ),
            ),
          choices("Contention", ["FailFast", "Wait"], o.contention),
          h.div
            .class("ri-field")
            .children(
              h.span("Service class"),
              h.div
                .class("ri-row")
                .children(
                  control(h, "classify", "Classified", o.classified),
                  o.classified &&
                    h.div
                      .class("ri-switch")
                      .children(
                        ["breaking", "standard"].map((value) =>
                          control(h, value, value, o.serviceClass === value),
                        ),
                      ),
                ),
            ),
          h.div
            .class("ri-action")
            .children(
              control(h, live ? "release" : "acquire", live ? "Release" : "Acquire", undefined, invalid),
            ),
        ),
        h.div
          .class("ri-notice")
          .attrs({ role: "status", "data-error": String(invalid || matches > 0) })
          .children(
            invalid
              ? [
                  h.strong(view),
                  view === "PositivePermitsRequired"
                    ? "Increase permits to at least 1."
                    : view === "KeyTooLong"
                      ? "Use a shorter key."
                      : "Enter a non-empty key.",
                ]
              : [
                  h.strong(matches + (matches === 1 ? " sentinel match" : " sentinel matches")),
                  h.span(view.bytes + " bytes of durable input"),
                  h.span(
                    matches
                      ? "The key contains the sample body."
                      : live
                        ? "Body acquired · checkpoint unchanged"
                        : "Waiting for acquisition",
                  ),
                ],
          ),
        !invalid &&
          h.div
            .class("ri-panels")
            .children(
              panel(h, "Rule producer", "Producer", view.producer, ["_tag", "resource"]),
              panel(h, "Durable checkpoint", "Durable", view.durable, ["contention"]),
              panel(h, "Activity handler", "Handler", live?.handler, ["body"]),
            ),
      )
  },
})
export const projectionLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Change the claim, then acquire the manuscript. Only the handler receives its body.",
  render: (h, key) => ProjectionPanel(h, { key, props: {} }),
}

type Reading = Effect.Success<ReturnType<Effect.Success<typeof openComparison>>>
function editor(h: UI, which: "primary" | "source", config: Comparison, reading: Reading) {
  const ref = which === "source"
  const name = ref ? "references[0].source" : "primary"
  const field = config[which]
  const { key, keyId } = ref ? reading.b : reading.a
  function choices(label: string, values: readonly (number | string)[], current: number | string) {
    return h.div
      .class("ri-option")
      .attrs({ role: "group", "aria-label": name + " " + label })
      .children(
        h.span(label),
        h.div
          .class("ri-switch")
          .children(
            values.map((value) =>
              button(h, which + ":" + value, String(value), { pressed: current === value }),
            ),
          ),
      )
  }
  return h.div
    .class("ri-editor")
    .attrs({ role: "group", "aria-label": name })
    .children(
      h.strong(h.code(name)),
      choices("Slug", ["embargo-42", "embargo-99"], field.slug),
      choices("Revision", [3, 4], field.revision),
      choices("Permits", [1, 2], field.permits),
      choices("Contention", ["FailFast", "Wait"], field.contention),
      choices("Class", ["breaking", "standard"], field.serviceClass),
      h.div
        .class("ri-order")
        .children(h.span("JSON key"), ref && button(h, "swap", "Swap order", { pressed: config.reversed })),
      h.code(JSON.stringify(key)),
      h.span("Canonical keyId"),
      h.code.class("ri-id").children(keyId),
    )
}
function change(field: Field, value: string): Field {
  switch (value) {
    case "1":
    case "2":
      return { ...field, permits: Number(value) }
    case "3":
    case "4":
      return { ...field, revision: Number(value) }
    case "FailFast":
    case "Wait":
      return { ...field, contention: value }
    case "breaking":
    case "standard":
      return { ...field, serviceClass: value }
    default:
      return { ...field, slug: value }
  }
}
function draw(config: Comparison, reading: Reading, reference: boolean): Draw {
  const { a, b, claims, calls, handler, error } = reading
  const equal = a.keyId === b.keyId
  const status = error ?? (claims.length === 1 ? "Coalesced (1 grant)" : "2 separate grants")
  const selected = presets.find((name) => JSON.stringify(config) === JSON.stringify(preset(name)))
  const mismatch = (["permits", "contention", "serviceClass"] as const).filter(
    (k) => config.primary[k] !== config.source[k],
  )
  return (h) =>
    h.div.children(
      h.div
        .class("ri-presets")
        .attrs({ role: "group", "aria-label": "Claim presets" })
        .children(presets.map((name) => button(h, name, name, { pressed: selected === name }))),
      h.div
        .class("ri-editors")
        .children(editor(h, "primary", config, reading), editor(h, "source", config, reading)),
      h.div
        .class("ri-notice")
        .attrs({ role: "status", "data-error": String(!!error) })
        .children(
          h.span(equal ? "Equal keys" : "Distinct keys"),
          h.strong(status),
          error
            ? h.span(
                (error === "MultipleWaitingResourceClaims"
                  ? "Only one distinct claim can wait."
                  : "The fields disagree on " + mismatch.join(", ") + ".") +
                  " The previous " +
                  (claims.length === 1 ? "grant remains" : "two grants remain") +
                  " active.",
              )
            : h.span("Provider acquire() × " + calls),
        ),
      h.div.class("ri-results").children(
        h.div.children(
          h.strong(error ? "Last admitted member.claims" : "member.claims"),
          claims.map((c) =>
            h.dl.key(c.id).children(
              [
                ["id", c.id],
                ["path", JSON.stringify(c.path)],
                ["aliases", JSON.stringify(c.aliases ?? [])],
                ["permits", String(c.permits)],
                ["contention", c.contention],
                ["serviceClass", c.serviceClass],
              ].map(([label, value]) => h.div.children(h.dt(label), h.dd(h.code(value)))),
            ),
          ),
        ),
        h.div.children(
          h.strong(error ? "Last admitted handler input" : "Handler input"),
          h.div
            .class("ri-path")
            .attrs({ role: "group", "aria-label": "Handler field" })
            .children(
              button(h, "path-a", "primary", { pressed: !reference }),
              button(h, "path-b", "references[0].source", { pressed: reference }),
            ),
          h.pre(JSON.stringify(reference ? handler.references[0]!.source : handler.primary, null, 2)),
          h.span(
            handler.primary === handler.references[0]!.source
              ? "Both paths hold the same LiveRevision instance."
              : "Each path holds its own LiveRevision instance.",
          ),
        ),
      ),
    )
}
export const aliasLab = commandPanel(
  "manuscript-aliases",
  "Do these fields share a grant?",
  "Compare canonical keys, change a permit count, or ask two distinct claims to wait.",
  Effect.gen(function* () {
    const compare = yield* openComparison
    let config = preset(presets[0])
    let reading = yield* compare(config)
    let reference = false
    return Effect.fnUntraced(function* (action: string) {
      if (action === "path-a" || action === "path-b") reference = action === "path-b"
      else if (action !== "Start") {
        const [which, value] = action.split(":")
        if ((which === "source" || which === "primary") && value)
          config = { ...config, [which]: change(config[which], value) }
        else if (action === "swap") config = { ...config, reversed: !config.reversed }
        else config = preset(action)
        reading = yield* compare(config)
      }
      return draw(config, reading, reference)
    })
  }),
  { prefix: "ri", loading: "Comparing manuscript keys…" },
)
