import { Effect, Schema } from "effect"
import { Html } from "effect/ui/html"
import { breakIdentifier } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { button, instruments, type UI } from "./scopedInstrument.js"
import { groups, probe } from "./namedOccurrences/probe.js"
import { openRelease, type Release } from "./namedOccurrences/release.js"
import { styles } from "./namedOccurrences/styles.js"

const instrument = instruments("NamedOccurrences", "no", "dualOccurrenceLab", styles)

function describe({ variant, width }: Release["calls"][number]["input"]) {
  return `{ variant: "${variant}", width: ${width} }`
}

function card(h: UI, entry: Release["cards"][number]) {
  const { site, address, attempt, limit, status, enabled, result, field } = entry
  return h.div
    .class("no-card")
    .attrs({ role: "group", "aria-label": site, "data-site": site, "data-status": status })
    .children(
      h.div.class("no-bar").children(h.strong(site), h.span.class("no-status").children(status)),
      h.dl.children(
        h.dt("address.occurrence"),
        h.dd(JSON.stringify(address.occurrence)),
        h.dt("input"),
        h.dd.class("no-wide").children(describe(entry.input)),
        h.dt("ref"),
        h.dd.class("no-wide").attr("data-ref", entry.ref).children(breakIdentifier(h, entry.ref)),
        h.dt("attempt"),
        h.dd.attr("data-attempt", String(attempt)).children(attempt + " / " + limit),
        h.dt(field),
        h.dd.class("no-result").children(result ?? "None"),
      ),
      h.div
        .class("no-actions")
        .children(
          button(h, "Resolve:" + site, "Resolve " + site, enabled),
          button(h, "Fail:" + site, "Fail " + site + " (transient)", enabled),
        ),
    )
}

function renderRelease(h: UI, release?: Release) {
  const calls = release?.calls ?? []
  return h.div.children(
    h.div
      .class("no-bar", "no-binding")
      .children(
        h.div.children(h.strong("activities.RenderAsset"), h.small("retries.RetryRender")),
        h.strong.class("no-count").children(calls.length + " invocations"),
      ),
    h.div
      .class("no-bar", "no-phase")
      .children(
        h.strong.attr("data-phase", release?.phase).children(release?.phase ?? "Starting"),
        button(h, "Reenter", "Reenter Rendering", release?.phase === "Rendering"),
      ),
    h.div.class("no-cards").children(release?.cards.map((entry) => card(h, entry))),
    h.div.class("no-log").children(
      h.strong("Invocation log"),
      h.div
        .class("ms-sr-only")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(
          release &&
            [
              release.phase,
              ...release.cards.map(
                (entry) => entry.site + " " + entry.status + " · attempt " + entry.attempt,
              ),
            ].join(" · "),
        ),
      calls.map(({ address, input, attempt }, index) =>
        h.div
          .class("no-call")
          .key(String(index))
          .children(
            h.small("#" + (index + 1)),
            h.span(address.statePath + "." + address.occurrence),
            h.span(describe(input)),
            h.span("attempt " + attempt),
          ),
      ),
    ),
  )
}

export const DualOccurrenceLab: Explorable = {
  _tag: "Explorable",
  outcome:
    "If Thumbnail exhausts its budget, Thumbnail.Error records thumbnailWarning on Rendering and Hero keeps running.",
  ...instrument(
    "dualOccurrenceLab",
    "Two .as() Occurrences, One Shared Handler",
    () => (h) => renderRelease(h),
    () =>
      Effect.map(
        openRelease,
        (dispatch) => (command) =>
          Effect.map(dispatch(command), (release) => (h: UI) => renderRelease(h, release)),
      ),
  ),
}

const title = "Live Occurrence & Namespace Diagnostic Probe"

class Reading extends Schema.Class<Reading, { readonly brand: unique symbol }>("OccurrenceReading")({
  id: Schema.String,
}) {
  readonly result = probe(this.id)
}
const Probe = Html.component({
  name: "OccurrenceProbeLab",
  props: Schema.Struct({}),
  model: Reading,
  message: Schema.String,
  restore: false,
}).make({
  init: () => new Reading({ id: "hero" }),
  update: (_, id) => new Reading({ id }),
  view(h, { result }) {
    const { group, id } = result
    return h.section
      .class("no-instrument", "no-probe")
      .attrs({ "aria-label": title, "data-explorable": "occurrenceProbeLab" })
      .children(
        h.div.class("no-heading").children(h.h3(title)),
        h.div
          .class("no-groups")
          .attrs({ role: "group", "aria-label": "Preset group" })
          .children(groups.map((item) => button(h, item.presets[0][0], item.label, true, item === group))),
        group === groups[1] && h.strong.class("no-base").children('Working · RenderAsset.as("Audit")'),
        h.div
          .class("no-presets")
          .attrs({ role: "group", "aria-label": group.label })
          .children(group.presets.map(([key, label]) => button(h, key, label, true, id === key))),
        h.div
          .class("no-output")
          .attrs({ role: "status", "aria-atomic": "true", "data-probe": id })
          .children(
            result.ok
              ? [
                  h.strong.class("no-pass").children("Pass · Statechart.make"),
                  h.div
                    .class("no-mounts")
                    .children(result.mounts.map((mount) => h.span(breakIdentifier(h, mount)))),
                ]
              : [
                  h.strong(result.stage + (result.stage === "Runtime" ? " · .as()" : " · Statechart.make")),
                  h.div.class("no-error").attr("data-violation", result.tag).children(result.message),
                  result.literal &&
                    h.div
                      .class("no-literal")
                      .children("Compile time · ", h.strong("InvalidOccurrenceName")),
                ],
          ),
      )
  },
})

export const OccurrenceProbeLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "InvalidOccurrenceName at compile time and OccurrenceNameReserved at runtime",
  render: (h, key) => Probe(h, { key, props: {} }),
}
