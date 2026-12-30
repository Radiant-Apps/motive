import { Effect, Schema } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { assemble, positions } from "./assembly.js"
import { eventNames, presets, replay } from "./runtime.js"
import { styles } from "./styles.js"

const scenarios = ["Body", "Browsing", "Cold"] as const
const Scenario = Schema.Literals(scenarios)
const Event = Schema.Literals(eventNames)
const Message = Schema.Union([
  Schema.TaggedStruct("Preset", { name: Scenario }),
  Schema.TaggedStruct("Seek", { index: Schema.Int }),
  Schema.TaggedStruct("Send", { tag: Event }),
])
type UI = SiteView<typeof Message.Type>
type Reading = ReturnType<typeof replay>
type Row = Reading["ordinary"]["active"][number]

function fields(h: UI, row: Row) {
  return row.fields.map(([key, value]) =>
    h.span.class("sh-field").children(key, " ", h.b(JSON.stringify(value))),
  )
}

function cell(h: UI, reading: Reading, side: "ordinary" | "shallow", depth: number, resumed: boolean) {
  const { paused, restored, exited } = reading
  const shallow = side === "shallow"
  const row = paused ? exited?.[side][depth] : reading[side].active[depth]
  function source() {
    if (paused) return "Exited"
    if (!resumed) return "Active"
    if (!shallow) return depth === 0 ? "Reset to default" : "Initial child"
    if (!restored) return "Fallback"
    return depth < restored.length ? "Restored" : "Fresh entry"
  }
  const origin = source()
  const previous = exited?.shallow[depth]
  const lost =
    shallow && resumed && row?.name === "Title" && previous?.name === "Body"
      ? previous.fields.find(([key]) => key === "bodyText")?.[1]
      : undefined
  return h.td
    .attr("data-origin", row ? origin : undefined)
    .children(
      row
        ? [
            h.div.class("sh-state").children(h.strong(row.name), h.span(origin)),
            ...fields(h, row),
            !!lost && h.span.class("sh-field", "sh-loss").children("Lost ", h.s(JSON.stringify(lost))),
          ]
        : h.span.class("sh-empty").children("Inactive"),
    )
}

function comparison(h: UI, reading: Reading, resumed: boolean) {
  const { paused, saved, restored, exited } = reading
  const names = ["Owner", "Direct child", "Inside Editing"]
  const leaf = exited?.shallow[2]
  function verdict() {
    if (paused) {
      if (!saved) return "No previous exit. Resume will follow the fallback to Browsing."
      return leaf
        ? "Both editors left Workspace. What will reopen when you resume?"
        : "Browsing was active at exit."
    }
    if (!restored) return "Last Resume used the fallback to Browsing. Recent was empty."
    if (resumed && leaf?.name === "Body")
      return "Editing reopened in Title. Open Body again and the text is empty."
    return "Last Resume restored " + restored.map((row) => row.name).join(" and ") + "."
  }
  return h.div.attr("role", "status").children(
    h.table
      .class("sh-comparison")
      .attr("aria-label", "Editor states by depth")
      .children(
        h.thead(
          h.tr(
            h.th.attr("scope", "col").children("Depth"),
            h.th.attr("scope", "col").children("Ordinary", h.span(" → Workspace")),
            h.th.attr("scope", "col").children("Shallow", h.span(" → Recent")),
          ),
        ),
        h.tbody(
          names.map((name, i) =>
            h.tr.children(
              h.th
                .attr("scope", "row")
                .children(
                  i === 2 && h.b.class("sh-cutoff").children("Shallow cutoff"),
                  h.b("Depth " + (i + 1)),
                  " ",
                  h.span(name),
                ),
              cell(h, reading, "ordinary", i, resumed),
              cell(h, reading, "shallow", i, resumed),
            ),
          ),
        ),
      ),
    h.div
      .class("sh-pocket")
      .children(
        h.div.children(
          h.strong("Recent bookmark"),
          saved ? h.b(saved.map((row) => row.name).join(" → ")) : h.span("Empty"),
        ),
        h.div(verdict()),
      ),
  )
}

function preset(name: typeof Scenario.Type) {
  return { name, tape: presets[name], cursor: presets[name].length - 1 }
}
// Keep the in-article shortcut a real fragment link even before hydration.
const ColdStart = Mount.make("ShallowColdStart", { args: {} }, (node: HTMLElement) =>
  Effect.callback<never>(() => {
    const link = node.closest("article")?.querySelector('a[href="#cold-start"]')
    const select = () => node.querySelector<HTMLButtonElement>("#cold-start")?.click()
    link?.addEventListener("click", select)
    return Effect.sync(() => link?.removeEventListener("click", select))
  }),
)
const comparatorTitle = "Resume the same editor with and without shallow history"
const Comparator = Html.component({
  name: "ShallowComparator",
  props: Schema.Struct({}),
  model: Schema.Struct({ name: Scenario, tape: Schema.Array(Event), cursor: Schema.Int }),
  message: Message,
  restore: false,
}).make({
  init: () => preset("Body"),
  update: ({ model }, action) => {
    if (action._tag === "Preset") return preset(action.name)
    if (action._tag === "Seek") return { ...model, cursor: action.index }
    const { cursor, tape } = model
    return {
      ...model,
      cursor: cursor + 1,
      tape: tape[cursor] === action.tag ? tape : [...tape.slice(0, cursor), action.tag],
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { name, tape, cursor }) {
    const reading = replay(tape, cursor)
    const { paused, ordinary, shallow } = reading
    const toggle = paused ? "Resume" : "Pause"
    const edits = eventNames.filter((tag) => tag !== "Resume" && tag !== "Pause")
    const current = tape[cursor - 1] ?? "Birth"
    return h.div
      .class("sh-lab")
      .onMount(ColdStart({}))
      .attrs({ "data-explorable": "shallow-comparator", role: "group", "aria-label": comparatorTitle })
      .children(
        h.div.class("sh-bar").children(
          h.div
            .class("sh-choices")
            .attrs({ role: "group", "aria-label": "Starting point" })
            .children(
              scenarios.map((value) =>
                h.button
                  .attrs({
                    type: "button",
                    id: value === "Cold" ? "cold-start" : undefined,
                    "aria-pressed": name === value ? "true" : "false",
                  })
                  .on("click", { _tag: "Preset", name: value })
                  .children(value === "Cold" ? "Cold start" : "Paused in " + value),
              ),
            ),
          h.button
            .class("sh-primary")
            .attr("type", "button")
            .on("click", { _tag: "Send", tag: toggle })
            .children(toggle + " both"),
        ),
        h.div
          .class("sh-now")
          .children(
            h.strong(paused ? "Both paused" : "Both in Workspace"),
            h.span(
              current +
                " · " +
                (ordinary.seq === shallow.seq
                  ? "#" + ordinary.seq
                  : "Ordinary #" + ordinary.seq + " · Shallow #" + shallow.seq),
            ),
          ),
        comparison(h, reading, current === "Resume"),
        h.div.class("sh-controls").children(
          h.strong("Replay an edit"),
          h.div
            .class("sh-tape")
            .attrs({ role: "group", "aria-label": "Shared edit tape" })
            .children(
              ["Birth", ...tape].map((event, index) =>
                h.button
                  .key(String(index))
                  .attrs({ type: "button", "aria-current": cursor === index ? "step" : undefined })
                  .on("click", { _tag: "Seek", index })
                  .children(h.span(String(index + 1)), event),
              ),
            ),
          h.strong("Send to both"),
          h.div.class("sh-events").children(
            edits.map((tag) => {
              const left = ordinary.enabled.includes(tag)
              const right = shallow.enabled.includes(tag)
              const target = left ? (right ? "Both" : "Ordinary only") : right ? "Shallow only" : "Inactive"
              return h.button
                .key(tag)
                .attr("data-event", tag)
                .disabled(!left && !right)
                .attr("type", "button")
                .on("click", { _tag: "Send", tag })
                .children(tag, h.span(target))
            }),
          ),
          h.div
            .class("sh-hint")
            .children(
              "Each editor runs the rules active in its current state. A different edit replaces the rest of the tape.",
            ),
        ),
      )
  },
})

const explanations = {
  Title: "Editing starts in Title. A shallow bookmark leaves Title to construct its own fields.",
  Body: "Editing starts in Title. Only EditBody enters Body, and that rule supplies its id.",
  Editing: "BeginEditing supplies the id. Recent saves it with Editing, a direct child of Workspace.",
  Browsing: "The first Resume has no saved fields. The fallback has to supply the id for Browsing.",
}
const probeTitle = "Put a required field on one state"
const Probe = Html.component({
  name: "HistoryAssembly",
  props: Schema.Struct({}),
  model: Schema.Struct({ position: Schema.Literals(positions), fix: Schema.Boolean }),
  message: Schema.Literals([...positions, "Fix"] as const),
  restore: false,
}).make({
  init: () => ({ position: "Title" as const, fix: false }),
  update: ({ model }, action) =>
    action === "Fix" ? { ...model, fix: !model.fix } : { position: action, fix: false },
  view(h, { position, fix }) {
    const failure = assemble(position, fix)
    const context = failure
      ? Schema.decodeUnknownSync(
          Schema.Array(Schema.Struct({ path: Schema.String, detail: Schema.String })),
        )(failure.context)
      : undefined
    const remedy =
      position === "Title"
        ? "Use deep history"
        : position === "Browsing"
          ? "Supply a fallback producer"
          : undefined
    const kind = position === "Editing" ? "Compound" : "Atomic"
    const children = position === "Editing" ? "\n  static states = States.make(() => [Title, Body])\n" : ""
    const history = position === "Title" && fix ? "DeepHistory" : "ShallowHistory"
    const producer = position === "Browsing" && fix ? ', () => ({ id: "home" })' : ""
    const statement = h.div
      .class("sh-declaration")
      .children(
        "class " + position + " extends State." + kind + "<" + position + '>()("' + position + '", { ',
        h.b("id: Schema.String"),
        " }) {" + children + "}\n\n",
        "class Recent extends State." + history + '()("Recent") {\n',
        "  static default = HistoryDefault.make(this, () => Browsing" + producer + ")\n}",
      )
    const result = h.div
      .class("sh-result")
      .attrs({ role: "status", "data-pass": failure ? "false" : "true" })
      .children(
        h.strong(failure ? "Assembly rejected" : "Assembled cleanly"),
        !!failure && h.div.class("sh-law").children(failure._tag),
        context?.map((issue) => h.div.class("sh-path").children(issue.path, " → ", issue.detail)),
        h.div(
          fix
            ? position === "Title"
              ? "Deep history saves Title when it is active, including its id."
              : "The producer supplies the missing id on first entry."
            : explanations[position],
        ),
      )
    return h.div
      .class("sh-lab", "sh-probe")
      .attrs({ role: "group", "aria-label": probeTitle, "data-explorable": "history-assembly" })
      .children(
        h.strong("Put a required field with no constructor default on"),
        h.div.class("sh-choices").children(
          positions.map((value) =>
            h.button
              .attrs({ type: "button", "aria-pressed": position === value ? "true" : "false" })
              .on("click", value)
              .children(value),
          ),
        ),
        statement,
        result,
        !!remedy &&
          h.button
            .attrs({ type: "button", "aria-pressed": fix ? "true" : "false" })
            .on("click", "Fix")
            .children(remedy),
      )
  },
})

export const comparator: Explorable = {
  _tag: "Explorable",
  title: comparatorTitle,
  outcome:
    "Ordinary entry opens Browsing with Personal. Recent restores Workspace and Editing with Newsroom and Night ferry, then enters Title fresh.",
  render: (h, key) => Comparator(h, { key, props: {} }),
}
export const probe: Explorable = {
  _tag: "Explorable",
  title: probeTitle,
  outcome:
    "A required id on Title fails ShallowHistoryRequiresDefault. Browsing needs a fallback producer. Editing and Body assemble cleanly.",
  render: (h, key) => Probe(h, { key, props: {} }),
}
