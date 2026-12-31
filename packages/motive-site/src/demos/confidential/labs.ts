import { Effect } from "effect"
import { breakIdentifier } from "../../components/Html.js"
import { sentinel } from "../../lessons/wave2d/charts/private03.js"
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
            report.logs.matches > 0 &&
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
              h.summary(
                h.span(breakIdentifier(h, label)),
                h.b(matches + (matches === 1 ? " match" : " matches")),
              ),
              h.code(data.split(sentinel).flatMap((part, i) => (i ? [h.mark(sentinel), part] : [part]))),
            ),
        ),
      ),
    ),
  )
}

function choices(
  h: UI,
  name: string,
  buttons: readonly [string, string][],
  value: string,
  showLabel = false,
) {
  return h.div
    .class("cf-choices")
    .attrs({ role: "group", "aria-label": name })
    .children(
      showLabel && h.strong(name),
      buttons.map(([id, label]) => button(h, id, label, { pressed: value === id })),
    )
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
        const result = provider ? yield* runCounter(storage) : yield* unmounted
        const draw: Draw = (h) =>
          h.div.class("cf-body").children(
            h.div.class("cf-options").children(
              choices(
                h,
                "State field",
                [
                  ["field", "Save text in unsafeText"],
                  ["clean", "Claim key via DraftFile.Input"],
                ],
                storage,
                true,
              ),
              choices(
                h,
                "Provider",
                [
                  ["open", "No provider (OpenCounter)"],
                  ["mount", "Mount provide(DraftFiles)"],
                ],
                provider ? "mount" : "open",
                true,
              ),
            ),
            h.code
              .class("cf-start")
              .children("chart.resourceRequirements · " + requirements(provider) + " open"),
            "error" in result
              ? h.div
                  .class("cf-summary")
                  .attr("role", "status")
                  .children(
                    h.strong(breakIdentifier(h, result.error, true)),
                    h.span(
                      "seq: " +
                        result.seq +
                        " · " +
                        result.entries.length +
                        " timeline rows. No file was opened.",
                    ),
                  )
              : results(h, result, false),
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
        Object.keys(scenarios).find((key): key is Exclude<Scenario, "field"> => key === action) ?? "copy"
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
  { prefix: "cf", loading: "Counting the draft…" },
)
