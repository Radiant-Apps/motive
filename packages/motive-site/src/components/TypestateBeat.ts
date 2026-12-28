import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import { typeChecks, underlined, type TypeCheckId } from "../data/typeChecks.js"
import { tokenizeTypeScript } from "./CodeFrame.js"
import type { SiteView } from "./Html.js"
import { isometric, type Spot } from "./isometric.js"
import { tabList } from "./Tabs.js"

const ids = ["read", "enter", "finish"] as const satisfies readonly TypeCheckId[]
const Check = Schema.Literals(ids)
type Check = typeof Check.Type
const Message = Schema.Literals([...ids, "Toggle"])
type Message = typeof Message.Type
const Model = Schema.Struct({ check: Check, fixed: Schema.Boolean })

const copy: Readonly<
  Record<
    Check,
    { readonly mistake: string; readonly broken: readonly string[]; readonly fixed: readonly string[] }
  >
> = {
  read: {
    mistake: "Read the wrong state",
    broken: ["Idle", " has no room to read. Only ", "Connected", " does."],
    fixed: ["", "Inside ", "Live", " or ", "Muted", ", the room is always a ", "string", "."],
  },
  enter: {
    mistake: "Enter without its data",
    broken: ["Connected", " needs a room and a bitrate before the call can enter it."],
    fixed: ["", "Both fields are there from the moment the call connects."],
  },
  finish: {
    mistake: "Forget an outcome",
    broken: ["", "The audio can drop, and nothing says where the call goes next."],
    fixed: ["", "Both endings lead somewhere, so no outcome goes unhandled."],
  },
}

const slab = 0.34
const tall = 0.95
const top = slab + tall
const lane = 1.1
const back = -1.05
/** The row the fields stand in, behind the lane the ball runs in. */
const shelf = -1.65
/** The three states stand in the order a call meets them, with a gap at each border. */
const idle = { x: -7, hx: 1.75, hz: 2.2 }
const connected = { x: 0.55, hx: 4.6, hz: 2.75 }
const ended = { x: 8, hx: 1.65, hz: 2.2 }
const live = -2.6
const muted = 0.1

/** The call with one mistake in it, or none. The ball rests as far as TypeScript lets it go. */
function drawing(h: SiteView<Message>, check: Check, fixed: boolean) {
  const iso = isometric(h, { scale: 40, x: 367, y: 236, id: h.id("iso") })
  const on = (...marks: readonly Check[]) => fixed || !marks.includes(check)
  const tile = ({ x, hx, hz }: typeof idle, name: string, from = 0.42) => [
    ...iso.shadow({ x, hx: hx + 0.1, hz: hz + 0.1 }, slab),
    ...iso.solid({ x, hx, hz, y: slab, h: tall, r: 0.36 }),
    iso.engrave(name, [x - hx + from, slab + 0.26, hz], 0.66),
  ]
  // Every field has a socket cut for it. The name shows in the socket until the field is seated.
  const field = (name: string, x: number, hx: number) => {
    const box = { x, z: shelf, hx, hz: 0.55, r: 0.16 }
    return [
      iso.ghost({ ...box, y: top, h: 0.9 }),
      !on("enter") && iso.inscribe(name, [x - hx + 0.2, top, box.z + 0.2], 0.52),
      h.g
        .class("iso-part")
        .attr("data-in", on("enter") ? "true" : "false")
        .children(
          ...iso.shadow(box, top),
          ...iso.solid({ ...box, y: top, h: 0.9, material: "enamel" }),
          iso.engrave(
            name,
            [x - hx + 0.24, top + 0.27, box.z + box.hz],
            0.6,
            "iso-engraving iso-on-enamel",
          ),
        ),
    ]
  }
  // Brass fills the gap, and a key on top holds the two states together.
  const bridge = (x: number, z: number) =>
    iso.solid({ x, z, hx: 0.62, hz: 0.62, y: slab, h: tall, r: 0.02, material: "brass" })
  const entry = (idle.x + idle.hx + connected.x - connected.hx) / 2
  const exit = (connected.x + connected.hx + ended.x - ended.hx) / 2
  const rest: Record<Check, readonly [stopped: Spot, moved: Spot]> = {
    read: [
      [-7.2, top, lane],
      [live, top, lane],
    ],
    enter: [
      [entry - 0.72, top, lane],
      [live, top, lane],
    ],
    finish: [
      [4.55, top, lane],
      [ended.x, top, 0],
    ],
  }
  const reads = check === "read"
  const path = fixed
    ? [[live, top, lane - 0.5] as Spot, [live, top, shelf + 0.55] as Spot]
    : [
        [-7.2, top, lane - 0.5] as Spot,
        [-7.2, top, shelf] as Spot,
        [idle.x + idle.hx, top, shelf] as Spot,
        [entry, top, shelf] as Spot,
      ]
  const halt = "translate(" + iso.place([entry, top, shelf]).join(" ") + ")"
  const marks: Record<Check, readonly [Spot, number]> = {
    read: [[entry, top, shelf], -92],
    enter: [[entry, top, lane + 0.62], 120],
    finish: [[exit, top, lane + 0.62], 120],
  }
  return h.svg
    .class("iso")
    .attrs({
      viewBox: "0 0 760 480",
      "aria-hidden": "true",
      "data-check": check,
      "data-fixed": String(fixed),
    })
    .children(
      iso.defs,
      ...iso.shadow({ x: 0.45, hx: 9.8, hz: 3.6 }),
      ...iso.solid({ x: 0.45, hx: 9.7, hz: 3.5, h: slab }),
      ...[-8.9, 9.8].flatMap((x) => [...iso.screw([x, slab, -3.1]), ...iso.screw([x, slab, 3.1])]),
      ...tile(idle, "Idle"),
      ...bridge(entry, lane),
      ...tile(connected, "Connected", 1),
      ...bridge(exit, back),
      !on("finish") && iso.ghost({ x: exit, z: lane, hx: 0.6, hz: 0.62, y: slab, h: tall, r: 0.06 }),
      h.g
        .class("iso-part")
        .attr("data-in", on("finish") ? "true" : "false")
        .children(...bridge(exit, lane)),
      ...tile(ended, "Ended"),
      iso.dovetail([entry, top, lane]),
      iso.dovetail([exit, top, back]),
      iso.dovetail([exit, top, lane], on("finish") ? "iso-key" : "iso-ghost"),
      ...iso.groove("entry", top, 0.4, [
        [
          [-7.2, lane],
          [muted, lane],
        ],
        [[-7.2, lane], [-7.2, lane], 0.58],
        [[live, lane], [live, lane], 0.58],
        [[muted, lane], [muted, lane], 0.58],
      ]),
      ...iso.groove("exit", top, 0.4, [
        [
          [4.1, back],
          [ended.x, back],
        ],
        [
          [ended.x, back],
          [ended.x, on("finish") ? lane : 0],
        ],
        [
          [4.1, lane],
          [on("finish") ? ended.x : 4.55, lane],
        ],
      ]),
      ...iso.bowl([ended.x, top, 0], 1),
      iso.inscribe("Live", [live - 0.62, top, 2.32], 0.52),
      iso.inscribe("Muted", [muted - 0.85, top, 2.32], 0.52),
      iso.inscribe("Done", [3.92, top, 0.08], 0.46),
      iso.inscribe("Error", [3.72, top, 2.24], 0.46),
      ...field("room", -2.7, 1),
      ...field("bitrate", -0.2, 1.25),
      ...iso.shadow({ x: 2.85, z: 0.02, hx: 0.95, hz: 1.7 }, top),
      ...iso.solid({ x: 2.85, z: 0.02, hx: 0.9, hz: 1.65, y: top, h: 0.7, r: 0.2, material: "steel" }),
      iso.engrave("Audio", [2.16, top + 0.18, 1.67], 0.52, "iso-engraving iso-on-steel"),
      reads && iso.rule("iso-wire", ...path),
      reads &&
        !fixed &&
        h.path.class("iso-stop").attr("d", "M-4.5 -4.5 4.5 4.5M4.5 -4.5 -4.5 4.5").attr("transform", halt),
      h.g.key(check).children(iso.ball(rest[check][fixed ? 1 : 0], 0.4)),
      h.g
        .class("iso-part")
        .attr("data-in", on("enter") ? "false" : "true")
        .children(
          ...iso.solid({
            x: entry,
            z: lane,
            hx: 0.13,
            hz: 0.72,
            y: top,
            h: 0.85,
            r: 0.1,
            material: "steel",
          }),
        ),
      ...ids.flatMap((id, index) => {
        const [spot, reach] = marks[id]
        const [x, y] = iso.place(spot)
        return [
          h.path
            .class("iso-callout")
            .attr("d", `M${x} ${y + Math.sign(reach) * 9}V${y + reach - Math.sign(reach) * 13}`),
          h.g
            .class("iso-gate")
            .attrs({ "data-on": id === check ? "" : undefined, transform: `translate(${x} ${y + reach})` })
            .children(
              h.circle.attr("r", "13"),
              h
                .el("text")
                .attrs({ "text-anchor": "middle", y: "4.6", "font-size": "13" })
                .children(String(index + 1)),
            ),
        ]
      }),
    )
}

/** The passage as TypeScript sees it: one underline, or the lines that made it go away. */
function passage(h: SiteView<Message>, check: Check, fixed: boolean) {
  const { broken, fixed: repaired } = typeChecks[check]
  const { code, start, end } = underlined(fixed ? repaired : broken)
  const before = new Set(underlined(broken).code.split("\n"))
  let offset = 0
  return tokenizeTypeScript(code).map((line) => {
    const from = offset
    const text = line.map((token) => token.text).join("")
    offset += text.length + 1
    const wrong = start >= from && start < offset
    let at = from
    return h.span
      .class("ms-row")
      .attr("data-line", wrong ? "wrong" : fixed && !before.has(text) ? "fresh" : undefined)
      .children(
        line.map(({ kind, text }) => {
          const token = h.span.attr("data-token", kind).children(text)
          const marked = at >= start && at < end
          at += text.length
          return marked ? h.el("u").children(token) : token
        }),
        "\n",
      )
  })
}

/** Data on the state that owns it, and what TypeScript says to anyone who forgets. */
export const TypestateBeat = Html.component({
  name: "MotiveTypestateBeat",
  props: Schema.Struct({}),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: () => ({ check: "read" as const, fixed: false }),
  update: ({ model }, next) =>
    next === "Toggle"
      ? { ...model, fixed: !model.fixed }
      : next === model.check
        ? model
        : { check: next, fixed: false },
  view(h, { check, fixed }) {
    const { code, law } = typeChecks[check]
    // A narrow screen breaks the law after its name, not inside it.
    const [name, ...rest] = law.split("<")
    const words = copy[check][fixed ? "fixed" : "broken"]
    return h.section
      .class("ms-beat", "ms-types")
      .attr("aria-labelledby", h.id("title"))
      .children(
        h.header
          .class("ms-beat-head")
          .children(
            h.h2.attr("id", h.id("title")).children("Data lives on the state that owns it."),
            h.p.children(
              "Motive scopes data to the states where it actually exists, not a flat context bag full of ",
              h.code("undefined"),
              ". Read a field from the wrong state, enter a state without its data, or leave an activity outcome unhandled, and TypeScript stops you at compile time.",
            ),
          ),
        h.div.class("ms-types-figure").children(drawing(h, check, fixed)),
        h.div.class("ms-types-bench").children(
          tabList<Message, Check>(h, {
            label: "Mistakes TypeScript catches",
            tabs: ids.map((id, index) => [
              id,
              [h.span.class("ms-types-number").children(String(index + 1)), copy[id].mistake],
            ]),
            selected: check,
          }),
          h.div
            .class("ms-types-panel")
            .attrs({
              id: h.id("panel"),
              role: "tabpanel",
              "aria-labelledby": h.id("tab", check),
              "data-fixed": fixed ? "" : undefined,
            })
            .children(
              h.pre.children(h.code.children(passage(h, check, fixed))),
              h.div.class("ms-types-verdict").children(
                h.div
                  .attr("role", "status")
                  .children(
                    h.p
                      .class("ms-types-count")
                      .children(h.strong(fixed ? "0 errors" : "1 error"), !fixed && h.code(code)),
                    h.p.children(words.map((word, index) => (index % 2 ? word : word && h.code(word)))),
                  ),
                !fixed && h.code.class("ms-types-law").children(name + "<", h.wbr, rest.join("<")),
                h.button
                  .class("ms-chip")
                  .attr("type", "button")
                  .on("click", "Toggle")
                  .children(fixed ? "Break it again" : "Fix it"),
              ),
            ),
        ),
        h.p.class("ms-beat-foot").children(
          "State-scoped data, entry requirements, and outcome exhaustiveness are all enforced in TypeScript with zero codegen. ",
          h.a
            .attr(
              "href",
              SiteRoute.DocsLesson.href({
                params: { section: "data-and-queries", slug: "query-option" },
              }),
            )
            .children("Read Typestate Queries →"),
        ),
      )
  },
})
