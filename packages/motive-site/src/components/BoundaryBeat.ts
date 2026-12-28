import { Effect, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import type { SiteView } from "./Html.js"
import { cartridge, isometric } from "./isometric.js"

/** Before the Activity, during it, and after. Only the middle one holds a token. */
const Phase = Schema.Literals(["Waiting", "Running", "Released"])
type Phase = typeof Phase.Type

class Charge extends Command.Service<Charge>()("@radiantops/motive-site/RunCharge", {
  args: {},
  mode: "switch",
  success: Phase,
}) {}
// Long enough to look from one plate to the other.
const charge = Charge.toLayer(() => Effect.as(Effect.sleep(1800), "Released" as const))

const guarantees = [
  ["Forget the provider's Layer", "Your code does not compile"],
  ["Bind a provider that is not active", "Your code does not compile"],
  ["Start a machine nobody provides for", "Refused before its first step"],
  ["Leave a key open in a child machine", "Its parent can provide it"],
] as const

const tall = 0.95
const plate = { hx: 3.6, hz: 3 }
const left = -4.7
const right = 4.7

/** What is saved stands on one plate and what is live on the other. Only the key crosses. */
function drawing(h: SiteView<Phase>, phase: Phase) {
  const open = phase === "Running"
  const iso = isometric(h, { scale: 38, x: 330, y: 204, id: h.id("iso") })
  const token = { x: 2.95, z: 1.35, hx: 1.25, hz: 0.6, r: 0.16 }
  const vault = { x: 5.9, z: -0.95, hx: 1.7, hz: 1.35, r: 0.3 }
  const table = (x: number, name: string) => [
    ...iso.shadow({ ...plate, x }, -0.1),
    ...iso.solid({ ...plate, x, h: tall }),
    iso.engrave(name, [x - plate.hx + 0.42, 0.25, plate.hz], 0.68),
  ]
  const glass = (y: number, tallness: number) =>
    [
      [0, y, 3.5],
      [0, y, -3.5],
      [0, y + tallness, -3.5],
      [0, y + tallness, 3.5],
    ] as const
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 660 400", "aria-hidden": "true", "data-phase": phase })
    .children(
      iso.defs,
      ...table(left, "Checkpoint"),
      cartridge(h, iso, "saved", { x: left - 0.35, z: -0.95, y: tall, size: 0.82, thick: 0.5 }, "second"),
      ...iso.tape({ from: left - 3.1, to: left + 3.6, z: 2.05, y: tall, hang: 0.6, stamps: [left - 2.3] }),
      iso.inscribe('"stripe-prod"', [left - 1.65, tall, 2.25], 0.56, "iso-ink"),
      // The bridge carries the key and has no room for anything else.
      ...iso.solid({ z: -0.95, hx: 1.35, hz: 0.42, y: tall - 0.3, h: 0.3, r: 0.1, material: "brass" }),
      iso.rule("iso-wire", [left + 2.2, tall, -0.95], [0, tall, -0.95]),
      iso.face("iso-glass", ...glass(-0.2, 2.9)),
      ...table(right, "Provider"),
      ...iso.solid({
        x: 0.85,
        z: -0.95,
        hx: 0.6,
        hz: 0.42,
        y: tall - 0.3,
        h: 0.3,
        r: 0.1,
        material: "brass",
      }),
      iso.rule("iso-wire", [0.05, tall, -0.95], [vault.x - vault.hx, tall, -0.95]),
      ...iso.shadow(vault, tall),
      ...iso.solid({ ...vault, y: tall, h: 1.5, material: "steel" }),
      iso.ring([vault.x, tall + 1.5, vault.z], 0.72, "iso-seam"),
      h.g
        .class("iso-process")
        .attr("data-lit", open ? "true" : "false")
        .children(
          iso.ring([vault.x, tall + 1.5, vault.z], 0.42, "iso-bezel"),
          iso.ring([vault.x, tall + 1.5, vault.z], 0.28, "iso-lamp"),
        ),
      iso.ghost({ ...token, y: tall, h: 0.95 }),
      h.g
        .class("iso-part")
        .attr("data-in", open ? "true" : "false")
        .children(
          iso.rule(
            "iso-wire",
            [vault.x - 0.6, tall, vault.z + vault.hz],
            [vault.x - 0.6, tall, token.z],
            [token.x + token.hx, tall, token.z],
          ),
          ...iso.shadow(token, tall),
          ...iso.solid({ ...token, y: tall, h: 0.95, material: "enamel" }),
          iso.engrave(
            "token",
            [token.x - 0.92, tall + 0.3, token.z + token.hz],
            0.64,
            "iso-engraving iso-on-enamel",
          ),
        ),
    )
}

/** A key can be saved. What it opens cannot. */
export const BoundaryBeat = Component.provide(
  Html.component({
    name: "MotiveBoundaryBeat",
    props: Schema.Struct({}),
    model: Phase,
    message: Phase,
    restore: false,
  }).make({
    init: () => "Waiting" as const,
    update: ($, next) => (next === "Running" ? $.set(next).run(Charge.make({})) : next),
    view(h, phase) {
      const open = phase === "Running"
      return h.section
        .class("ms-beat", "ms-boundary")
        .attrs({ "aria-labelledby": h.id("title"), "data-phase": phase })
        .children(
          h.header
            .class("ms-beat-head")
            .children(
              h.h2.attr("id", h.id("title")).children("Save the key, not the secret."),
              h.p.children(
                "Secrets, sockets, and live handles should not end up in your database. Ask for one with ",
                h.code("Resource.Input"),
                " and the checkpoint saves only its key. A provider opens the real thing while the Activity runs, and closes it when the Activity ends or its state exits.",
              ),
            ),
          h.div.class("ms-boundary-figure").children(
            drawing(h, phase),
            h.div.class("ms-boundary-ledger").children(
              h.p.children(h.strong("In the checkpoint"), h.code('{ key: "stripe-prod" }')),
              h.p.children(
                h.strong("In memory"),
                h.code
                  .attr("data-open", open ? "" : undefined)
                  .children(open ? "token open" : phase === "Waiting" ? "nothing yet" : "token closed"),
              ),
              h.button
                .class("ms-chip")
                .attrs({ type: "button", "aria-disabled": open ? "true" : undefined })
                .on("click", () => (open ? undefined : ("Running" as const)))
                .children(
                  h.span.class("ms-beacon").attr("aria-hidden", "true"),
                  open ? "Running" : phase === "Waiting" ? "Run the Activity" : "Run it again",
                ),
              h.span
                .class("ms-sr-only")
                .attr("role", "status")
                .children(
                  open
                    ? "The provider opened the token. The checkpoint still holds only the key."
                    : phase === "Released"
                      ? "The Activity ended and the provider closed the token."
                      : "",
                ),
            ),
          ),
          h.dl
            .class("ms-outcomes")
            .children(guarantees.map(([term, detail]) => h.div.children(h.dt(term), h.dd(detail)))),
          h.p.class("ms-beat-foot").children(
            h.code("Resource.Output"),
            " does the same for results. Ordinary fields are saved as written, so keep secrets out of them. ",
            h.a
              .attr(
                "href",
                SiteRoute.DocsLesson.href({
                  params: { section: "resource-boundaries", slug: "overview" },
                }),
              )
              .children("Read Resource Boundaries →"),
          ),
        )
    },
  }),
  charge,
)
