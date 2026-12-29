import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import { ResourceRun, revision, scan, sentinel, submission } from "./crashSeam.js"
import { DirectRun } from "./directWrite.js"
import { seamStyles } from "./seamStyles.js"

const phases = ["Admitted", "Acquired", "Prepared", "Committed", "Published", "Acknowledged"] as const
const direct = ["Admitted", "Acquired", "Written", "Erased", "Committed", "Finished"] as const
const messages = [
  "Submit saved the claim and admitted one grant. The worker hasn’t opened the submission yet.",
  "The worker opened a local handle. Kill it to see what happens to the grant.",
  "The revision is private. SIGKILL leaves the attempt live. Cancel exits Appending and calls abandon.",
  "The output key is committed. A new worker must publish it even if this process dies.",
  "Publication let Done advance the head and acknowledge sub-a. Erasure is still due.",
  "The provider erased sub-a and finished grant cleanup. The next submission is untouched.",
]
const comparison = [
  "This service takes a lock without an expiry, writes directly and erases the input in a finalizer.",
  "The finalizer owns the lock. Kill this worker before it can unlock the submission.",
  "The service wrote rev-42 directly. Readers can see it before the thread saves the new head.",
  "The finalizer erased the original. Kill the process before the thread accepts the result.",
  "The state machine has now accepted the handler’s result and saved the head.",
  "This run completed. Try killing the process after the direct write or the early erasure.",
]
const views = ["Producer", "Durable", "Handler"] as const
type Lens = (typeof views)[number]
const modes = ["Resource", "Service"] as const
const steps = ["1", "2", "3", "4", "5", "6"] as const
const Action = Schema.Literals([
  ...modes,
  ...steps,
  ...views,
  "previous",
  "next",
  "power",
  "cancel",
  "reset",
  "json",
  "mode",
  "showProducer",
  "showDurable",
  "showHandler",
  "clear",
])
type Action = typeof Action.Type
type Run = ResourceRun | DirectRun

function at(mode: Run["mode"], phase: number) {
  const run = mode === "Resource" ? new ResourceRun() : new DirectRun()
  for (let i = 1; i < phase; i++) run.next()
  return run
}

// Each mounted page gets a new pair of stores, including on hydration.
class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("CrashSeamSession")({}) {
  run = at("Resource", 3)
  previous = ""
}

function shortcut({
  key,
  ctrl,
  alt,
  meta,
  composing,
}: {
  key: string
  ctrl: boolean
  alt: boolean
  meta: boolean
  composing: boolean
}): Action | undefined {
  if (ctrl || alt || meta || composing) return
  switch (key.toLowerCase()) {
    case "arrowleft":
      return "previous"
    case "arrowright":
      return "next"
    case "k":
      return "power"
    case "m":
      return "mode"
  }
}

function icon(h: SiteView<Action>, kind: "store" | "chip" | "power" | "restart") {
  const paths = {
    store: "M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0 M3 6v12a9 3.5 0 0 0 18 0V6 M3 12a9 3.5 0 0 0 18 0",
    chip: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
    power: "M12 2v10 M6.4 5.6a9 9 0 1 0 11.2 0",
    restart: "M4 10a8.5 8.5 0 1 1 1.2 7 M4 4v6h6",
  }
  return h.svg
    .attrs({
      viewBox: "0 0 24 24",
      width: "18",
      height: "18",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", paths[kind]))
}

function segment(h: SiteView<Action>, action: Lens | Run["mode"], label: string, selected: boolean) {
  const button = h.button
    .attrs({ type: "button", "data-action": action, "aria-pressed": selected ? "true" : "false" })
    .on("click", action)
  const preview =
    action === "Resource" || action === "Service"
      ? button
      : button.on("pointerenter", `show${action}` as const).on("pointerleave", "clear")
  return preview.children(selected && h.span.attr("aria-hidden", "true").children("✓"), label)
}

const projections = {
  Producer: [
    "Submission.acquire(state.submission)",
    "{ encryptedBlob: string }",
    "The rule creates a claim. The handler produces the material that prepare receives.",
  ],
  Durable: [
    '{ key: string, permits: number, contention: "FailFast" }',
    "string",
    "The checkpoint holds a claim and, after commit, a revision key. Done receives that key.",
  ],
  Handler: [
    "{ text: string }",
    "{ encryptedBlob: string }",
    "The handler reads private text and returns material. The provider stages those bytes.",
  ],
} as const

function lens(h: SiteView<Action>, selected: Lens, shown: Lens) {
  const [input, output, explanation] = projections[shown]
  const field = (name: string, type: string) =>
    h.div.children(
      h.code(name),
      h.span.attr("aria-hidden", "true").children("→"),
      h.code
        .class("ms-source")
        .key(shown + name)
        .children(
          tokenizeTypeScript(type)[0]!.map(({ kind, text }) =>
            h.span.attr("data-token", kind).children(text),
          ),
        ),
    )
  return h.div.class("cs-lens").children(
    h.div.class("cs-bar").children(
      h.h3("AppendMessage"),
      h.div
        .class("cs-track")
        .attrs({ role: "group", "aria-label": "Schema view" })
        .children(views.map((v) => segment(h, v, v, selected === v))),
    ),
    h.div
      .class("cs-types")
      .children(field("submission: Submission.Input", input), field("head: Transcript.Output", output)),
    h.div.class("cs-explain").children(h.code("Resource." + shown + "SchemaOf"), " · ", explanation),
  )
}

function fields(h: SiteView<Action>, rows: readonly { name: string; detail: string; unsafe?: boolean }[]) {
  return h.div
    .class("cs-rows")
    .children(
      rows.map(({ name, detail, unsafe }) =>
        h.div.attr("data-unsafe", unsafe ? "true" : undefined).children(h.code(name), h.span(detail)),
      ),
    )
}

// Scan the complete frame, but show only the decision and outstanding work.
function excerpt({ run: { snapshot, pendingPublications } }: Run) {
  const { seq, active, data, activities } = snapshot
  return JSON.stringify(
    {
      seq,
      active,
      data,
      activities: activities.map(({ status, input }) => ({ status, input })),
      pendingPublications: pendingPublications.map(({ key }) => ({ key })),
    },
    null,
    2,
  )
}

function drawer(h: SiteView<Action>, run: Run, open: boolean, prior: string) {
  const previous = prior ? new Set(prior.split("\n")) : undefined
  return h.div
    .class("cs-json")
    .attr("id", h.id("json"))
    .attr("hidden", open ? undefined : "")
    .children(
      open &&
        h.pre.attrs({ tabindex: "0", "aria-label": "Simulated checkpoint JSON" }).children(
          excerpt(run)
            .split("\n")
            .map((line) =>
              h.span
                .attr("data-changed", previous && !previous.has(line) ? "true" : undefined)
                .children(line + "\n"),
            ),
        ),
    )
}

function world(h: SiteView<Action>, run: Run, open: boolean, prior: string) {
  const resource = run.mode === "Resource"
  const count = scan(run.checkpoint)
  return h.div.class("cs-world").children(
    h.h3.children(icon(h, "store"), "Durable world"),
    h.div.class("cs-checkpoint").children(
      h.div.class("cs-label").children("Simulated checkpoint", h.code("#" + run.run.snapshot.seq)),
      fields(h, [
        { name: "state", detail: run.state },
        { name: "head", detail: run.head ?? "Unset" },
        {
          name: resource ? "grant" : "lock",
          detail: resource
            ? submission +
              " · " +
              (run.held ? run.input.permits + " permit held" : "Released") +
              " · order " +
              run.grantOrder
            : "External only",
        },
      ]),
      h.button
        .class("cs-scan")
        .attrs({
          type: "button",
          "data-action": "json",
          "aria-expanded": open ? "true" : "false",
          "aria-controls": h.id("json"),
        })
        .on("click", "json")
        .children(
          h.span(open ? "Hide JSON" : "View JSON"),
          h.span
            .attr("data-leak", String(count > 0))
            .children("“" + sentinel + "” · " + count + (count === 1 ? " match" : " matches")),
        ),
      drawer(h, run, open, prior),
    ),
    stores(h, run),
  )
}

function stores(h: SiteView<Action>, run: Run) {
  const resource = run.mode === "Resource"
  const hidden = resource && run.staged.size > 0
  const beforeCommit = !resource && !run.head
  const text = run.submissions.get(submission)
  return h.div.class("cs-stores").children(
    h.div.class("cs-store").children(
      h.div.class("cs-label").children(resource ? "Provider store" : "External store"),
      fields(h, [
        {
          name: submission,
          unsafe: beforeCommit && (run.held || !run.exists),
          detail: text ? (run.held && !resource ? "Locked" : "Stored") + ' ("' + text + '")' : "Erased",
        },
        {
          name: revision,
          detail: run.visible ? "Visible" : hidden ? "Staged · private" : "Absent",
          unsafe: beforeCommit && run.visible,
        },
        ...(run.submissions.has("sub-b") ? [{ name: "sub-b", detail: "Queued" }] : []),
      ]),
    ),
    h.div
      .class("cs-outbox")
      .children(
        h.div.class("cs-label").children("Durable outbox"),
        resource && run.duties.length
          ? h.div
              .class("cs-duties")
              .children(
                run.duties.map(({ provider, name, detail }) =>
                  h.div.children(h.code(provider), " · ", h.code(name), " " + detail),
                ),
              )
          : h.span(resource ? "No pending calls" : "No Resource calls"),
      ),
  )
}

function worker(h: SiteView<Action>, run: Run) {
  const resource = run.mode === "Resource"
  const key = resource && run.key
  const status = run.killed ? "Terminated" : run.cancelled && !resource ? "Blocked" : "Live"
  return h.div
    .class("cs-worker")
    .attr("data-status", status)
    .children(
      h.h3.children(icon(h, "chip"), "Volatile process memory"),
      h.div.class("cs-memory").children(
        h.div.class("cs-label").children("Process #" + run.process, h.span(status)),
        run.killed
          ? h.div.class("cs-cut").children(icon(h, "power"), "Memory cleared")
          : h.div
              .class("cs-value")
              .key(run.local ? "handle" : key ? "key" : "empty")
              .attr("data-open", String(!!run.local || !!key))
              .children(
                (run.local || key) &&
                  h.svg
                    .attrs({
                      viewBox: "0 0 56 46",
                      width: "56",
                      height: "46",
                      fill: "none",
                      stroke: "currentColor",
                      "stroke-width": "1.5",
                      "stroke-linejoin": "round",
                      "stroke-linecap": "round",
                      "aria-hidden": "true",
                    })
                    .children(
                      h.path
                        .attr("d", "M4 12 26 3l26 10v22L30 44 4 34z")
                        .attr("fill", "currentColor")
                        .attr("fill-opacity", ".09"),
                      h.path.attr("d", "M4 12 30 22l22-9M30 22v22M4 19l26 10 22-9M4 26l26 10 22-9"),
                      h.path.attr(
                        "d",
                        run.local
                          ? "m17 12 6-2.5m-2.5 4.3L31 9.5m-6 6.1 11-4.5"
                          : "M20 11a4 2 0 1 0 8 0 4 2 0 1 0-8 0m7.5 1 10 4m-3-1-3 1.3",
                      ),
                    ),
                run.local
                  ? [h.code('text: "' + run.local.text + '"'), h.span("Local handle #" + run.process)]
                  : key
                    ? [h.code('return "' + key + '"'), h.span("Prepared key · awaiting commit")]
                    : [
                        h.code(run.phase === 1 && !run.cancelled ? "No handle yet" : "No live value"),
                        h.span(
                          status === "Blocked"
                            ? run.held
                              ? "External lock still held"
                              : "Submission missing"
                            : run.cancelled && run.phase < 4
                              ? "Cancelled"
                              : run.phase === 1
                                ? "Waiting for acquisition"
                                : "Effect scope closed",
                        ),
                      ],
              ),
      ),
    )
}

function calls(h: SiteView<Action>, run: Run) {
  const processes = run.process === 1 ? [1] : [run.process - 1, run.process]
  return h.div.class("cs-calls").children(
    h.div
      .class("cs-label")
      .children(run.mode === "Resource" ? "Recent provider calls" : "Recent service calls"),
    processes.map((process) => {
      const rows = run.trace.filter((call) => call.process === process)
      return h.div
        .key(String(process))
        .children(
          rows.length
            ? h.div
                .class("cs-batch")
                .children(
                  rows.map(({ name, detail }) =>
                    h.div.children(h.span("P" + process), h.code(name), h.span(detail)),
                  ),
                )
            : h.span("No calls yet"),
          (process < run.process || run.killed) &&
            h.div.class("cs-divider").children("Process #" + process + " SIGKILL"),
        )
    }),
  )
}

export const CrashSeam = Html.component({
  name: "MotiveCrashSeam",
  props: Schema.Struct({}),
  model: Schema.Struct({
    session: Session,
    tick: Schema.Int,
    lens: Schema.Literals(views),
    preview: Schema.NullOr(Schema.Literals(views)),
    json: Schema.Boolean,
  }),
  message: Action,
  restore: false,
}).make({
  init: () => ({ session: new Session(), tick: 0, lens: "Durable" as const, preview: null, json: false }),
  head: () => [HtmlHead.style(seamStyles)],
  update: ({ model }, action) => {
    const { session } = model
    const { run } = session
    if (action === "Producer" || action === "Durable" || action === "Handler")
      return { ...model, lens: action, preview: null }
    if (
      action === "showProducer" ||
      action === "showDurable" ||
      action === "showHandler" ||
      action === "clear"
    )
      return { ...model, preview: views.find((v) => "show" + v === action) ?? null }
    if (action === "json") return { ...model, json: !model.json }
    session.previous = model.json ? excerpt(run) : ""
    if (action === "mode" || action === "Service" || action === "Resource") {
      const mode = action === "mode" ? (run.mode === "Resource" ? "Service" : "Resource") : action
      if (mode === run.mode) return model
      session.run = at(mode, run.phase)
      if (run.killed) session.run.power()
    } else if (action === "power") run.power()
    else if (action === "reset") session.run = at(run.mode, 1)
    else if (action === "cancel" && run.mode === "Resource") run.cancel()
    else if (!run.killed) {
      const target =
        action === "previous" ? run.phase - 1 : action === "next" ? run.phase + 1 : Number(action)
      if (target < 1 || target > 6 || (run.cancelled && action === "next")) return model
      if (target < run.phase || run.cancelled) session.run = at(run.mode, target)
      else for (let i = run.phase; i < target; i++) run.next()
    }
    return { ...model, tick: model.tick + 1, preview: null }
  },
  view(h, { session, lens: selected, preview, json: open }) {
    const { run } = session
    const { phase, killed, cancelled } = run
    const resource = run.mode === "Resource"
    const labels = resource ? phases : direct
    const exited = resource && cancelled && phase === 4
    const shown = preview ?? selected
    const notice = run.notice || (resource ? messages : comparison)[phase - 1]!
    const reply = run.run.trace.at(-1)
    return h.section
      .class("cs")
      .attrs({
        "aria-label": "Crash-Seam Workbench",
        "data-phase": String(phase),
        "data-mode": run.mode,
        "data-lens": resource ? shown : undefined,
        "data-killed": String(killed),
      })
      .on("keydown", shortcut, { preventDefault: true })
      .children(
        h.div.class("cs-top", "cs-bar").children(
          h.div
            .class("cs-track")
            .attrs({ role: "group", "aria-label": "Compare implementations" })
            .children(
              segment(h, "Resource", "Motive Resource", resource),
              segment(h, "Service", "Plain Effect Service", !resource),
            ),
          h.button
            .attrs({ type: "button", "data-action": "reset" })
            .on("click", "reset")
            .children(icon(h, "restart"), "Reset"),
        ),
        h.div
          .class("cs-rail")
          .attrs({ role: "group", "aria-label": "Activity stages" })
          .children(
            steps.map((action, i) =>
              h.button
                .attrs({
                  type: "button",
                  "data-action": action,
                  "aria-current": phase === i + 1 ? "step" : undefined,
                  "data-past": String(phase > i + 1),
                  "data-exited": exited && action === "4" ? "true" : undefined,
                  "data-blocked": !resource && cancelled && phase === i + 1 ? "true" : undefined,
                })
                .disabled(killed)
                .on("click", action)
                .children(
                  h.span(action),
                  resource && cancelled && i + 1 === phase ? (exited ? "Exited" : "Cancelled") : labels[i],
                ),
            ),
          ),
        h.div.class("cs-controls").children(
          h.button
            .attr("type", "button")
            .disabled(killed || phase === 1)
            .on("click", "previous")
            .children("← Back"),
          h.button
            .attr("type", "button")
            .disabled(killed || phase === 6 || cancelled)
            .on("click", "next")
            .children("Next →"),
          resource &&
            h.button
              .attrs({ type: "button", "data-action": "cancel" })
              .disabled(!run.canCancel)
              .on("click", "cancel")
              .children(phase === 4 ? "Exit Appending" : "Cancel"),
          h.button
            .attrs({ type: "button", "data-action": "power" })
            .disabled(run.finished)
            .on("click", "power")
            .children(icon(h, "power"), killed ? "Boot Process #" + (run.process + 1) : "SIGKILL"),
        ),
        h.div
          .class("cs-status")
          .attrs({
            role: "status",
            "aria-live": "polite",
            "data-warning": String(killed || cancelled || (!resource && !run.head && run.visible)),
          })
          .children(
            notice,
            reply?.op === "Published" &&
              reply.outcome === "Stale" &&
              h.strong.children(h.code(reply.op), " · ", reply.outcome),
          ),
        h.div
          .class("cs-worlds")
          .children(
            world(h, run, open, session.previous),
            h.div.class("cs-process").children(worker(h, run), calls(h, run)),
          ),
        resource
          ? lens(h, selected, shown)
          : h.div
              .class("cs-service")
              .children(
                h.h3("Write"),
                h.div
                  .class("cs-types")
                  .children(h.code("input: Schema.String"), h.code("success: Schema.String")),
                "This example relies on an external lock and a finalizer. A service can implement its own expiry, deduplication and recovery protocol.",
              ),
        h.div
          .class("cs-foot")
          .children(
            "Simulated process loss · In-memory stores",
            h.span("← → Step · K Kill/Boot · M Compare"),
          ),
      )
  },
})
