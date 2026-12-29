import type { Incident } from "@radiantops/motive"
import { Cause } from "effect"
import { FontMissing, type Scenario, type Escalation } from "./childDefect/charts.js"
import { instrument, type PreviousRun, type UI } from "./childDefect/session.js"

const mono = (h: UI, value: string) => h.span.class("cd-mono").children(value)
const field = (h: UI, label: string, value: string) =>
  h.div.class("cd-field").children(h.span(label), mono(h, value))
function identity(h: UI, value: string) {
  return h.span
    .class("cd-id")
    .attrs({ title: value, "aria-label": value })
    .children(value.length > 18 ? value.slice(0, 12) + "…" + value.slice(-4) : value)
}
function incident(
  h: UI,
  record: Pick<Incident.Record, "target" | "origin" | "ancestry" | "seq" | "incidentId">,
  previous: PreviousRun = null,
) {
  return h.div
    .class("cd-record")
    .children(
      field(h, "incidentId", record.incidentId),
      previous &&
        h.div
          .class("cd-previous")
          .children(
            "Last run (" + previous.label + "): ",
            identity(h, previous.incidentId),
            " (new ID minted)",
          ),
      h.div
        .class("cd-row")
        .children(mono(h, 'origin: "' + record.origin + '"'), mono(h, "seq: " + record.seq)),
      h.div
        .class("cd-row")
        .children("target", mono(h, record.target.chartName), identity(h, record.target.instanceId)),
      field(h, "ancestry", record.ancestry.map((a) => a.chartName).join(" → ")),
    )
}
function arrow(h: UI, site: string, up: boolean) {
  return h.div
    .class("cd-edge")
    .attr("data-up", String(up))
    .children(
      h.svg.attrs({ viewBox: "0 0 20 36", width: "20", height: "36", "aria-hidden": "true" }).children(
        h.path.attrs({
          d: up ? "M10 36V2M4 9l6-7 6 7" : "M10 0v34M4 27l6 7 6-7",
          stroke: "currentColor",
          "stroke-width": up ? "2" : "1.5",
          fill: "none",
        }),
      ),
      mono(h, up ? site + ".Defect" : "spawn(" + site + ")"),
    )
}

const tiers = [
  ["root", "Workspace", "Root", "Working", "Publisher"],
  ["middle", "Publication", "Middle", "Publishing", "Renderer"],
  ["worker", "RenderJob", "Worker", "Rendering", "RenderEdition"],
] as const
function stack(h: UI, run?: Escalation) {
  return h.div.class("cd-stack").children(
    tiers.map(([key, name, tier, initial, site]) => {
      const frame = run?.[key]
      const caught = run?.caught?.incident.target.chartName === name
      const escalated = frame?._tag === "Escalated"
      const parked = key === "root" && run?.fence
      const child = key === "root" ? run?.middle : run?.worker
      const status = frame?._tag ?? "Running"
      const state = frame?.configuration.at(-1) ?? initial
      const row = key === "worker" ? frame?.activities[0] : frame?.children[0]
      const work = !frame
        ? "Running"
        : row
          ? row.status + (row.exit ? " (" + child?._tag + ")" : "")
          : key === "worker"
            ? "0 active (cleared)"
            : "Removed on exit"
      return h.div.key(key).children(
        h.div
          .class("cd-node")
          .attrs({
            "data-tier": key,
            "data-status": parked ? "Parked" : status,
            "data-caught": String(caught),
          })
          .children(
            h.div
              .class("cd-row")
              .children(
                h.strong(name),
                h.span.class("cd-tier").children(tier),
                h.span
                  .class("cd-status")
                  .children(parked ? "Parked overlay (seq " + parked.seq + ")" : status),
              ),
            h.div
              .class("cd-row")
              .children(
                mono(h, state),
                mono(h, "seq " + (frame?.seq ?? 1)),
                frame && identity(h, frame.instanceId),
              ),
            h.div.class("cd-work").children(site + ": " + work),
            escalated &&
              h.div
                .class("cd-caption")
                .children("Retained configuration: " + state + " · Child never parks"),
            caught && h.div.class("cd-catch").children("Caught here"),
          ),
        key !== "worker" && arrow(h, site, child?._tag === "Escalated"),
      )
    }),
  )
}
function describe(value: unknown) {
  return value instanceof FontMissing ? 'FontMissing { font: "' + value.font + '" }' : String(value)
}
function reasons(cause: Cause.Cause<unknown>) {
  return cause.reasons
    .map((r) =>
      Cause.isFailReason(r)
        ? "Fail: " + describe(r.error)
        : Cause.isDieReason(r)
          ? "Die: " + describe(r.defect)
          : "Interrupt",
    )
    .join("\n")
}
const prompt = (h: UI) =>
  h.span
    .class("cd-prompt")
    .children("Trigger a failure above to inspect the minted Incident.Record and committed snapshots.")

function report(h: UI, run: Escalation | undefined, previous: PreviousRun, redact: boolean) {
  const caught = run?.caught
  const parked = run?.parked[0]
  const record = caught?.incident ?? parked
  const rule =
    record?.target.chartName === "Workspace"
      ? "Publisher"
      : record?.target.chartName === "Publication"
        ? "Renderer"
        : "RenderEdition"
  return h.div
    .class("cd-report")
    .attrs({ role: "status", "aria-atomic": "true" })
    .children(
      !record &&
        h.div.class("cd-ready").children(
          h.strong(run ? "Ready" : "Starting…"),
          run && prompt(h),
          tiers.map(([key, name]) =>
            h.div.class("cd-row").children(name, mono(h, "seq " + (run?.[key].seq ?? 1))),
          ),
        ),
      record &&
        h.div
          .class("cd-result")
          .attr("data-parked", String(!!parked))
          .children(
            h.strong(parked ? "Root parked" : "Caught by " + record.target.chartName),
            mono(h, parked ? run?.fence?.error + " on snapshot/send" : "on(" + rule + ".Defect)"),
          ),
      h.div.class("cd-count").children('ops.listParked("Workspace"): ' + (run?.parked.length ?? 0)),
      record && incident(h, record, previous),
      caught &&
        h.div
          .class("cd-compare")
          .children(
            field(h, "event.defect (Cause.squash)", describe(caught.defect)),
            field(h, "event.incident.cause", reasons(caught.incident.cause)),
            Cause.hasFails(caught.incident.cause) &&
              h.div
                .class("cd-note")
                .children(
                  "Cause.squash returned the modeled Fail even though the Die routed this to .Defect",
                ),
            h.label.children(
              h.input
                .attrs({ type: "checkbox", "data-command": "redact" })
                .checked(redact)
                .on("change", "redact"),
              h.span("Show Incident.redact(event.incident)"),
            ),
            redact &&
              field(h, "Incident.redact(event.incident).cause", JSON.stringify(caught.redacted.cause)),
            redact &&
              caught.redacted.messageId &&
              field(h, "Redacted messageId", caught.redacted.messageId),
          ),
      parked && field(h, "Engine.Incident · redacted cause", JSON.stringify(parked.cause)),
    )
}
export const escalation = instrument({
  id: "escalation",
  title: "Watch a defect climb Workspace → Publication → RenderJob",
  outcome:
    "Runs a real Workspace → Publication → RenderJob tree on StatechartEngine.layerMemory with live snapshots for all three charts. Toggling supervision between Worker, Middle, Root, and Nobody shows per-hop incidentId, origin (Activity vs. Child), shrinking ancestry, Escalated terminal child snapshots, root parking at seq 1, and Cause.squash vs. full Cause on a mixed Fail + Die failure.",
  options: {
    worker: "Catch at Worker",
    middle: "Catch at Middle",
    root: "Catch at Root",
    nobody: "Nobody catches (park Root)",
  },
  draw(h, run, previous, redact) {
    return h.div.class("cd-body").children(stack(h, run), report(h, run, previous, redact))
  },
})

const rules = {
  local: { owner: "Compiling", listener: "on(State.defect(Compiling))" },
  exact: { owner: "Compiling", listener: "on(Compiler.Defect)" },
  inner: { owner: "Build", listener: "on(State.defect(Build))" },
  outer: { owner: "Active", listener: "on(State.defect(Active))" },
}
const layouts: Record<Scenario, readonly (keyof typeof rules)[]> = {
  order: ["local", "exact", "outer"],
  guard: ["exact", "inner", "outer"],
  inner: ["inner", "outer"],
  parallel: ["exact", "outer"],
}
const why = {
  order: "Exact beats scope on the same state, regardless of written order.",
  guard: "The exact guard returned false, so Build caught the defect.",
  inner: "The inner scope beats the outer scope on Active.",
  parallel: "Compiling handled the defect targetlessly, so Audit did not also fire the fallback on Active.",
}
function hierarchy(h: UI, winner: keyof typeof rules | undefined) {
  const node = (name: string) =>
    h.span
      .class("cd-scope")
      .children(
        name,
        winner && rules[winner].owner === name && h.strong.class("cd-catch").children("Caught here"),
      )
  return h.div
    .class("cd-hierarchy")
    .children(
      h.strong("Pipeline"),
      h.div
        .class("cd-branch")
        .children(
          node("Active"),
          h.div
            .class("cd-regions")
            .children(
              h.div(
                node("Build"),
                h.div.class("cd-branch").children(node("Compiling"), mono(h, "spawn(Compiler)")),
              ),
              h.div("Audit"),
            ),
        ),
    )
}
export const precedence = instrument({
  id: "precedence",
  title: "Exact Compiler.Defect vs. State.defect(scope) precedence",
  outcome:
    "Runs real Pipeline → Compiler machines on StatechartEngine.layerMemory across four rule layouts: same-state exact Compiler.Defect beats State.defect(Compiling) even when written second; a false guard on Compiler.Defect falls through to inner State.defect(Build); inner scope beats outer State.defect(Active); and a Parallel peer region walking up to Active does not double-fire State.defect(Active) when Compiling catches the defect.",
  options: {
    order: "Scope written above Exact",
    guard: "Guarded Exact (false) + Inner Scope",
    inner: "Inner Scope vs. Outer Scope",
    parallel: "Parallel Peer Check",
  },
  draw(h, run, scenario) {
    const winner = run?.winner
    const parent = run?.parent
    const compiler = run?.compiler
    return h.div.class("cd-body").children(
      h.div.class("cd-lab").children(
        hierarchy(h, winner),
        h.div.class("cd-rules").children(
          layouts[scenario].map((key) =>
            h.div
              .key(key)
              .attr("data-rule", winner ? (winner === key ? "winner" : "bypassed") : "ready")
              .children(
                h.span.class("cd-owner").children(rules[key].owner),
                h.span(
                  rules[key].listener +
                    (key === "exact" && scenario === "guard" ? ".when(() => false)" : ""),
                ),
              ),
          ),
        ),
      ),
      h.div
        .class("cd-report")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(
          field(
            h,
            "Compiler (child)",
            (compiler?._tag ?? "Running") +
              " · " +
              (compiler?.configuration.at(-1) ?? "Rendering") +
              " · seq " +
              (compiler?.seq ?? 1),
          ),
          field(
            h,
            "Pipeline (parent)",
            "Pipeline → " + (parent?.configuration[1] ?? "Active") + " · seq " + (parent?.seq ?? 1),
          ),
          !winner && prompt(h),
          scenario === "parallel" &&
            mono(h, "exactHits: " + (run?.exactHits ?? 0) + ", scopeHits: " + (run?.scopeHits ?? 0)),
          winner &&
            h.div
              .class("cd-result")
              .children(h.strong("Winning rule"), mono(h, rules[winner].listener), h.span(why[scenario])),
          run?.incident && incident(h, run.incident),
        ),
    )
  },
})
