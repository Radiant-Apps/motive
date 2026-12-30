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
  project,
  type Comparison,
  type Field,
  type Review,
} from "./model.js"
import { styles } from "./styles.js"

type Inspector = SiteView<string>
type Projection = ReturnType<typeof project>

class ReviewCursor extends Schema.Class<ReviewCursor, { readonly brand: unique symbol }>("ReviewCursor")(
  {},
) {
  options: Review = initial
  view = project(initial)
  error?: string
  live?: ReturnType<Projection["acquire"]>

  change(command: string) {
    if (command === "acquire" && !this.error && !this.live) {
      this.live = this.view.acquire()
      return
    }
    const o = this.options
    if (command === "reset") this.options = initial
    else if (command.startsWith("key:")) this.options = { ...o, key: command.slice(4) }
    else if (command === "None") this.options = { ...o, classified: false }
    else if (command === "breaking" || command === "standard")
      this.options = { ...o, classified: true, serviceClass: command }
    else if (command === "FailFast" || command === "Wait") this.options = { ...o, contention: command }
    else if (command === "plus") this.options = { ...o, permits: Math.min(3, o.permits + 1) }
    else if (command === "minus") this.options = { ...o, permits: Math.max(0, o.permits - 1) }
    const next = inspect(this.options)
    if (typeof next === "string") {
      this.error = next
      return
    }
    this.live?.release()
    delete this.live
    delete this.error
    this.view = next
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
            .map((line) => {
              const text = line.trimStart()
              if (!highlight.some((name) => text.startsWith('"' + name + '":'))) {
                return h.span(line + "\n")
              }
              const indent = line.slice(0, line.length - text.length)
              return h.span.attr("data-mark", "true").children(indent, h.span(text), "\n")
            }),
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
  view(h, { cursor: { options: o, view, live, error } }) {
    const invalid = error !== undefined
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
                  "aria-invalid": invalid && error !== "PositivePermitsRequired" ? "true" : undefined,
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
                .class("ri-step")
                .children(
                  control(h, "minus", "−", undefined, o.permits === 0),
                  h.strong(String(o.permits)),
                  control(h, "plus", "+", undefined, o.permits >= 3),
                ),
            ),
          choices("Contention", ["FailFast", "Wait"], o.contention),
          choices(
            "Service class",
            ["None", "breaking", "standard"],
            o.classified ? o.serviceClass : "None",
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
                  h.strong(error),
                  h.span("Last valid projection"),
                  h.span(
                    error === "PositivePermitsRequired"
                      ? "Increase permits to at least 1."
                      : error === "KeyTooLong"
                        ? "Direct keyId check · shorten the key."
                        : "Direct keyId check · enter a key.",
                  ),
                ]
              : [
                  h.strong(matches ? "Body found in checkpoint" : "Body absent from checkpoint"),
                  h.span(view.bytes + " bytes of durable input"),
                  h.span(
                    matches
                      ? "The key contains the sample body."
                      : live
                        ? "Acquired · checkpoint unchanged"
                        : "Waiting for acquisition",
                  ),
                ],
          ),
        h.div
          .class("ri-panels")
          .attr("data-stale", String(invalid))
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
  function choices(label: string, values: readonly (number | string)[], property: keyof Field) {
    const current = field[property]
    const conflict =
      reading.error === "ResourceClaimConflict" && config.primary[property] !== config.source[property]
    const waiting = reading.error === "MultipleWaitingResourceClaims" && property === "contention"
    return h.div
      .class("ri-option")
      .attrs({
        role: "group",
        "aria-label": name + " " + label,
        "data-conflict": conflict ? "pair" : waiting ? "wait" : undefined,
      })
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
      choices("Slug", ["embargo-42", "embargo-99"], "slug"),
      choices("Revision", [3, 4], "revision"),
      choices("Permits", [1, 2], "permits"),
      choices("Contention", ["FailFast", "Wait"], "contention"),
      choices("Class", ["breaking", "standard"], "serviceClass"),
      h.div.class("ri-order").children(h.span("JSON key"), ref && button(h, "swap", "Swap order")),
      h.code(JSON.stringify(key)),
      h.span(ref ? "Canonical keyId" : "Canonical keyId · $ prefixes the JSON"),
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
    h.div.class("ri-comparison").children(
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
                ["id", c.id.slice(0, 8) + "…" + c.id.slice(-8)],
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
