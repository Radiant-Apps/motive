import { Effect } from "effect"
import type { Explorable } from "../contracts.js"
import { button, instruments, type UI } from "./scopedInstrument.js"
import { openRelease, type Release } from "./namedOccurrences/release.js"
import { styles } from "./namedOccurrences/styles.js"

const instrument = instruments("NamedOccurrences", "no", "dualOccurrenceLab", styles)

function describe({ variant, width }: Release["calls"][number]["input"]) {
  return `{ variant: "${variant}", width: ${width} }`
}

function card(h: UI, entry: Release["cards"][number]) {
  const { site, address, attempt, limit, status, enabled, result, field } = entry
  const target = entry.arming + ":" + attempt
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
        h.dt("work ref"),
        h.dd
          .class("no-wide")
          .attr("data-ref", entry.ref)
          .children(address.statePath + "." + site + " · armed #" + entry.arming),
        h.dt("attempt"),
        h.dd.attr("data-attempt", String(attempt)).children(attempt + " / " + limit),
        h.dt(field),
        h.dd.class("no-result").children(result ?? "None"),
      ),
      h.div
        .class("no-actions")
        .children(
          button(h, { action: "Resolve:" + site, target }, "Resolve " + site, enabled),
          button(h, { action: "Fail:" + site, target }, "Fail " + site + " (transient)", enabled),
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
                (entry) =>
                  entry.site +
                  " " +
                  entry.status +
                  " · armed #" +
                  entry.arming +
                  " · attempt " +
                  entry.attempt,
              ),
            ].join(" · "),
        ),
      calls.map(({ address, input, arming, attempt }, index) =>
        h.div
          .class("no-call")
          .key(String(index))
          .children(
            h.small("#" + (index + 1)),
            h.span(address.statePath + "." + address.occurrence),
            h.span(describe(input)),
            h.span("armed #" + arming + " · attempt " + attempt),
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
    "Shared RenderAsset handler across Hero and Thumbnail",
    () => (h) => renderRelease(h),
    () =>
      Effect.map(
        openRelease,
        (dispatch) => (command, target) =>
          Effect.map(dispatch(command, target), (release) => (h: UI) => renderRelease(h, release)),
      ),
  ),
}
