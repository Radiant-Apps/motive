import type { Track } from "./centreline.js"
import {
  ballRadius,
  bay,
  beam,
  brass,
  capstan,
  chamberSizes,
  decks,
  dial,
  dotRadius,
  dotSpots,
  dishWidth,
  gateBlocks,
  knife,
  laneA,
  laneB,
  laneZ,
  lift,
  module,
  nest,
  overpass,
  pocketX,
  socketBalls,
  stamp,
  tape,
  treadZ,
  trip,
  vane,
} from "./layout.js"
import type { Floor, Plant } from "./plant.js"

const ns = "http://www.w3.org/2000/svg"
type Fields = Readonly<Record<string, string | number>>
const tones = {
  obsidian: {
    tile: "#1a1f29",
    edge: "#465061",
    cut: "#0c0f15",
    steel: "#c4c9d1",
    brass: "#a08450",
    lane: "#5e4c2b",
    glaze: "#1c39a6",
    paper: "#e9e4d6",
    black: "#050608",
    ink: "#12151b",
  },
  ceramic: {
    tile: "#f1ede4",
    edge: "#cfc8ba",
    cut: "#ddd6c8",
    steel: "#7d838c",
    brass: "#c3a469",
    lane: "#97794a",
    glaze: "#132f9c",
    paper: "#fffdf7",
    black: "#23242a",
    ink: "#23242a",
  },
} as const
type Tone = keyof (typeof tones)["obsidian"]
const vermilion = "#d5341b"

export interface Plan {
  readonly paint: (theme: keyof typeof tones) => void
  readonly render: () => void
  readonly remove: () => void
}
const titles = ["Top deck", "Socket and nested well", "Escapement", "Knife switch and paper tape"] as const

/** One deck as an orthographic drawing, for reduced motion or a missing GPU. */
export function createPlan(host: Element, plant: Plant, floor: Floor, first: keyof typeof tones): Plan {
  const deck = decks[floor]
  const svg = document.createElementNS(ns, "svg")
  svg.setAttribute("viewBox", "-15.6 -15.6 31.2 31.2")
  svg.setAttribute("role", "img")
  svg.setAttribute("aria-label", titles[floor])
  function draw(tag: string, fields: Fields, parent: Element = svg) {
    const node = document.createElementNS(ns, tag)
    for (const [name, value] of Object.entries(fields)) node.setAttribute(name, String(value))
    parent.append(node)
    return node
  }
  const tone = (name: Tone) => `var(--plan-${name})`
  const box = (x: number, z: number, hx: number, hz: number, r: number, fields: Fields, parent?: Element) =>
    draw("rect", { x: x - hx, y: z - hz, width: 2 * hx, height: 2 * hz, rx: r, ...fields }, parent)
  const disc = (x: number, z: number, r: number, fields: Fields, parent?: Element) =>
    draw("circle", { cx: x, cy: z, r, ...fields }, parent)
  const outline = { stroke: tone("edge"), "stroke-width": 0.06 }
  const line = (track: Track, from = 0, to = track.length) =>
    "M" +
    track.stations
      .slice(Math.round(from / track.step), Math.round(to / track.step) + 1)
      .filter((_, i, all) => i % 4 === 0 || i === all.length - 1)
      .map((p) => `${p.x.toFixed(2)} ${p.z.toFixed(2)}`)
      .join("L")
  const channel = (d: string, color: Tone, width: number) =>
    draw("path", {
      d,
      fill: "none",
      stroke: tone(color),
      "stroke-width": width,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })

  for (const tile of deck.tiles)
    box(tile.x + tile.w / 2, tile.z + tile.d / 2, tile.w / 2 - 0.05, tile.d / 2 - 0.05, 0.3, {
      fill: tone("tile"),
      ...outline,
    })
  for (const item of deck.features)
    if (item.kind === "sink") box(item.x, item.z, item.hx, item.hz, item.r, { fill: tone("cut") })
  if (deck.plate) box(brass.x, brass.z, brass.hx, brass.hz, brass.r, { fill: tone("brass") })
  for (const { track, from, to } of deck.milled) channel(line(track, from, to), "cut", 1.5)
  disc(deck.dish.x, deck.dish.z, dishWidth(deck.dish), { fill: tone("glaze") })
  disc(deck.dish.x, deck.dish.z, deck.dish.drain, { fill: tone("cut") })

  const angle = (radians: number) => (radians * 180) / Math.PI
  const parts: Readonly<Record<Floor, () => () => void>> = {
    0: () => {
      for (const track of [laneA, laneB]) channel(line(track), "cut", 1.5)
      // The span crosses above both lanes, so it gets an edge.
      channel(line(overpass), "edge", 1.74)
      channel(line(overpass), "cut", 1.5)
      for (const block of gateBlocks)
        for (const side of [-1, 1])
          box(block.x, block.z + side * 1.26, block.hx, 0.5, 0.2, { fill: tone("tile"), ...outline })
      for (let j = 0; j < 2 * lift.slots; j++)
        box(lift.x, treadZ(j), 1.1, lift.tread / 2 - 0.05, 0.05, {
          fill: tone(j % 2 ? "tile" : "steel"),
          "fill-opacity": 0.6,
        })
      const dots = dotSpots.map((spot) => disc(spot.x, spot.z, dotRadius, {}))
      const arm = draw("path", {
        d: `M0 0H${-vane.reach}`,
        stroke: tone("steel"),
        "stroke-width": 0.42,
        "stroke-linecap": "round",
      })
      const rocker = box(beam.x, beam.z, beam.width / 2, beam.half, 0.1, { fill: tone("steel") })
      return () => {
        const { pose } = plant
        arm.setAttribute("transform", `translate(${vane.x} ${vane.z}) rotate(${-angle(pose.vane)})`)
        dots.forEach((dot, i) =>
          dot.setAttribute("fill", tone(Math.cos(pose.dots[i]!) > 0 ? "glaze" : "steel")),
        )
        rocker.setAttribute("transform", `rotate(${angle(pose.dip)} ${beam.x} ${beam.z})`)
      }
    },
    1: () => {
      for (const ball of socketBalls) disc(ball.x, ball.z, ballRadius, { fill: tone("steel") })
      const chambers = chamberSizes.map((size) =>
        box(nest.x, nest.z, size / 2, size / 2, 0.16, { fill: tone("tile"), ...outline }),
      )
      disc(nest.x, nest.z, ballRadius, { fill: tone("steel") })
      const loose = draw("g", {})
      const { half } = module
      const plate = box(0, 0, half, half, 0.3, { fill: tone("tile"), "stroke-width": 0.12 }, loose)
      draw(
        "path",
        {
          d: `M${-half} 0A${half} ${half} 0 0 1 0 ${half}`,
          fill: "none",
          stroke: tone("cut"),
          "stroke-width": 1.5,
        },
        loose,
      )
      return () => {
        const { module: tile, nest: well } = plant.pose
        // A raised tile stands off to the side, since height has no place in a plan.
        const aside = Math.min(1, tile.y / 3.6) * 2.2
        loose.setAttribute(
          "transform",
          `translate(${bay.x + aside} ${bay.z - aside}) rotate(${angle(tile.tilt)})`,
        )
        plate.setAttribute("stroke", tile.band > 0.5 ? vermilion : tone("edge"))
        chambers.forEach((chamber, i) =>
          chamber.setAttribute(
            "fill",
            i && well.down.slice(0, i).every((d) => d > 0.5) ? tone("cut") : tone("tile"),
          ),
        )
      }
    },
    2: () => {
      for (const z of laneZ)
        draw("path", {
          d: `M${brass.x - brass.hx} ${z}H${brass.x + brass.hx}`,
          stroke: tone("lane"),
          "stroke-width": 1.5,
        })
      const knob = draw("g", {})
      disc(0, 0, dial.radius, { fill: tone("brass"), stroke: tone("lane"), "stroke-width": 0.1 }, knob)
      draw("path", { d: "M0-.85V-.3", stroke: tone("glaze"), "stroke-width": 0.2 }, knob)
      const pins = laneZ.flatMap((z) =>
        [-0.79, 0.79].map((dx) => disc(pocketX + dx, z, 0.17, { fill: tone("steel") })),
      )
      return () => {
        const { pose } = plant
        knob.setAttribute("transform", `translate(${dial.x} ${dial.z}) rotate(${angle(pose.dial)})`)
        pins.forEach((pin, i) => {
          const raised = i % 2 ? pose.rear[i >> 1]! : pose.front[i >> 1]!
          pin.setAttribute("opacity", String(0.15 + 0.85 * Math.min(1, Math.max(0, raised))))
        })
      }
    },
    3: () => {
      const from = tape.slot
      // The roll shows only on its bed, so its frames are clipped to the paper.
      const paper = draw("svg", {
        "data-tape": "",
        overflow: "hidden",
        x: from,
        y: tape.z - tape.half,
        width: tape.edge - from,
        height: 2 * tape.half,
        viewBox: `${from} ${tape.z - tape.half} ${tape.edge - from} ${2 * tape.half}`,
      })
      box(
        (from + tape.edge) / 2,
        tape.z,
        (tape.edge - from) / 2,
        tape.half,
        0,
        { fill: tone("paper") },
        paper,
      )
      const frames = [-3, -2, -1, 0, 1, 2].map((past) => {
        const group = draw("g", {}, paper)
        const ring = disc(
          stamp.x,
          tape.z,
          0.62,
          { fill: "none", stroke: tone("glaze"), "stroke-width": 0.14 },
          group,
        )
        const text = draw(
          "text",
          {
            x: stamp.x + 0.95,
            y: tape.z + 0.42,
            fill: tone("ink"),
            "font-size": 1.2,
            "font-family": "var(--ms-mono), monospace",
          },
          group,
        )
        return { past, group, ring, text }
      })
      for (const side of [-1, 1])
        box(capstan.x, tape.z + side * tape.half * 0.85, capstan.radius, 0.13, 0.04, {
          fill: tone("brass"),
        })
      box(capstan.x, tape.z - 0.3, 0.15, 1.6, 0.05, { fill: tone("brass") })
      const notch = box(0, tape.z + tape.half * 0.85, 0.05, 0.13, 0, { fill: tone("lane") })
      disc(trip.x, trip.z, trip.radius, { fill: tone("brass") })
      const { base } = knife
      box(base.x, base.z, base.hx, base.hz, 0.5, { fill: tone("black"), ...outline })
      const blades = draw("g", {})
      for (const side of [-1, 1])
        box(knife.x + (side * knife.gauge) / 2, 0, 0.12, 0.5, 0.05, { fill: tone("brass") }, blades)
      const arm = draw("path", {
        d: `M${stamp.x} ${stamp.clevis}V${stamp.z}`,
        stroke: tone("steel"),
        "stroke-width": 0.5,
        "stroke-linecap": "round",
      })
      const headRing = disc(stamp.x, stamp.z, 0.7, {
        fill: "none",
        stroke: tone("steel"),
        "stroke-width": 0.2,
      })
      return () => {
        const { arm: raised, blade, feed, power, stamped } = plant.pose.press
        const under = Math.round(feed)
        for (const { group, past, ring, text } of frames) {
          const number = under - past
          group.setAttribute("transform", `translate(${((feed - number) * tape.pitch).toFixed(3)} 0)`)
          group.setAttribute("opacity", number > 0 ? "1" : "0")
          ring.setAttribute("opacity", number <= stamped ? "1" : "0")
          if (text.textContent !== "#" + number) text.textContent = "#" + number
        }
        // Seen from above, a mark on the wheel crosses it once in each half turn.
        const turn = (feed - under) * capstan.turn
        notch.setAttribute("x", (capstan.x - capstan.radius * Math.sin(turn) - 0.05).toFixed(3))
        notch.setAttribute("opacity", Math.cos(turn) > 0 ? "1" : "0")
        // The blades foreshorten as they swing up out of their jaws.
        const reach = knife.blade * Math.cos(blade)
        for (const node of blades.children) {
          node.setAttribute("y", String(knife.hinge - reach))
          node.setAttribute("height", String(reach))
        }
        const shown = String(1 - 0.75 * Math.min(1, raised / stamp.parked))
        arm.setAttribute("opacity", shown)
        headRing.setAttribute("opacity", shown)
        svg.style.filter = power < 0.5 ? "brightness(.42)" : ""
      }
    },
  }
  const follow = parts[floor]()
  const balls = draw("g", { fill: tone("steel") })

  function paint(name: keyof typeof tones) {
    for (const [key, value] of Object.entries(tones[name])) svg.style.setProperty("--plan-" + key, value)
  }
  function render() {
    follow()
    const here = plant.balls.filter((ball) => ball.floor === floor)
    while (balls.childElementCount < here.length) draw("circle", { r: ballRadius }, balls)
    while (balls.childElementCount > here.length) balls.lastElementChild!.remove()
    here.forEach((ball, i) => {
      balls.children[i]!.setAttribute("cx", ball.x.toFixed(3))
      balls.children[i]!.setAttribute("cy", ball.z.toFixed(3))
    })
  }
  paint(first)
  render()
  host.append(svg)
  return { paint, render, remove: () => svg.remove() }
}
