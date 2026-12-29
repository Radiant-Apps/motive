import { Delivery } from "@radiantops/motive/driver"
import { ReadModel } from "@radiantops/motive-ui"
import { DateTime, Option, Predicate, Schema } from "effect"
import { EventOutbox } from "../controls/EventOutbox.js"
import type { WorkbenchOutboxItem } from "../Contracts.js"
import { type Content, surface, type Ui } from "../workbench/Html.js"

export interface DetailsProps {
  readonly inspection: ReadModel.Inspection
  readonly outbox?: readonly WorkbenchOutboxItem[]
  readonly onOpenAnatomy?: (id: string) => void
  readonly onBrushChange?: (statePath: string | null) => void
}
const props = Schema.declare<DetailsProps>(
  (v): v is DetailsProps =>
    Predicate.isObject(v) &&
    Predicate.isObject(v.inspection) &&
    v.inspection.selected instanceof ReadModel.SelectedMacrostep &&
    v.inspection.views instanceof ReadModel.InspectorViews,
)

const jsonCache = new WeakMap<object, string>()
const formatJson = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2)
export const jsonText = (value: unknown) => {
  if (value !== null && typeof value === "object") {
    const cached = jsonCache.get(value)
    if (cached !== undefined) return cached
    const formatted = formatJson(value)
    jsonCache.set(value, formatted)
    return formatted
  }
  return formatJson(value)
}
export function json(h: Ui, value: unknown) {
  return h.pre.class("mw-json").children(h.code.children(jsonText(value)))
}
export function section(h: Ui, title: string, ...items: readonly (Content | null | false | undefined)[]) {
  return h.section.class("mw-section").children(h.h3.children(title), ...items)
}
function line(h: Ui, label: string, value: string) {
  return h.div.class("mw-line").children(h.span.class("mw-meta").children(label), h.code.children(value))
}

const twoDigits = (value: number) => String(value).padStart(2, "0")

export function formatCountdown(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return "0ms"
  if (millis < 1000) return `${Math.round(millis)}ms`
  if (millis < 59_950) return `${(millis / 1000).toFixed(1)}s`
  // The final half-tenth would round to 60.0s. Carry it into the first minute.
  const seconds = Math.max(60, Math.floor(millis / 1000))
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${twoDigits(seconds % 60)}s`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${twoDigits(minutes % 60)}m`
  return `${Math.floor(hours / 24)}d ${twoDigits(hours % 24)}h`
}

function tree(h: Ui<DetailsProps>, configuration: readonly ReadModel.ConfigurationFact[]): Content {
  const { onOpenAnatomy, onBrushChange } = h.props
  return h.ul.class("mw-tree").children(
    configuration.map(({ state, children }) => {
      const { id, path } = state.identity
      return h.li.key(path).children(
        h.div.class("mw-line").children(
          onOpenAnatomy
            ? h.button
                .class("mw-link")
                .attr("aria-label", `Inspect ${path || id}`)
                .on("pointerenter", () => {
                  onBrushChange?.(path)
                  return "handled"
                })
                .on("pointerleave", () => {
                  onBrushChange?.(null)
                  return "handled"
                })
                .on("click", () => {
                  onOpenAnatomy("state:" + path)
                  return "handled"
                })
                .children(id)
            : h.strong.children(id),
          h.span.class("mw-meta").children(state.containmentRole === "Region" ? "Region" : state.kind),
        ),
        children.length > 0 && tree(h, children),
      )
    }),
  )
}

type Coordinate = ReadModel.ResourceAdmissionFact["request"]
function coordinate(h: Ui, c: Coordinate) {
  return h.div
    .class("mw-sub")
    .children(
      line(h, "Order", `${c.order} · ${c.overtakes} overtakes`),
      line(h, "Permits", `${c.permits} · ${c.contention}`),
      c.serviceClass !== undefined && line(h, "Class", c.serviceClass),
    )
}

function workLabels({ selected, views }: ReadModel.Inspection) {
  const root = selected.identity.chartName
  // The activity key is a Ref, even for a single. Only the saved member
  // tells us the authored family key (which may itself be empty).
  const keys = new Map(selected.snapshot.activities.map((member) => [member.ref, member.key]))
  const label = (path: string, name: string, key?: string) =>
    `${path || root} · ${name}${key === undefined ? "" : `[${JSON.stringify(key)}]`}`
  // Stopped members no longer appear in the snapshot. Their owner either
  // left in this step or still owns the replacement in the active tree.
  const mounts = new Map<string, NonNullable<ReadModel.StateAnatomy["mounts"]>[number]>()
  const add = (state: ReadModel.StateFact) => {
    for (const mount of state.anatomy.mounts ?? []) mounts.set(mount.id, mount)
  }
  const visit = (node: ReadModel.ConfigurationFact) => {
    add(node.state)
    node.children.forEach(visit)
  }
  const { canceledTimerKeys, stoppedActivityKeys } = selected.schedule
  if (selected.matchesChart && (canceledTimerKeys.length || stoppedActivityKeys.length)) {
    views.now.configuration.forEach(visit)
    for (const step of views.step.microsteps) for (const exit of step.exited) add(exit.state)
  }
  const stopped = (key: string, kind: "Timer" | "Activity") => {
    if (kind === "Timer" && key.startsWith("timer/")) {
      const name = ReadModel.timerOccurrenceFromKey(key)
      if (name) return label(key.split("/")[1]!, name)
    }
    const ref = Schema.decodeOption(Delivery.Ref)(key)
    if (Option.isSome(ref)) {
      const [, chart, instance, id, member] = ref.value
      const mount = mounts.get(id)
      if (chart === root && instance === selected.identity.instanceId && mount?.kind === kind)
        return label(mount.statePath, mount.name, member ?? undefined)
    }
    return `${kind} · occurrence unavailable`
  }
  return {
    timer: (t: ReadModel.TimerArmedFact) => label(t.statePath, t.timer, t.memberKey),
    activity: (a: ReadModel.ActivityFact | ReadModel.ActivityStartedFact) =>
      label(a.statePath, a.invokeId, keys.get(a.key)),
    stopped,
  }
}

export const SnapshotInspector = surface("MotiveSnapshotInspector", props, (h) => {
  const now = h.props.inspection.views.now
  const labels = workLabels(h.props.inspection)
  const { snapshot } = now
  const families = now.mountedFamilies
  // The tree above already identifies every active state. Show its fields
  // without a whole JSON block for each tag-only ancestor.
  const data = now.data.flatMap(({ ownerPath, value }) => {
    const owner = ownerPath || h.props.inspection.selected.identity.chartName
    const fields =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? Object.entries<Schema.Json>(value).filter(
            ([key, field]) => key !== "_tag" || field !== owner.split(".").at(-1),
          )
        : undefined
    if (fields?.length === 0) return []
    return [
      h.div
        .key(ownerPath)
        .class("mw-group")
        .children(
          h.h4.children(owner),
          fields
            ? fields.map(([name, field]) =>
                field !== null && typeof field === "object"
                  ? h.div.children(h.span.class("mw-meta").children(name), json(h, field))
                  : line(h, name, jsonText(field)),
              )
            : json(h, value),
        ),
    ]
  })
  return h.div.class("mw-now").children(
    section(
      h,
      "Active configuration",
      line(h, `Snapshot #${snapshot.seq}`, snapshot._tag),
      now.coherentHeadStorageStatus !== snapshot._tag.toLowerCase() &&
        line(h, "Head storage", now.coherentHeadStorageStatus ?? "Unavailable"),
      tree(h, now.configuration),
    ),
    data.length > 0 && section(h, "Owner data", h.div.class("mw-data").children(data)),
    now.timers.length > 0 &&
      section(
        h,
        "Armed timers",
        h.div.children(
          now.timers.map(({ timer, remainingMillis, armingRowRetained }) =>
            h.div
              .key(timer.key)
              .class("mw-group")
              .children(
                line(h, labels.timer(timer), `Armed #${timer.position}`),
                Option.isSome(remainingMillis)
                  ? h.output
                      .class("mw-countdown")
                      .style({ fontVariantNumeric: "lining-nums tabular-nums" })
                      .attr("aria-label", "Time remaining")
                      .attr("title", `${remainingMillis.value} ms`)
                      .children(`${formatCountdown(remainingMillis.value)} remaining`)
                  : h.span.class("mw-meta").children("No matching head deadline."),
                !armingRowRetained && h.p.class("mw-meta").children("Arming row unavailable."),
              ),
          ),
        ),
      ),
    now.activities.length > 0 &&
      section(
        h,
        "Activities",
        h.div.children(
          now.activities.map((activity) =>
            h.div
              .key(activity.key)
              .class("mw-group")
              .children(
                line(h, labels.activity(activity), activity.status),
                h.code.children(
                  `${activity.src === undefined ? "Armed" : `${activity.src} · armed`} #${activity.position}`,
                ),
                Option.isSome(activity.attempt) && line(h, "Attempt", String(activity.attempt.value)),
                Option.isSome(activity.scheduling) && coordinate(h, activity.scheduling.value),
              ),
          ),
        ),
      ),
    families.length > 0 &&
      section(
        h,
        "Mounted families",
        h.div.children(
          families.map((family) =>
            h.div
              .class("mw-group")
              .children(
                line(h, family.site, family.kind),
                family.keys.length === 0
                  ? h.p.class("mw-meta").children("Mounted · empty")
                  : json(h, family.keys),
              ),
          ),
        ),
      ),
    now.childFamilies.length > 0 &&
      section(
        h,
        "Child instances",
        h.div.children(
          now.childFamilies.map((child) =>
            h.div
              .key(child.ref)
              .class("mw-group")
              .children(
                line(h, child.site, JSON.stringify(child.key)),
                line(h, "Ref", child.ref),
                line(
                  h,
                  "Generation",
                  `${child.generation.revision}.${child.generation.microstep}.${child.generation.ordinal}`,
                ),
                Option.isSome(child.exit)
                  ? json(h, child.exit.value)
                  : h.span.class("mw-meta").children("No exit"),
              ),
          ),
        ),
      ),
    now.resourceAdmissions.length > 0 &&
      section(
        h,
        "Resource admission · live head",
        h.div.children(
          now.resourceAdmissions.map((entry) =>
            h.div
              .class("mw-group")
              .children(
                line(h, entry.group, entry.status),
                line(h, "Request", entry.request.id),
                Option.isSome(entry.queuePosition) &&
                  line(h, "Queue", `${entry.queuePosition.value} of ${entry.queueDepth}`),
                line(h, entry.discipline._tag, entry.orderingReason),
                coordinate(h, entry.request),
                entry.request.finish && line(h, "Virtual finish", entry.request.finish.join("/")),
              ),
          ),
        ),
      ),
  )
})

export function actionList(h: Ui, actions: readonly ReadModel.ActionFact[]) {
  return h.ul
    .class("mw-list mw-sub")
    .children(
      actions.map(({ kind, event, state, target, ref, key, resource }) =>
        h.li.children(
          h.code.children(
            [kind, event, state === "" ? "Root" : state, target, resource, key, ref]
              .filter((s) => s !== undefined)
              .join(" · "),
          ),
        ),
      ),
    )
}

/** Rules and branches are numbered from zero, as they are in the recorded step. */
export const ruleLabel = (traceId: string, branch?: number) =>
  branch === undefined ? traceId : `${traceId} · branch #${branch}`
const outcome = (
  label: string,
  { movement, targets }: Pick<ReadModel.CandidateFact, "movement" | "targets">,
) => `${label} → ${movement === "Move" ? targets.map(({ path }) => path || "Root").join(", ") : movement}`

function movement(h: Ui<DetailsProps>, step: ReadModel.StepMicrostepFact, matchesChart: boolean) {
  const phase = (name: string, entries: readonly ReadModel.StateActionsFact[]) =>
    entries.map(({ state, actions }) =>
      h.li.children(
        line(h, name, state.identity.path || state.identity.id),
        actions.length > 0 && actionList(h, actions),
      ),
    )
  return h.li.class("mw-group").children(
    h.h4.children(`${step.position} · ${step.event ?? (matchesChart ? "Internal" : "Unknown")}`),
    h.ol.class("mw-list").children(
      phase("Exit", step.exited),
      step.transitions.map((ran) =>
        h.li.children(
          line(h, "Transition", outcome(ruleLabel(ran.transition.identity.traceId, ran.branch), ran)),
          ran.actions.length > 0 && actionList(h, ran.actions),
        ),
      ),
      phase("Enter", step.entered),
      step.effects.map(({ kind, ref, origin, hasPayload }) =>
        h.li.children(
          line(h, kind, ref),
          origin && line(h, origin.phase, origin.source.statePath || "Root"),
          h.span.class("mw-meta").children(hasPayload ? "Payload present" : "No payload"),
        ),
      ),
    ),
  )
}
export const MacrostepDetails = surface("MotiveMacrostepDetails", props, (h) => {
  const { inspection, outbox, onOpenAnatomy } = h.props
  const { cause, causeKind, candidates, microsteps, result, retry, schedule, families } =
    inspection.views.step
  const { seq } = inspection.selected.identity
  const labels = workLabels(inspection)
  const side = (value: Schema.Json | undefined) =>
    value === undefined
      ? h.span.class("mw-meta").children("absent")
      : h.code.children(JSON.stringify(value))
  const deliveries = outbox?.filter((item) => item.seq === seq)
  const extra = inspection.selected.effects.filter(
    (e) => (e.kind !== "Emit" && e.kind !== "Send") || !microsteps.some((m) => m.effects.includes(e)),
  )
  return h.div.class("mw-step").children(
    section(
      h,
      `Step #${seq}`,
      line(h, causeKind._tag, causeKind._tag === "External" ? causeKind.tag : cause.event._tag),
      line(h, "Message", cause.messageId),
      line(h, "Received", DateTime.formatIso(cause.receivedAt)),
      cause.dataOmitted
        ? h.p
            .class("mw-notice")
            .children("This event holds a value that is not JSON, so its data cannot be shown.")
        : json(h, cause.event),
      causeKind._tag === "Uncertain"
        ? h.p
            .class("mw-notice")
            .children(
              `The engine or a command named "${causeKind.tag}" caused this step. The saved step does not say which.`,
            )
        : causeKind._tag !== "External" && json(h, causeKind),
    ),
    !inspection.selected.matchesChart &&
      h.p
        .class("mw-notice")
        .children(
          "The saved step and this chart do not identify which rules and actions ran. The step may not say which branch ran, or another version of the chart may have saved it.",
        ),
    candidates.length > 0 &&
      section(
        h,
        "Candidates",
        h.ol.class("mw-list").children(
          candidates.map((candidate) => {
            const id = candidate.identity.traceId
            const rule = ruleLabel(id, candidate.branch)
            const label = outcome(rule, candidate)
            return h.li
              .key(rule)
              .attr("data-selected", String(candidate.selected))
              .children(
                h.div.class("mw-line").children(
                  h.span.class("mw-token").children(candidate.selected ? "✓ Ran" : "Did not run"),
                  onOpenAnatomy
                    ? h.button
                        .class("mw-link")
                        .on("click", () => {
                          onOpenAnatomy("transition:" + id)
                          return "handled"
                        })
                        .children(label)
                    : h.code.children(label),
                ),
                candidate.guard &&
                  h.details.children(h.summary.children("Guard"), json(h, candidate.guard)),
              )
          }),
        ),
      ),
    section(
      h,
      "Microsteps",
      microsteps.length === 0
        ? h.p.class("mw-meta").children("No microsteps recorded.")
        : h.ol
            .class("mw-list")
            .children(microsteps.map((m) => movement(h, m, inspection.selected.matchesChart))),
    ),
    section(
      h,
      "Facet changes",
      !result.predecessorAvailable
        ? h.p
            .class("mw-notice")
            .children("Exact predecessor unavailable. Facet changes cannot be determined.")
        : !result.dataChanges.length
          ? h.p.class("mw-meta").children("No facet changes.")
          : h.ol
              .class("mw-list")
              .children(
                result.dataChanges.map((change) =>
                  h.li
                    .class("mw-group mw-change")
                    .attr("data-change", change.kind)
                    .children(
                      h.code.class("mw-field-name").children(change.name),
                      ": ",
                      side(change.before),
                      " → ",
                      side(change.after),
                    ),
                ),
              ),
    ),
    schedule.armed.length +
      schedule.canceledTimerKeys.length +
      schedule.started.length +
      schedule.stoppedActivityKeys.length >
      0 &&
      section(
        h,
        "Schedule",
        h.div.children(
          schedule.armed.map((timer) => line(h, "Armed", labels.timer(timer))),
          schedule.canceledTimerKeys.map((key) => line(h, "Canceled", labels.stopped(key, "Timer"))),
          schedule.started.map((a) => line(h, "Started", labels.activity(a))),
          schedule.stoppedActivityKeys.map((key) => line(h, "Stopped", labels.stopped(key, "Activity"))),
        ),
      ),
    families.armedKeys.length + families.canceledKeys.length > 0 &&
      section(
        h,
        "Families",
        h.div.children(
          families.armedKeys.map((key) => line(h, "Added", JSON.stringify(key))),
          families.canceledKeys.map((key) => line(h, "Removed", JSON.stringify(key))),
        ),
      ),
    Option.isSome(retry) &&
      section(
        h,
        `Retry · ${retry.value.verdict}`,
        line(h, retry.value.identity.invokeId, `Attempt ${retry.value.attempt}`),
        line(h, `Armed #${retry.value.armingPosition}`, `Schedule ${retry.value.schedulePosition}`),
      ),
    extra.length > 0 && section(h, "Other planned effects", json(h, extra)),
    deliveries && deliveries.length > 0 && EventOutbox(h, { props: { items: deliveries } }),
  )
})
