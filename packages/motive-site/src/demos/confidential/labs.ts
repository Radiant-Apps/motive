import { Effect } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { requirements, runCounter, scenarios, unmounted, type Report, type Scenario } from "./engine.js"
import { styles } from "./styles.js"

function results(h: UI, report: Report, probe: boolean) {
  const rows = [...report.native, ...(probe ? [report.logs] : []), ...report.scans]
  const hits = rows.filter((row) => row.matches > 0)
  return h.div.class("cf-result").children(
    h.div
      .class("cf-summary")
      .attr("role", "status")
      .children(
        h.strong(report.outcome),
        h.span(
          hits.length
            ? "Found in " + hits.map((row) => row.label).join(", ")
            : "No matches in the scanned data",
        ),
      ),
    h.div.class("cf-columns").children(
      h.div
        .class("cf-memory")
        .children(
          h.strong("In this process"),
          h.dl(report.trace.map(([step, detail]) => h.div(h.dt(step), h.dd(detail)))),
          report.outcome === "Root parked" &&
            h.p("The root parked before committing an outcome. Only the start row is available."),
          probe &&
            h.p(
              "The logger here captures messages and error text. It skips stacks, which can repeat the message.",
            ),
        ),
      h.div.class("cf-scan").children(
        h.strong("Sentinel matches"),
        rows.map(({ label, data, matches }) =>
          h.details
            .key(label)
            .attrs({ "data-surface": label, "data-matches": String(matches) })
            .children(
              h.summary(h.span(label), h.b(matches + (matches === 1 ? " match" : " matches"))),
              h.code(data),
            ),
        ),
      ),
    ),
  )
}

function choices(h: UI, name: string, buttons: readonly [string, string][], value: string) {
  return h.div
    .class("cf-choices")
    .attrs({ role: "group", "aria-label": name })
    .children(buttons.map(([id, label]) => button(h, id, label, { pressed: value === id })))
}

export const sentinelLab = commandPanel(
  "draft-scan",
  "Where did the draft go?",
  "Compare a saved copy of the text with a claim for the same draft.",
  Effect.sync(() => {
    let storage: "field" | "clean" = "field"
    let provider = true
    return (action: string) =>
      Effect.gen(function* () {
        if (action === "field" || action === "clean") storage = action
        if (action === "open" || action === "mount") provider = action === "mount"
        const run = action === "run" || action === "Start"
        const failure = run && !provider ? yield* unmounted : undefined
        const report = run && provider ? yield* runCounter(storage) : undefined
        const draw: Draw = (h) =>
          h.div.class("cf-body").children(
            h.div.class("cf-options").children(
              choices(
                h,
                "Draft storage",
                [
                  ["field", "Save text in unsafeText"],
                  ["clean", "Claim key via DraftFile.Input"],
                ],
                storage,
              ),
              choices(
                h,
                "Provider",
                [
                  ["open", "No provider (OpenCounter)"],
                  ["mount", "Mount provide(DraftFiles)"],
                ],
                provider ? "mount" : "open",
              ),
            ),
            h.div
              .class("cf-start")
              .children(
                button(h, "run", "Start & run CountWords"),
                h.code(
                  (report ? report.start + " · " : "") +
                    "chart.resourceRequirements · " +
                    requirements(provider) +
                    " open",
                ),
              ),
            report
              ? results(h, report, false)
              : h.div
                  .class("cf-summary")
                  .attr("role", "status")
                  .children(
                    failure
                      ? h.strong(failure.error)
                      : "Start a fresh instance to scan this configuration.",
                    failure &&
                      h.span(
                        "seq: " +
                          failure.seq +
                          " · " +
                          failure.entries.length +
                          " timeline rows. No file was opened.",
                      ),
                  ),
          )
        return draw
      })
  }),
  { prefix: "cf", styles, loading: "Counting the draft…" },
)

export const failureLab = commandPanel(
  "draft-probe",
  "Where can the text escape?",
  "Follow the draft through failures, incidents and application logs.",
  Effect.succeed((action: string) =>
    Effect.gen(function* () {
      const selected =
        Object.keys(scenarios).find((key): key is Exclude<Scenario, "field"> => key === action) ?? "clean"
      const report = yield* runCounter(selected)
      const draw: Draw = (h) =>
        h.div
          .class("cf-body")
          .children(
            choices(h, "CountWords scenario", Object.entries(scenarios), selected),
            results(h, report, true),
          )
      return draw
    }),
  ),
  { prefix: "cf", loading: "Reading the clean count…" },
)
