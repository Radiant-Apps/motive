import type { Frame } from "@radiantops/motive"
import { Effect, Option } from "effect"
import type { Explorable } from "../../contracts.js"
import { button, instruments, type UI, type Draw, type Content } from "../scopedInstrument.js"
import { AwaitingOfficerReview, Declined, Screening, Verified } from "./identityCheck.js"
import { Approved, Onboarding, Rejected, Withdrawn } from "./onboarding.js"
import { onboardingId, openLab, type Lab, type Mode } from "./runtime.js"
import { styles } from "./styles.js"

const panel = instruments("Spawn", "sp", "spawn-lifecycle", styles)

function fact(h: UI, label: string, value: string) {
  return h.div.class("sp-fact").children(h.span(label), h.strong(value))
}

function details(h: UI, frame: Frame, parent: boolean) {
  const approval = parent
    ? Option.getOrUndefined(frame.at(Approved))
    : Option.getOrUndefined(frame.at(Verified))
  const decline = parent
    ? Option.getOrUndefined(frame.at(Rejected))
    : Option.getOrUndefined(frame.at(Declined))
  const review = !parent && Option.getOrUndefined(frame.at(AwaitingOfficerReview))
  const withdrawn = parent && Option.getOrUndefined(frame.at(Withdrawn))
  const result = approval?.value ?? decline?.error ?? (review || undefined)
  if (result)
    return h.div
      .class("sp-fields")
      .children(
        fact(h, "referenceId", result.referenceId),
        "approvedBy" in result
          ? fact(h, "approvedBy", result.approvedBy)
          : fact(h, "reason", result.reason),
      )
  if (withdrawn) return fact(h, "reason", withdrawn.reason)
  const input = parent
    ? Option.getOrUndefined(frame.at(Onboarding))
    : Option.getOrUndefined(frame.at(Screening))
  return input && fact(h, "applicantId", input.applicantId)
}

function card(
  h: UI,
  role: "Parent" | "Child",
  frame: Frame | undefined,
  ...body: Array<Content | false | undefined>
) {
  const parent = role === "Parent"
  return h.div
    .class("sp-card")
    .attrs({ "data-role": role, "data-status": frame?._tag })
    .children(
      h.div
        .class("sp-row")
        .children(
          h.span.children(role, " · ", h.strong(parent ? "Onboarding" : "IdentityCheck")),
          frame && h.span.class("sp-badge").children(`#${frame.seq} · ${frame._tag}`),
        ),
      frame
        ? [
            h.div.class("sp-state").children(frame.configuration.at(-1)),
            h.div
              .class("sp-id")
              .attr("title", frame.instanceId)
              .children(
                parent
                  ? frame.instanceId
                  : `${frame.instanceId.slice(0, 14)}…${frame.instanceId.slice(-7)}`,
              ),
            details(h, frame, parent),
          ]
        : h.div.class("sp-empty").children(parent ? "Not started" : "Not spawned yet"),
      ...body,
    )
}

function actions(h: UI, ...controls: Content[]) {
  return h.div.class("sp-actions").children(...controls)
}

function decision(h: UI, child: Frame) {
  if (child._tag === "Cancelled") return actions(h, button(h, "Late", "Try ApproveReview on retired child"))
  if (child._tag !== "Running") return
  if (Option.isSome(child.at(Screening)))
    return actions(h, button(h, "Clear", "Sanctions: Clear"), button(h, "Flagged", "Sanctions: Flagged"))
  if (Option.isSome(child.at(AwaitingOfficerReview)))
    return actions(
      h,
      button(h, "Approve", "Officer: ApproveReview"),
      button(h, "Decline", "Officer: DeclineReview"),
    )
}

function gate(h: UI, lab: Lab) {
  if (!lab.parent) return button(h, "Start", `Start Onboarding ("${onboardingId}")`)
  if (lab.child)
    return h.span
      .class("sp-complete")
      .children(h.span.attr("aria-hidden", "true").children("✓"), " IdentityCheck spawned")
  if (lab.registered) return button(h, "Retry", "Retry BeginVerification")
  return lab.receipt && "_tag" in lab.receipt && lab.receipt._tag === "ChartNotRegistered"
    ? button(h, "Register", "Register IdentityCheckChart")
    : button(h, "Begin", "Send BeginVerification")
}

function receiptText({ receipt, child, parent, registered }: Lab, mode: Mode) {
  if (receipt && "_tag" in receipt) {
    if (receipt._tag === "ChartNotRegistered")
      return `${receipt._tag} { chartName: "${receipt.chartName}" }`
    if (receipt._tag === "InstanceEnded") return `${receipt._tag} { status: "${receipt.status}" }`
  }
  if (mode === "registration") {
    if (!receipt) return registered ? "IdentityCheckChart.register(bindings)" : "OnboardingChart.toLayer()"
    if (!("_tag" in receipt)) return `Onboarding.start → ${receipt.outcome} (#${receipt.position.seq})`
    return receipt._tag === "Handled"
      ? `BeginVerification → Handled (#${receipt.position.seq})`
      : `BeginVerification → ${receipt.outcome}`
  }
  if (!child) return `Onboarding.start → ${receipt && "outcome" in receipt ? receipt.outcome : ""}`
  if (child._tag === "Cancelled") return "WithdrawApplication → Cancel → " + child._tag
  if (child._tag === "Running")
    return Option.isSome(child.at(Screening))
      ? "BeginVerification → spawn(Verification)"
      : "RunSanctionsCheck.Done → Flagged"
  return `IdentityCheck #${child.seq} → Verification.${child._tag} → Onboarding #${parent?.seq}`
}

function draw(h: UI, lab: Lab, mode: Mode) {
  const { parent, child, activity, timeline, submitted, receipt } = lab
  const slot = parent?.children[0]
  const live = mode === "lifecycle"
  return h.div.children(
    !live &&
      h.div
        .class("sp-gate")
        .children(
          fact(h, "Registered", lab.registered ? "Onboarding, IdentityCheck" : "Onboarding"),
          gate(h, lab),
        ),
    h.div
      .class("sp-grid")
      .children(
        card(
          h,
          "Parent",
          parent,
          live
            ? fact(h, "Verification", slot?.status ?? (child ? "Retired" : "Not mounted"))
            : fact(h, "Timeline length", String(timeline.length)),
          live &&
            slot &&
            h.details.class("sp-slot").children(h.summary("Child reference"), h.code(slot.ref)),
          live && submitted && actions(h, button(h, "Begin", "Begin verification")),
          live && slot && actions(h, button(h, "Withdraw", "Withdraw application")),
        ),
        card(
          h,
          "Child",
          child,
          activity !== undefined && fact(h, "RunSanctionsCheck", activity),
          live && child && decision(h, child),
        ),
      ),
    h.div
      .class("sp-receipt")
      .attrs({
        role: "status",
        "data-tone": receipt && "_tag" in receipt && receipt._tag !== "Handled" ? "error" : undefined,
      })
      .children(
        h.span
          .class("ms-sr-only")
          .children(
            [parent, child].map(
              (f) => f && f.chartName + " #" + f.seq + " " + f.configuration.at(-1) + " ",
            ),
          ),
        receiptText(lab, mode),
      ),
  )
}

function instrument(mode: Mode, title: string, outcome: string): Explorable {
  return {
    _tag: "Explorable",
    outcome,
    ...panel(
      "spawn-" + mode,
      title,
      () => (h) => h.div.class("sp-opening").children("StatechartEngine.layerMemory"),
      () =>
        Effect.map(
          openLab(mode),
          (dispatch) => (action) =>
            Effect.map(
              dispatch(action),
              (lab): Draw =>
                (h) =>
                  draw(h, lab, mode),
            ),
        ),
    ),
  }
}

export const lifecycle = instrument(
  "lifecycle",
  "Onboarding + Verification",
  "Exiting `Verifying` while `IdentityCheck` is still `Running` triggers **cascading cancellation**.",
)
export const registration = instrument(
  "registration",
  "Missing child registration",
  'ChartNotRegistered { chartName: "IdentityCheck" }',
)
