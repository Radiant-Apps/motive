import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RGFormat } from "three"
import {
  bay,
  dial,
  dishWidth,
  dotSpots,
  gateBlocks,
  half,
  knife,
  laneZ,
  lift,
  nest,
  pocketX,
  stamp,
  tape,
} from "../layout.js"
import { region, type Relief } from "../relief.js"

const mono = '"JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, monospace'
/** Brass keys lock the seams between tiles of one height. The last value turns a key across its seam. */
export const keys: ReadonlyArray<ReadonlyArray<readonly [x: number, z: number, across: boolean]>> = [
  [
    [0, 2.6, false],
    [0, 7, false],
    [0, 11.4, false],
  ],
  [],
  [
    [0, -12.4, false],
    [0, -8.6, false],
    [0, 3.2, false],
    [0, 7.4, false],
    [0, 11.6, false],
  ],
  [
    [7.6, 2.2, true],
    [11.8, 2.2, true],
    [-11.4, 2.2, true],
  ],
]
/** Half the outline of a dovetail key, around its centre. */
export const bow = [
  [0.52, -0.31],
  [0.52, 0.31],
  [0, 0.135],
  [-0.52, 0.31],
  [-0.52, -0.31],
  [0, -0.135],
] as const

/** Laser-etched marks: module seams, tick scales and the micro indices of one deck. */
export function inkTexture({ deck, channels }: Relief, index: number, size: number, anisotropy: number) {
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size
  const c = canvas.getContext("2d")
  if (!c) throw new Error("Canvas 2D is unavailable")
  const k = size / region.size
  c.fillStyle = "#000"
  c.fillRect(0, 0, size, size)
  c.setTransform(k, 0, 0, k, -region.min * k, -region.min * k)
  c.lineCap = "round"

  // Red carries etched marks. Green carries the dark seams between modules.
  c.strokeStyle = "#0f0"
  c.lineWidth = 0.04
  // The two quieter decks carry a module grid. The busy ones read better without it.
  for (const tile of index > 1 ? deck.tiles : []) {
    c.beginPath()
    for (let x = Math.ceil((tile.x + 1.5) / 5) * 5; x < tile.x + tile.w - 1.5; x += 5) {
      c.moveTo(x, tile.z + 0.1)
      c.lineTo(x, tile.z + tile.d - 0.1)
    }
    for (let z = Math.ceil((tile.z + 1.5) / 5) * 5; z < tile.z + tile.d - 1.5; z += 5) {
      c.moveTo(tile.x + 0.1, z)
      c.lineTo(tile.x + tile.w - 0.1, z)
    }
    c.stroke()
  }
  // Etching stays on the flats. Clear it from every channel, bowl and raised part.
  c.strokeStyle = "#000"
  c.fillStyle = "#000"
  c.lineWidth = 3.1
  for (const run of channels) {
    c.beginPath()
    for (const [i, p] of run.entries())
      if (i) c.lineTo(p.x, p.z)
      else c.moveTo(p.x, p.z)
    c.stroke()
  }
  for (const item of deck.features)
    c.fillRect(item.x - item.hx - 0.3, item.z - item.hz - 0.3, 2 * item.hx + 0.6, 2 * item.hz + 0.6)
  c.beginPath()
  c.arc(deck.dish.x, deck.dish.z, dishWidth(deck.dish) + 0.55, 0, 7)
  c.fill()

  // Each key sits in a pocket cut slightly larger than itself.
  c.fillStyle = "#0f0"
  c.strokeStyle = "#0f0"
  c.lineJoin = "round"
  c.lineWidth = 0.1
  for (const [x, z, across] of keys[index]!) {
    c.beginPath()
    for (const [u, v] of bow) c.lineTo(x + (across ? v : u), z + (across ? u : v))
    c.closePath()
    c.fill()
    c.stroke()
  }

  c.fillStyle = "#f00"
  c.strokeStyle = "#f00"
  const label = (text: string, x: number, z: number, height: number) => {
    c.save()
    c.translate(x, z)
    c.scale(1 / 100, 1 / 100)
    c.font = `500 ${height * 100}px ${mono}`
    c.fillText(text, 0, 0)
    c.restore()
  }
  const line = (ax: number, az: number, bx: number, bz: number) => {
    c.beginPath()
    c.moveTo(ax, az)
    c.lineTo(bx, bz)
    c.stroke()
  }
  label("0" + (index + 1), 12.4, half - 0.62, 0.5)
  c.lineWidth = 0.03
  marks[index]!(c, label, line)

  const texture = new CanvasTexture(canvas)
  texture.format = RGFormat
  texture.flipY = false
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = anisotropy
  return texture
}

type Mark = (
  c: CanvasRenderingContext2D,
  label: (text: string, x: number, z: number, height: number) => void,
  line: (ax: number, az: number, bx: number, bz: number) => void,
) => void
const marks: readonly Mark[] = [
  (_, label, line) => {
    for (let i = 0; i < lift.slots; i++) {
      const z = lift.front - lift.tread * (2 * i + 0.5)
      line(lift.x + 1.42, z, lift.x + 1.8, z)
    }
    for (const [i, spot] of dotSpots.entries()) label(i ? "B" : "A", spot.x - 1.02, spot.z + 0.14, 0.4)
    for (const [i, block] of gateBlocks.entries())
      label(i ? "B" : "A", block.x - block.hx + 0.26, block.z + block.hz - 0.14, 0.26)
  },
  (_, label, line) => {
    for (let i = 0; i <= 10; i++) {
      const x = bay.x - 2.5 + i * 0.5
      if (Math.abs(x - bay.x) < 1.4) continue
      line(x, bay.z + bay.half + 0.3, x, bay.z + bay.half + (i % 5 ? 0.46 : 0.62))
    }
    // The well's edge carries a scale for each of its three floors.
    for (let i = 0; i <= 3; i++) {
      const z = nest.z + 1.6 - i * 1.07
      line(nest.x + 4.65, z, nest.x + 5.05, z)
      label(String(i), nest.x + 5.2, z + 0.13, 0.36)
    }
  },
  (c, label, line) => {
    for (const [i, z] of laneZ.entries()) label("L" + (i + 1), pocketX - 1.58, z - 0.82, 0.38)
    // Four detents around the dial, one for each policy.
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2 - Math.PI / 2
      const long = i % 8 === 0
      c.lineWidth = long ? 0.055 : 0.024
      const [near, far] = long ? [1.3, 1.52] : [1.32, 1.42]
      line(
        dial.x + Math.cos(a) * near,
        dial.z + Math.sin(a) * near,
        dial.x + Math.cos(a) * far,
        dial.z + Math.sin(a) * far,
      )
    }
  },
  (_, _label, line) => {
    for (let i = 0; i <= 12; i++) {
      const x = stamp.x - 3 + i * 0.5
      line(x, tape.z - tape.half - 0.36, x, tape.z - tape.half - (i % 6 ? 0.54 : 0.78))
    }
    for (const side of [-1, 1])
      for (let i = 0; i <= 8; i++) {
        const z = knife.base.z - 4 + i
        const x = knife.base.x + side * (knife.base.hx + 0.36)
        line(x, z, x + side * (i % 4 ? 0.16 : 0.32), z)
      }
  },
]

/** One glyph to a cell, ten digits and a number sign. The tape sets every index from these. */
export const glyph = { width: 96, height: 160, count: 11 }
export function printTexture(anisotropy: number): CanvasTexture {
  const canvas = document.createElement("canvas")
  canvas.width = glyph.width * glyph.count
  canvas.height = glyph.height
  const c = canvas.getContext("2d")
  if (!c) throw new Error("Canvas 2D is unavailable")
  c.fillStyle = "#000"
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.fillStyle = "#f00"
  c.font = `600 ${glyph.width / 0.62}px ${mono}`
  c.textAlign = "center"
  const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = c.measureText("0")
  for (const [i, text] of "0123456789#".split("").entries())
    c.fillText(text, (i + 0.5) * glyph.width, (glyph.height + up - down) / 2)
  const texture = new CanvasTexture(canvas)
  texture.flipY = false
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = anisotropy
  return texture
}
