import type { ReadModel } from "@radiantops/motive-ui"
import { Effect, Predicate, Result, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import type { ManualSendRequest } from "../Contracts.js"
import { eventForm, type EventSchemas, type FormIssue, validateDraft } from "./EventForm.js"

export type SendEvent = (
  request: ManualSendRequest,
) => void | PromiseLike<unknown> | { readonly _tag: string }
export interface EventControlsProps {
  readonly acceptedEvents: readonly ReadModel.AcceptedEventFact[]
  readonly liveHeadSeq: number
  readonly schemas?: EventSchemas
  readonly onSend: SendEvent
  readonly focusId?: string
  /** The fork form never falls back to a live callback. */
  readonly forkLabel?: string
  readonly disabled?: boolean
}
const props = Schema.declare<EventControlsProps>(
  (v): v is EventControlsProps =>
    Predicate.isObject(v) &&
    Array.isArray(v.acceptedEvents) &&
    typeof v.liveHeadSeq === "number" &&
    typeof v.onSend === "function",
)

const Issue = Schema.Struct({ field: Schema.optionalKey(Schema.String), message: Schema.String })
const Draft = Schema.Struct({
  tag: Schema.NullOr(Schema.String),
  values: Schema.Record(Schema.String, Schema.String),
  revision: Schema.Finite,
  pending: Schema.Boolean,
  issues: Schema.Array(Issue),
  notice: Schema.String,
})
type Draft = typeof Draft.Type
const fresh = (tag: string | null, revision: number): Draft => ({
  tag,
  revision,
  values: {},
  pending: false,
  issues: [],
  notice: "",
})

const Receipt = Schema.TaggedStruct("Receipt", {
  revision: Schema.Finite,
  accepted: Schema.Boolean,
  message: Schema.String,
})
const Message = Schema.Union([
  Schema.TaggedStruct("Choose", { tag: Schema.String }),
  Schema.TaggedStruct("Edit", { name: Schema.String, value: Schema.String }),
  Schema.TaggedStruct("Submit", {}),
  Receipt,
])

// Forward only a validated snapshot of the draft to the supplied owner.
// Keep the callback from this render even if the host has moved on.
class Submit extends Command.Service<Submit>()("@radiantops/motive-workbench/Submit", {
  mode: "queue",
  args: {
    tag: Schema.String,
    fields: Schema.Record(Schema.String, Schema.Unknown),
    revision: Schema.Finite,
    send: Schema.declare<SendEvent>((v): v is SendEvent => typeof v === "function"),
  },
  success: Receipt,
}) {}

const forwarding = Submit.toLayer(({ tag, fields, revision, send }) =>
  Effect.tryPromise({
    try: () => Promise.resolve(send({ tag, fields })),
    catch: () => "Delivery was not confirmed. Your draft is still here.",
  }).pipe(
    Effect.match({
      onFailure: (message) => Receipt.make({ revision, accepted: false, message }),
      onSuccess: (reply) =>
        Receipt.make({
          revision,
          accepted: true,
          message:
            Predicate.isObject(reply) && typeof reply._tag === "string"
              ? `${tag} · ${reply._tag}`
              : `${tag} submitted`,
        }),
    }),
  ),
)

function selection(p: EventControlsProps, { tag }: Draft) {
  if (!tag || !p.acceptedEvents.some((event) => event.tag === tag)) return
  return eventForm(tag, p.schemas && Object.hasOwn(p.schemas, tag) ? p.schemas[tag] : undefined)
}

function fieldMessage(issues: readonly FormIssue[], name: string) {
  return issues
    .filter((issue) => issue.field === name)
    .map((issue) => issue.message)
    .join(" ")
}

const form = Html.component({
  name: "MotiveEventControls",
  props,
  model: Draft,
  message: Message,
  restore: false,
}).make({
  init: () => fresh(null, 0),
  update: ($, message) => {
    const draft = $.model
    switch (message._tag) {
      case "Choose":
        return draft.pending ? draft : fresh(message.tag, draft.revision + 1)
      case "Edit":
        return {
          ...draft,
          values: { ...draft.values, [message.name]: message.value },
          revision: draft.revision + 1,
          issues: [],
          notice: "",
        }
      case "Submit": {
        const definition = selection($.props, draft)
        if (!definition || draft.pending || $.props.disabled) return draft
        const result = validateDraft(definition, draft.values)
        if (Result.isFailure(result)) return { ...draft, issues: result.failure, notice: "" }
        return $.set({ ...draft, pending: true, issues: [], notice: "" }).run(
          Command.skipOnRestore(
            Submit.make({ ...result.success, revision: draft.revision, send: $.props.onSend }),
          ),
        )
      }
      case "Receipt":
        if (message.revision !== draft.revision) return { ...draft, pending: false }
        return message.accepted
          ? { ...fresh(draft.tag, draft.revision + 1), notice: message.message }
          : { ...draft, pending: false, issues: [{ message: message.message }] }
    }
  },
  view(h, draft) {
    const p = h.props
    const definition = selection(p, draft)
    const tag = draft.tag ?? ""
    const selector = p.focusId ?? h.id("event")
    const invalid = !definition || Result.isFailure(validateDraft(definition, draft.values))
    const label = p.forkLabel === undefined ? "Send to live" : "Send to fork"
    const field = (
      name: string,
      title: string,
      required: boolean,
      kind: string,
      options: readonly string[],
    ) => {
      const id = h.id("field", name)
      const message = fieldMessage(draft.issues, name)
      const value = Object.hasOwn(draft.values, name)
        ? (draft.values[name] ?? "")
        : kind === "json"
          ? "{}"
          : ""
      const edit = ({ value }: { readonly value: string }): typeof Message.Type => ({
        _tag: "Edit",
        name,
        value,
      })
      const attributes = {
        id,
        name,
        "aria-required": required ? "true" : "false",
        "aria-invalid": message ? "true" : "false",
        "aria-describedby": message ? id + "-error" : undefined,
      } satisfies {
        "aria-invalid": "true" | "false"
        "aria-required": "true" | "false"
        [key: string]: string | undefined
      }
      const editor =
        kind === "json"
          ? h.textarea
              .attrs(attributes)
              .attr("rows", "5")
              .attr("spellcheck", "false")
              .value(value)
              .on("input", edit)
          : options.length
            ? h.select
                .attrs(attributes)
                .value(value)
                .on("change", edit)
                .children(
                  h.option.attr("value", "").children("Choose…"),
                  options.map((option) => h.option.attr("value", option).children(option)),
                )
            : h.input
                .attrs(attributes)
                .attr("type", "text")
                .attr("inputmode", kind === "string" ? undefined : "decimal")
                .attr("autocomplete", "off")
                .value(value)
                .on("input", edit)
      return h.div
        .key(name)
        .class("mw-field")
        .children(
          h.label
            .attr("for", id)
            .children(title, !required && h.span.class("mw-meta").children(" · optional")),
          editor,
          message &&
            h.span
              .class("mw-error")
              .id(id + "-error")
              .children(message),
        )
    }
    return h.form
      .class("mw-form")
      .attr("novalidate", "")
      .attr("aria-label", label)
      .on("submit", { _tag: "Submit" }, { preventDefault: true })
      .children(
        h.div
          .class("mw-target")
          // Stays in place, so that the picker below keeps its focus.
          .attr("hidden", p.forkLabel === undefined && p.liveHeadSeq === 0 ? "" : undefined)
          .children(
            p.forkLabel ?? `${p.disabled ? "Last known" : "Targets LIVE"} head (#${p.liveHeadSeq})`,
          ),
        h.div.class("mw-field").children(
          h.label.attr("for", selector).children("Event"),
          h.select
            .id(selector)
            .value(tag)
            .disabled(draft.pending || !p.acceptedEvents.length)
            .on("change", ({ value }) => ({ _tag: "Choose", tag: value }))
            .children(
              !definition &&
                h.option
                  .attr("value", tag)
                  .children(tag || (p.acceptedEvents.length ? "Choose…" : "No accepted events")),
              p.acceptedEvents.map((event) =>
                h.option.key(event.tag).attr("value", event.tag).children(event.tag),
              ),
            ),
        ),
        !definition &&
          tag !== "" &&
          h.p.class("mw-error").children("This event is no longer available. Choose another event."),
        definition?.raw && field("json", "Fields · JSON", true, "json", []),
        definition?.fields.map((f) => field(f.name, f.label, f.required, f.kind, f.options)),
        h.div
          .class("mw-error")
          .attr("role", "alert")
          .children(
            definition?.schemaError,
            draft.issues.map((issue) =>
              issue.field === undefined ? h.span.children(issue.message) : null,
            ),
          ),
        h.div.class("mw-actions").children(
          h.button
            .class("mw-primary")
            .attr("type", "submit")
            // Native disabling during a send drops focus to the document,
            // so Escape would miss the dialog. Submit already guards pending.
            .disabled(!definition || p.disabled === true)
            .attr("aria-disabled", invalid || draft.pending || p.disabled ? "true" : "false")
            .children(draft.pending ? "Submitting…" : label),
          h.span.attr("role", "status").children(draft.notice),
        ),
      )
  },
})
export const EventControls = Component.provide(form, forwarding)
