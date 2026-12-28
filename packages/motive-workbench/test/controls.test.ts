// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Result, Schema } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import type { ManualSendRequest, WorkbenchOutboxItem } from "../src/Contracts.js"
import {
  EventControls,
  eventForm,
  EventOutbox,
  type EventSchemas,
  type SendEvent,
  shortcutFor,
  validateDraft,
} from "../src/Controls.js"

const Assign = Schema.TaggedStruct("Assign", { owner: Schema.NonEmptyString })
const events = ["Assign", "Configure", "Import", "Custom"].map(
  (tag) => new ReadModel.AcceptedEventFact({ tag, candidates: [] }),
)
const schemas: EventSchemas = {
  Assign: Schema.toJsonSchemaDocument(Assign),
  Configure: {
    type: "object",
    properties: {
      count: { type: "integer", minimum: 1 },
      ratio: { type: "number" },
      notify: { type: "boolean" },
      policy: { type: "string", enum: ["normal", "urgent"] },
    },
    required: ["count", "notify"],
    additionalProperties: false,
  },
  Import: {
    type: "object",
    properties: { items: { type: "array", items: { type: "string" } } },
    required: ["items"],
    additionalProperties: false,
  },
}

it("builds closed typed fields from actual Effect JSON Schema and refuses excess or forged tags", () => {
  const form = eventForm("Assign", schemas.Assign)
  expect(form.raw).toBe(false)
  expect(form.fields.map((f) => f.name)).toEqual(["owner"])
  expect(Result.getOrThrow(validateDraft(form, { owner: "Ada" }))).toEqual({
    tag: "Assign",
    fields: { owner: "Ada" },
  })
  for (const draft of [{}, { owner: "" }, { owner: "Ada", _tag: "Other" }, { owner: "Ada", extra: "oops" }])
    expect(Result.isFailure(validateDraft(form, draft))).toBe(true)
})
it("decodes finite numbers, integer bounds, booleans and enums without text coercion surprises", () => {
  const form = eventForm("Configure", schemas.Configure)
  expect(
    Result.getOrThrow(
      validateDraft(form, { count: "8", notify: "false", ratio: "1.25", policy: "urgent" }),
    ),
  ).toEqual({ tag: "Configure", fields: { count: 8, notify: false, ratio: 1.25, policy: "urgent" } })
  for (const count of ["", "  ", "1.5", "Infinity", "0x11", "0", "2e1000"])
    expect(Result.isFailure(validateDraft(form, { count, notify: "true" }))).toBe(true)
  expect(Result.isFailure(validateDraft(form, { count: "1", notify: "1" }))).toBe(true)
  expect(Result.isFailure(validateDraft(form, { count: "1", notify: "true", policy: "root" }))).toBe(true)
})
it("keeps complex shapes in a JSON editor and rejects malformed, non-object or excess payloads", () => {
  const form = eventForm("Import", schemas.Import)
  expect(form.raw).toBe(true)
  expect(Result.getOrThrow(validateDraft(form, { json: '{"items":["a"]}' })).fields).toEqual({
    items: ["a"],
  })
  for (const json of [
    "[",
    "null",
    "[]",
    '{"items":true}',
    '{"items":[1]}',
    '{"items":[],"ghost":2}',
    '{"items":[],"_tag":"Assign"}',
    '{"items":[],"__proto__":1}',
  ])
    expect(Result.isFailure(validateDraft(form, { json }))).toBe(true)
  expect(Result.getOrThrow(validateDraft(eventForm("Custom"), { json: '{"n":{"k":1}}' }))).toEqual({
    tag: "Custom",
    fields: { n: { k: 1 } },
  })
})

const frame = Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
const mount = Effect.fnUntraced(function* (send: SendEvent) {
  const props = { acceptedEvents: events, liveHeadSeq: 101, schemas, onSend: send }
  const page = yield* HtmlServer.renderToHtml(EventControls, props)
  if (page.failures.length > 0) throw new Error(JSON.stringify(page.failures))
  const host = document.createElement("main")
  document.body.append(host)
  yield* Effect.addFinalizer(() => Effect.sync(() => host.remove()))
  host.innerHTML = page.html
  const root = yield* HtmlHydrate.hydrateEffect(EventControls, props, host, page.state)
  yield* root.adopted
  const select = host.querySelector("select")
  if (select?.selectedOptions[0]?.textContent !== "Choose…")
    throw new Error("The form chose an event itself.")
  select.value = "Assign"
  select.dispatchEvent(new Event("change", { bubbles: true }))
  yield* frame
  const input = host.querySelector("input")
  const form = host.querySelector("form")
  if (!input || !form) throw new Error("The server did not supply the event fields.")
  const edit = (value: string) => {
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  return { host, root, input, select, edit, submit, props }
})

it.effect(
  "links field errors, focuses a real schema-driven editor and sends only to the latest live head",
  () =>
    Effect.gen(function* () {
      const sent: ManualSendRequest[] = []
      const { host, root, input, submit, edit, props, select } = yield* mount((request) => {
        sent.push(request)
      })
      expect(host.textContent).toContain("Targets LIVE head (#101)")
      expect(submit()).toBe(false)
      yield* frame
      expect(sent).toEqual([])
      expect(input.getAttribute("aria-invalid")).toBe("true")
      const description = input.getAttribute("aria-describedby")
      expect(description && document.getElementById(description)?.textContent).toContain("Required")
      edit("Ada")
      yield* frame
      expect(input.getAttribute("aria-invalid")).toBe("false")
      root.setProps({ ...props, liveHeadSeq: 102 })
      yield* frame
      expect(host.textContent).toContain("Targets LIVE head (#102)")
      expect(input.value).toBe("Ada")
      submit()
      yield* frame
      yield* frame
      expect(sent).toEqual([{ tag: "Assign", fields: { owner: "Ada" } }])
      expect(input.value).toBe("")
      select.value = "Import"
      select.dispatchEvent(new Event("change", { bubbles: true }))
      yield* frame
      const editor = host.querySelector("textarea")
      if (!editor) return expect.fail("missing JSON field")
      editor.value = '{"items":[],"unknown":"value"}'
      editor.dispatchEvent(new Event("input", { bubbles: true }))
      yield* frame
      submit()
      yield* frame
      expect(editor.getAttribute("aria-invalid")).toBe("true")
      expect(host.textContent).toContain("Unexpected field")
      expect(sent).toHaveLength(1)
    }),
)

it.effect("sends nothing until the user has chosen an event", () =>
  Effect.gen(function* () {
    const sent: string[] = []
    const events = (...tags: string[]) =>
      tags.map((tag) => new ReadModel.AcceptedEventFact({ tag, candidates: [] }))
    const props = {
      acceptedEvents: events(),
      liveHeadSeq: 0,
      onSend: ({ tag }: ManualSendRequest) => {
        sent.push(tag)
      },
    }
    const page = yield* HtmlServer.renderToHtml(EventControls, props)
    const host = document.createElement("main")
    document.body.append(host)
    yield* Effect.addFinalizer(() => Effect.sync(() => host.remove()))
    host.innerHTML = page.html
    const root = yield* HtmlHydrate.hydrateEffect(EventControls, props, host, page.state)
    yield* root.adopted
    const select = host.querySelector("select")!
    const submit = () =>
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    expect(select.selectedOptions[0]?.textContent).toBe("No accepted events")
    submit()
    // The accepted events arrive, then change, before the user has chosen one.
    for (const tags of [["Pause", "Cancel"], ["Cancel"]]) {
      root.setProps({ ...props, liveHeadSeq: 5, acceptedEvents: events(...tags) })
      yield* frame
      expect(select.selectedOptions[0]?.textContent).toBe("Choose…")
      expect(host.querySelector("button")?.disabled).toBe(true)
      submit()
      yield* frame
      expect(sent).toEqual([])
    }
    select.value = "Cancel"
    select.dispatchEvent(new Event("change", { bubbles: true }))
    yield* frame
    submit()
    yield* frame
    yield* frame
    expect(sent).toEqual(["Cancel"])
  }),
)

it.effect("retains the exact draft on throw and rejection, then clears on a resolved Refused receipt", () =>
  Effect.gen(function* () {
    let attempt = 0
    const { host, edit, input, submit } = yield* mount(() => {
      if (++attempt === 1) throw new Error("not connected")
      if (attempt === 2) return Promise.reject(new Error("lost receipt"))
      return Promise.resolve({ _tag: "Refused" })
    })
    edit("Grace")
    yield* frame
    for (let i = 0; i < 2; i++) {
      submit()
      yield* frame
      yield* frame
      expect(input.value).toBe("Grace")
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("draft is still here")
    }
    submit()
    yield* frame
    yield* frame
    expect(attempt).toBe(3)
    expect(input.value).toBe("")
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Refused")
  }),
)

it.effect("never clears an edit made after submission on a late acknowledgement", () =>
  Effect.gen(function* () {
    let acknowledge: () => void = () => expect.fail("missing acknowledgement")
    const ack = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    let deliveries = 0
    const { host, edit, input, submit } = yield* mount(() => {
      deliveries++
      return ack
    })
    edit("First")
    yield* frame
    const button = host.querySelector("button")
    if (!button) return expect.fail("missing submit button")
    button.focus()
    submit()
    submit()
    yield* frame
    expect(button.getAttribute("aria-disabled")).toBe("true")
    expect(button.disabled).toBe(false)
    expect(document.activeElement).toBe(button)
    edit("Second")
    yield* frame
    acknowledge()
    yield* frame
    yield* frame
    expect(deliveries).toBe(1)
    expect(input.value).toBe("Second")
  }),
)

it.effect("renders all delivery outcomes and attempts separately from committed rows", () =>
  Effect.gen(function* () {
    const states: WorkbenchOutboxItem["status"][] = [
      "pending",
      "delivering",
      "delivered",
      "refused",
      "exhausted",
    ]
    const items = states.map((status, index) => ({
      id: status,
      kind: "Send",
      destination: "worker/7",
      seq: 22,
      status,
      attempts: index + 1,
      ...(index === 4 && { lastError: "Mailbox unavailable" }),
    }))
    const page = yield* HtmlServer.renderToHtml(EventOutbox, { items })
    expect(page.failures).toEqual([])
    const host = document.createElement("main")
    host.innerHTML = page.html
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0)
    const rows = [...host.querySelectorAll("li")]
    expect(rows).toHaveLength(5)
    for (const [i, status] of states.entries()) {
      const row = rows[i]
      expect(row?.textContent).toContain(status)
      expect(row?.textContent).toContain("worker/7")
      expect(row?.textContent).toContain("#22")
      expect(row?.textContent).toContain(`${i + 1} attempt`)
      expect(row?.querySelector("[data-status]")?.textContent).not.toBe(status)
    }
    expect(rows[4]?.textContent).toContain("Mailbox unavailable")
  }),
)

it("keeps shortcuts out of editors, and dismisses disclosures before chart commands", () => {
  const state = { shortcuts: true, controls: true, pinned: true, anatomyId: "state:Active", selectedSeq: 2 }
  expect(shortcutFor("Escape", state, true)).toBe("close-shortcuts")
  expect(shortcutFor("Escape", { ...state, shortcuts: false })).toBe("close-controls")
  expect(shortcutFor("s", state, true)).toBeUndefined()
  expect(shortcutFor("?", state, true)).toBeUndefined()
})
