import { Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  AddItem,
  Dispatch,
  Packing,
  Seal,
  Sealed,
  evaluatePlacement,
  sendShipment,
  startShipment,
} from "./queryFn/shipment.js"
import { styles } from "./queryFn/styles.js"

const title = "Query.fn parameters and anchor proofs"
const placements = ["strict", "optional", "invalid"] as const
const Placement = Schema.Literals(placements)
const Message = Schema.Union([
  Schema.TaggedStruct("Send", { action: Schema.Literals(["AddItem", "Seal", "Dispatch"]) }),
  Schema.TaggedStruct("Carrier", { value: Schema.String }),
  Schema.TaggedStruct("MaxWeight", { value: Schema.Int }),
  Schema.TaggedStruct("Preset", { carrier: Schema.String, maxWeightKg: Schema.Int }),
  Schema.TaggedStruct("Placement", { value: Placement }),
  Schema.TaggedStruct("Reset", {}),
])
type UI = SiteView<typeof Message.Type>

const presets = [
  { carrier: "Air Express", maxWeightKg: 10 },
  { carrier: "Ground", maxWeightKg: 25 },
] as const

// Each mount starts the same simulation as SSR without serializing its executable chart.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("QueryFnCursor")({}) {
  run = startShipment()
}

const initial = () =>
  ({
    cursor: new Cursor(),
    ...presets[0],
    placement: "strict",
    lastOutcome: "Initial",
    revision: 0,
  }) as const

function button(h: UI, message: typeof Message.Type, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command":
        message._tag === "Send"
          ? message.action
          : message._tag === "Placement"
            ? message.value
            : message._tag,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", message)
    .children(message._tag === "Placement" ? [h.span(label), " ", h.span(message.value)] : label)
}

function showOption<A>(value: Option.Option<A>, format: (a: A) => string = String) {
  return Option.isSome(value) ? "Option.some(" + format(value.value) + ")" : "Option.none()"
}

function result(h: UI, name: string, args: string, value: string) {
  return h.div
    .class("qf-result")
    .children(
      h.div.class("qf-call").children(h.strong(name), "(", h.wbr, args, ")"),
      h.div.class("qf-value").children(value),
    )
}

function preview(selection: ReturnType<typeof evaluatePlacement>, limit: number) {
  if (!selection) return "Compile-time error"
  if (selection.placement === "optional") {
    if (Option.isNone(selection.headroom)) return "Warehouse inactive"
    const { headroomKg } = selection.headroom.value
    return Option.isSome(headroomKg) ? "Headroom: " + headroomKg.value + " kg" : "Packing inactive"
  }
  return Option.isSome(selection.fits)
    ? "fitsCarrierLimit(" + limit + ") → " + selection.fits.value
    : "Packing inactive"
}

function readout(
  h: UI,
  selection: ReturnType<typeof evaluatePlacement>,
  carrier: string,
  maxWeightKg: number,
) {
  const name = JSON.stringify(carrier)
  if (!selection)
    return h.div
      .class("qf-invalid")
      .children(
        h.div.class("qf-call").children("buildSealRecord(", h.wbr, name, ")"),
        h.div
          .class("qf-diagnostic")
          .children("StrictReadMustBeProvablyActive", h.wbr, '<"Packing", "perspective">'),
        h.div("Not evaluated (compile-time rejection)"),
      )
  const strict = selection.placement === "strict"
  return h.div.class("qf-reading").children(
    h.div
      .class("qf-proof")
      .children(
        strict
          ? "✓ Type checks (strict: Shipment | Warehouse | Packing)"
          : "✓ Type checks (strict: Shipment | Warehouse, optional: Packing)",
      ),
    strict
      ? [
          result(
            h,
            "buildSealRecord",
            name,
            showOption(
              selection.record,
              ({ carrier, manifest, grossKg }) =>
                "{\n  carrier: " +
                JSON.stringify(carrier) +
                ",\n  manifest: " +
                JSON.stringify(manifest) +
                ",\n  grossKg: " +
                grossKg +
                "\n}",
            ),
          ),
          result(h, "fitsCarrierLimit", String(maxWeightKg), showOption(selection.fits)),
        ]
      : result(
          h,
          "warehouseHeadroom",
          name + ", " + maxWeightKg,
          showOption(
            selection.headroom,
            ({ label, grossKg, headroomKg }) =>
              "{\n  label: " +
              JSON.stringify(label) +
              ",\n  grossKg: " +
              showOption(grossKg) +
              ",\n  headroomKg: " +
              showOption(headroomKg) +
              "\n}",
          ),
        ),
  )
}

const Panel = Html.component({
  name: "ShipmentQueryFnExplorable",
  props: Schema.Struct({}),
  model: Schema.Struct({
    cursor: Cursor,
    carrier: Schema.String,
    maxWeightKg: Schema.Int,
    placement: Placement,
    lastOutcome: Schema.Literals(["Initial", "Handled", "Refused"]),
    revision: Schema.Int,
  }),
  message: Message,
  restore: false,
}).make({
  init: initial,
  update: ({ model }, message) => {
    switch (message._tag) {
      case "Reset":
        return initial()
      case "Placement":
        return { ...model, placement: message.value }
      case "Carrier":
        return { ...model, carrier: message.value }
      case "MaxWeight":
        return { ...model, maxWeightKg: message.value }
      case "Preset":
        return { ...model, carrier: message.carrier, maxWeightKg: message.maxWeightKg }
      case "Send": {
        const event =
          message.action === "AddItem"
            ? AddItem.make({ weightKg: 3 })
            : message.action === "Dispatch"
              ? Dispatch.make({})
              : Seal.make({ carrier: model.carrier, maxWeightKg: model.maxWeightKg })
        const next = sendShipment(model.cursor.run, event)
        model.cursor.run = next.run
        return { ...model, lastOutcome: next.outcome, revision: model.revision + 1 }
      }
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, carrier, maxWeightKg, placement, lastOutcome }) {
    const { snapshot } = cursor.run
    const packing = Option.isSome(snapshot.at(Packing))
    const sealed = Option.isSome(snapshot.at(Sealed))
    const selection = evaluatePlacement(snapshot, placement, carrier, maxWeightKg)
    const seq = "Snapshot #" + snapshot.seq
    return h.div
      .class("qf-instrument")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "query-fn" })
      .children(
        h.div
          .class("qf-preview")
          .children(
            h.strong(packing ? "Packing" : sealed ? "Sealed" : "Dispatched"),
            h.span(preview(selection, maxWeightKg)),
          ),
        h.div.class("qf-params").children(
          h.label(
            "carrier",
            h.input
              .attrs({
                type: "text",
                autocomplete: "off",
                spellcheck: "false",
              })
              .value(carrier)
              .on("input", ({ value }) => ({ _tag: "Carrier", value })),
          ),
          h.label(
            h.span("maxWeightKg", h.strong.attr("aria-hidden", "true").children(maxWeightKg + " kg")),
            h.input
              .attrs({
                type: "range",
                min: "4",
                max: "30",
                step: "1",
                "aria-valuetext": maxWeightKg + " kg",
              })
              .value(String(maxWeightKg))
              .on("input", ({ value }) => ({ _tag: "MaxWeight", value: Number(value) })),
          ),
          h.div
            .class("qf-presets")
            .children(
              presets.map((preset) =>
                button(
                  h,
                  { _tag: "Preset", ...preset },
                  preset.carrier + " (" + preset.maxWeightKg + " kg)",
                  true,
                  carrier === preset.carrier && maxWeightKg === preset.maxWeightKg,
                ),
              ),
            ),
        ),
        h.div.class("qf-bar").children(
          h.div
            .class("qf-actions")
            .children(
              button(h, { _tag: "Send", action: "AddItem" }, "AddItem (+3 kg)", packing),
              button(
                h,
                { _tag: "Send", action: "Seal" },
                "Seal (" + (carrier || "carrier") + ", ≤ " + maxWeightKg + " kg)",
                packing && carrier.trim().length > 0,
              ),
              button(h, { _tag: "Send", action: "Dispatch" }, "Dispatch", sealed),
              button(h, { _tag: "Reset" }, "Reset"),
            ),
          h.div
            .class("qf-status")
            .attr("role", "status")
            .children(
              h.strong(seq),
              h.span
                .attr("data-outcome", lastOutcome)
                .children(
                  lastOutcome === "Refused" ? "Refused: fitsCarrierLimit returned false" : lastOutcome,
                ),
            ),
        ),
        h.div.class("qf-pair").children(
          h.div.class("qf-states").children(
            h.strong("Active states"),
            snapshot.states.map((state, i) => {
              const tag = snapshot.program.nodes[snapshot.active[i]!]!.tag
              const fields =
                "value" in state && typeof state.value === "object" && state.value ? state.value : state
              return h.div
                .class("qf-branch")
                .key(tag)
                .children(
                  h.strong(tag),
                  Object.entries(fields)
                    .filter(([k]) => k !== "_tag")
                    .map(([key, value]) => h.div.children(key + ": ", h.span(JSON.stringify(value)))),
                )
            }),
          ),
          h.div.class("qf-output").children(
            h.div
              .class("qf-options")
              .attrs({ role: "group", "aria-label": "Query placement" })
              .children(
                placements.map((value) =>
                  button(
                    h,
                    { _tag: "Placement", value },
                    value === "strict" ? "at(Packing)" : "at(Warehouse)",
                    true,
                    value === placement,
                  ),
                ),
              ),
            h.div
              .class("qf-live")
              .attr("role", "status")
              .children(
                placement === "invalid"
                  ? h.strong("ShipmentChart.at(Warehouse)", h.wbr, ".select(...) · Compile-time error")
                  : h.strong("Selection.option · " + seq),
                readout(h, selection, carrier, maxWeightKg),
              ),
          ),
        ),
      )
  },
})

export const queryFnExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
