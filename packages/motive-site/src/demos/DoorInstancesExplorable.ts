import { projectAcceptedEventTags } from "@radiantops/motive-ui/ReadModel"
import { Effect, Schema } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { DoorChart } from "../lessons/wave2a/charts/door.js"
import {
  createDoorLab,
  dispatchDoorLab,
  disposeDoorLab,
  events,
  readDoors,
  starts,
  type DoorLab,
} from "./doorInstances/runtime.js"
import { styles } from "./doorInstances/styles.js"

type UI = SiteView<string>
type Readings = ReturnType<typeof readDoors>
type Handle = "front" | "secondFront" | "back"

function button(
  h: UI,
  command: string,
  label: string,
  options: { pressed?: boolean; primary?: boolean } = {},
) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": options.pressed === undefined ? undefined : options.pressed ? "true" : "false",
      "data-primary": options.primary ? "true" : undefined,
    })
    .on("click", command)
    .children(label)
}

function handle(h: UI, name: Handle, reading: Readings[Handle]) {
  return h.div
    .class("di-handle")
    .attr("data-handle", name)
    .children(
      h.strong(name),
      h.span
        .attr("data-state", reading._tag)
        .children(reading._tag === "Unborn" ? reading.errorTag : `#${reading.seq} · ${reading.leaf}`),
    )
}

function column(h: UI, lab: DoorLab, readings: Readings, name: "front" | "back") {
  const front = name === "front"
  const frame = readings[name]
  const id = lab[name].id
  const active = lab.activeFrontHandle
  const unborn = frame._tag === "Unborn"
  const start = (key: keyof typeof starts) =>
    button(h, key, `Start ("${starts[key]}")`, { primary: unborn })
  const enabled = unborn ? [] : projectAcceptedEventTags(DoorChart, frame.configuration)
  const latest = front && lab.log.find((entry) => entry.door === "front")
  return h.section
    .class("di-door")
    .attr("aria-label", id)
    .children(
      h.div.class("di-title").children(
        h.h3(id),
        h.strong
          .class("di-state")
          .attr("data-state", frame._tag)
          .children(unborn ? "Unborn" : `Running · "${frame.location}"`),
      ),
      h.div
        .class("di-path")
        .children(
          unborn
            ? "No snapshot yet"
            : "[" + frame.configuration.map((path) => JSON.stringify(path)).join(", ") + "]",
        ),
      h.div
        .class("di-handles")
        .children(handle(h, name, frame), front && handle(h, "secondFront", readings.secondFront)),
      front &&
        lab.front !== lab.secondFront &&
        h.div.class("di-note").children("front !== secondFront · same ID"),
      front
        ? h.div
            .class("di-options")
            .attrs({ role: "group", "aria-label": "Front handle" })
            .children(
              button(h, "use-front", "via front", { pressed: active === "front" }),
              button(h, "use-second", "via secondFront", { pressed: active === "secondFront" }),
            )
        : h.div.class("di-via").children("via back"),
      h.div
        .class("di-start")
        .children(
          front ? [start("start-front-lobby"), start("start-front-dock")] : start("start-back-alley"),
        ),
      button(h, name + "-read", "Read snapshot"),
      h.div
        .class("di-actions")
        .children(
          events.map((tag) => button(h, name + ":" + tag, tag, { primary: enabled.includes(tag) })),
        ),
      front &&
        h.div
          .class("di-feedback")
          .attr("aria-hidden", "true")
          .children(
            latest && [
              h.span(latest.call.split("({")[0]!),
              " → ",
              h.strong.attr("data-tone", latest.tone).children(latest.result.split(" (")[0]!),
            ],
          ),
    )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("DoorInstancesCursor")({}) {
  #lab = createDoorLab()
  get current() {
    return this.#lab
  }
  dispatch(command: string) {
    this.#lab = dispatchDoorLab(this.#lab, command)
  }
}
const Lifetime = Mount.make(
  "DoorInstancesLifetime",
  { args: { cursor: Cursor } },
  (_node: HTMLElement, { cursor }) =>
    Effect.callback<never>(() => Effect.sync(() => disposeDoorLab(cursor.current))),
)
const title = "Three handles across two door instances"
const Panel = Html.component({
  name: "DoorInstances",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const lab = cursor.current
    const readings = readDoors(lab)
    return h.div
      .class("di-panel")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "doorInstances" })
      .onMount(Lifetime({ cursor }))
      .children(
        h.div
          .class("di-bar")
          .children(
            h.div.children(
              h.strong("DoorChart registered once"),
              h.span("StatechartEngine.layerMemory"),
              h.strong(readings.runningCount + " running"),
              h.span.class("di-topology").children("Door: Closed (Locked ⇄ Unlocked) ⇄ Open"),
            ),
            button(h, "Reset", "Reset"),
          ),
        h.div
          .class("di-grid")
          .children(column(h, lab, readings, "front"), column(h, lab, readings, "back")),
        h.div
          .class("di-log")
          .attrs({ role: "status", "aria-label": "Engine calls", "aria-atomic": "false" })
          .children(
            lab.log.map(({ call, result, tone }) =>
              h.div.children(h.span(call), " → ", h.strong.attr("data-tone", tone).children(result)),
            ),
          ),
      )
  },
})

export const doorInstancesExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    'All three handles (`front`, `secondFront`, and `back`) start unborn on `StatechartEngine.layerMemory` and report `InstanceNotStarted` on snapshot reads and `NotStarted` on sends before `start`. Starting `front-door` with `"Main lobby"` returns `Started` at `#1` (`Closed.Locked`) and brings both `front` and `secondFront` into sync while `back-door` stays unborn. Repeating `start` with `"Main lobby"` returns `AlreadyStarted` without changing `seq`, while `"Loading dock"` fails with `InputMismatch`. After starting `back-door`, sending `UnlockDoor` through either front handle advances both to `#2` (`Closed.Unlocked`) while `back-door` remains at `#1` (`Closed.Locked`).',
  render: (h, key) => Panel(h, { key, props: {} }),
}
