import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, Predicate, Schema } from "effect"
import { Mount } from "effect/ui"
import { surface, type Ui } from "../workbench/Html.js"
import { actionList, json, section } from "./Details.js"

interface AnatomyProps {
  readonly model: ReadModel.StatechartReadModel
  readonly id: string
  readonly onClose: () => void
}
function transition(h: Ui, fact: ReadModel.TransitionFact) {
  const { identity, alternatives, selectors, trigger } = fact
  const arms = alternatives ?? [fact]
  return h.div.class("mw-group").children(
    h.h4.children(identity.traceId, " · ", identity.family),
    h.p.children(selectors?.map((option) => option.trigger ?? "Always").join(", ") ?? trigger ?? "Default"),
    arms.map((arm) =>
      h.div
        .class("mw-sub")
        .children(
          h.p.children(arm.kind, arm.reentry && " · reenter", arm.escalates && " · escalates"),
          h.code.children("→ ", arm.targets.map((t) => t.path || "Root").join(", ") || "Stay"),
          arm.guard && h.div.children(h.h4.children("Guard"), json(h, arm.guard)),
          arm.actions.length > 0 && actionList(h, arm.actions),
          arm.supplies && arm.supplies.length > 0 && json(h, arm.supplies),
        ),
    ),
  )
}
function state(h: Ui, fact: ReadModel.StateFact) {
  const { anatomy, identity } = fact
  const mounts = [...anatomy.timerMounts, ...anatomy.activitySites, ...anatomy.childSites]
  return h.div.children(
    section(
      h,
      identity.id,
      h.p.children(fact.kind, " · ", fact.containmentRole),
      h.code.children(identity.path || "Root"),
      identity.stableId !== undefined && h.p.children("Stable ID · ", identity.stableId),
      anatomy.initialPaths.length > 0 && h.p.children("Initial · ", anatomy.initialPaths.join(", ")),
      anatomy.history && h.p.children(anatomy.history, " history"),
    ),
    anatomy.contracts &&
      section(
        h,
        "Contracts",
        h.details.children(h.summary.children("JSON Schema"), json(h, anatomy.contracts)),
      ),
    anatomy.entry.length > 0 && section(h, "Entry actions", actionList(h, anatomy.entry)),
    anatomy.exit.length > 0 && section(h, "Exit actions", actionList(h, anatomy.exit)),
    anatomy.transitions.length > 0 &&
      section(h, "Transitions", h.div.children(anatomy.transitions.map((edge) => transition(h, edge)))),
    (mounts.length > 0 || (anatomy.mounts?.length ?? 0) > 0) &&
      section(h, "Mounts", json(h, { sites: mounts, mounts: anatomy.mounts })),
  )
}

// Anatomy covers the inspector, which turns inert. If the button that opened
// it was in there, move to Close, so Escape still works. Closing returns, or
// goes to the inspector's tab if the machine moved on and that button is gone.
const KeepFocus = Mount.make("MotiveAnatomyFocus", { beforeCommit: true }, (node: HTMLElement) =>
  Effect.callback<never>(() => {
    const { ownerDocument } = node
    const opener = ownerDocument.activeElement
    const inspector = node.closest(".mw-inspector")
    if (!(opener instanceof HTMLElement)) return
    if (opener.closest("[inert]"))
      node.querySelector<HTMLElement>(".mw-close")?.focus({ preventScroll: true })
    return Effect.sync(() => {
      const { activeElement, body } = ownerDocument
      if (activeElement !== body && !node.contains(activeElement)) return
      opener.focus({ preventScroll: true })
      if (ownerDocument.activeElement !== opener)
        inspector
          ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus({ preventScroll: true })
    })
  }),
)

export const Anatomy = surface(
  "MotiveAnatomy",
  Schema.declare<AnatomyProps>(
    (v): v is AnatomyProps =>
      Predicate.isObject(v) &&
      v.model instanceof ReadModel.StatechartReadModel &&
      typeof v.id === "string" &&
      typeof v.onClose === "function",
  ),
  (h) => {
    const { model, id, onClose } = h.props
    const element = ReadModel.findElement(model, id.replace(/^(?:state|transition):/, ""))
    return h.section
      .class("mw-anatomy")
      .attrs({ role: "dialog", "aria-label": "Anatomy" })
      .onMount(KeepFocus())
      .children(
        h.div.class("mw-bar").children(
          h.strong.children("Anatomy"),
          h.code.children(id),
          h.button
            .class("mw-close")
            .attr("aria-label", "Close anatomy")
            .on("click", () => {
              onClose()
              return "handled"
            })
            .children("×"),
        ),
        Option.isNone(element)
          ? h.p.class("mw-notice").children("This element is absent from the supplied chart revision.")
          : element.value instanceof ReadModel.StateFact
            ? state(h, element.value)
            : section(h, "Transition", transition(h, element.value)),
      )
  },
)
