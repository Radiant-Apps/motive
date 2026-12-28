import { createController } from "../../machine/controller.js"
import { createPlant, dryPress } from "../../machine/plant.js"
import { summary } from "../../machine/readout.js"

// The stage is imported on demand, so this page paints before any 3D code arrives.
const query = new URLSearchParams(location.search)
const root = document.documentElement
const controller = createController()
/** The look-dev press has no worker. Its switch only holds the arm. */
const press = dryPress()
let power = true
const plant = createPlant(controller, {
  ...press,
  view: () => ({ ...press.view(), closed: power, power }),
})
let theme: "obsidian" | "ceramic" = query.get("theme") === "ceramic" ? "ceramic" : "obsidian"
root.dataset.theme = theme

const { createStage } = await import("../../machine/scene/stage.js")
const canvas = document.querySelector("canvas")!
const stage = await createStage(canvas, plant, theme)
const fit = () =>
  stage.resize([0, 1, 2, 3].map(() => ({ left: 0, top: 50, width: innerWidth, height: innerHeight - 110 })))
addEventListener("resize", fit)
fit()
stage.descend(Number(query.get("floor") ?? 1) - 1, true)

const actions: Readonly<Record<string, () => void>> = {
  drop5: () => plant.drop(5),
  flip: () => void plant.send({ _tag: "Flip" }),
  snap: () =>
    void plant.send(
      controller.state().socket.state === "Seated" ? { _tag: "Eject" } : { _tag: "Snap", tag: "Relay" },
    ),
  duplicate: () => void plant.send({ _tag: "Snap", tag: "GateA" }),
  recurse: () => void plant.recurse(),
  supply: () => plant.supply(2, 5),
  turn: () => void plant.send({ _tag: "Turn" }),
  press: () => plant.supply(3, 3),
  power() {
    power = !power
    // A dark press always holds an impression in flight.
    if (!power && press.view().phase === "ready") press.trip()
  },
  theme() {
    theme = theme === "obsidian" ? "ceramic" : "obsidian"
    root.dataset.theme = theme
    stage.setTheme(theme)
  },
}
document.addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null
  if (button?.dataset.floor) stage.descend(Number(button.dataset.floor))
  const name = button?.dataset.do
  if (!name) return
  actions[name]!()
  const latest = controller.commits().at(-1)
  if (latest)
    document.querySelector("output")!.textContent = `${latest.trigger} → ${summary(latest).result}`
  stage.wake()
})
stage.wake()
