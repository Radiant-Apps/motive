import type { SiteView } from "../../components/Html.js"
import type { Footprint, Isometric, Material, Shapes, Spot } from "../../components/isometric.js"

export type Tone = "accent" | "ok" | "warn" | "error"
export type Box = Required<Footprint>
export interface Block extends Box {
  readonly y: number
  readonly h: number
}
interface Label {
  readonly text: string
  readonly size?: number
  /** Where the words start, from the left edge of the part. */
  readonly inset?: number
}
/** The smallest lettering in either drawing. On both sheets it is at least 11.5 pixels. */
export const small = 0.42

/** Points round a footprint, from the one that faces `from` degrees to the one that faces `to`. */
const arc = ({ x, z, hx, hz, r }: Box, y: number, from: number, to: number) =>
  Array.from({ length: (to - from) / 15 + 1 }, (_, i) => from + i * 15).map((turn): Spot => {
    const angle = (turn * Math.PI) / 180
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const side = (n: number, half: number) => (Math.abs(n) < 1e-9 ? 0 : Math.sign(n) * (half - r))
    return [x + side(cos, hx) + r * cos, y, z + side(sin, hz) + r * sin]
  })

/** The parts both plates are built from. A spot is on the surface that a part stands on. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  type Part = Shapes<Msg>
  const pixels = (units: number) => iso.place([0, 0, 0])[1] - iso.place([0, units, 0])[1]
  const lid = ({ x, y, z, hx, h: high }: Block, { text, size = small, inset = 0.2 }: Label, name: string) =>
    iso.inscribe(text, [x - hx + inset, y + high, z + size * 0.36], size, name)
  /** Words on a wall that faces right. They run back along z, and so climb the page. */
  const climb = (text: string, spot: Spot, size: number, name: string) => {
    const [ox, oy] = iso.place([0, 0, 0])
    const [rx, ry] = iso.place([0, 0, -0.01])
    const [fx, fy] = iso.place([0, -0.01, 0])
    return h
      .el("text")
      .attrs({
        class: name,
        transform: `matrix(${[rx - ox, ry - oy, fx - ox, fy - oy, ...iso.place(spot)].map((n) => n.toFixed(4)).join(" ")})`,
        "font-size": String(size * 100),
      })
      .children(text)
  }
  const standing = (part: Block, material: Material): Part => [
    ...iso.shadow(part, part.y),
    ...iso.solid({ ...part, material }),
  ]
  /** Lines of writing with the words taken out. */
  const redacted = (left: number, y: number, z: number, lengths: readonly number[], pitch = 0.42) =>
    lengths.map((length, i) =>
      iso.score(
        {
          x: left + length / 2,
          z: z + (i - (lengths.length - 1) / 2) * pitch,
          hx: length / 2,
          hz: 0.12,
          r: 0.05,
        },
        y,
        "rb-redacted",
      ),
    )
  return {
    climb,
    standing,
    redacted,
    /** Something that comes and goes with what it stands for. */
    held: (present: boolean, name: string, ...children: Part) =>
      h.g
        .class("iso-part", "rb-part")
        .attrs({ "data-in": present ? "true" : "false", "data-part": name })
        .children(...children),
    pocket: (name: string, { x, y, z, hx, hz, r }: Omit<Block, "h">): Part =>
      iso.socket(name, { x, z, hx: hx + 0.03, hz: hz + 0.03, r }, y, 0.16),
    /** A key. Keys are blue wherever they are, because they are all that ever crosses the glass. */
    key: (part: Block, label: Label): Part => [
      ...standing(part, "enamel"),
      lid(part, label, "iso-ink rb-on-enamel"),
    ],
    named: (part: Block, material: Material, label: Label): Part => [
      ...standing(part, material),
      lid(
        part,
        label,
        material === "brass"
          ? "iso-engraving rb-on-brass"
          : material === "steel"
            ? "iso-engraving rb-on-steel"
            : "iso-engraving iso-flat",
      ),
    ],
    /** A revision, with its name on the wall that faces the reader. */
    revision: (part: Block, text: string, grounded = true): Part => [
      ...(grounded ? standing(part, "steel") : iso.solid({ ...part, material: "steel" })),
      ...redacted(part.x - part.hx + 0.3, part.y + part.h, part.z, [part.hx * 1.5, part.hx, part.hx * 1.3]),
      iso.engrave(
        text,
        [part.x - part.hx + 0.26, part.y + 0.14, part.z + part.hz],
        0.44,
        "iso-ink rb-on-wall",
      ),
    ],
    /** A printed slip for a call that is owed after a commit. */
    slip: (part: Block, label: Label, tone: Tone) =>
      h.g
        .class("rb-slip")
        .attr("data-tone", tone)
        .children(
          ...iso.shadow(part, part.y),
          ...iso.solid({ ...part, material: "paper" }),
          iso.score(
            { ...part, hx: part.hx - 0.06, hz: part.hz - 0.06, r: Math.max(0.05, part.r - 0.06) },
            part.y + part.h,
            "rb-rim",
          ),
          lid(part, label, "iso-ink"),
        ),
    /** The part of a flow that has further to go. It has no head of its own. */
    lead: (name: string, tone: Tone, ...way: readonly Spot[]) =>
      h.g
        .class("rb-flow", name)
        .attrs({ "data-lit": "", "data-tone": tone })
        .children(iso.rule("rb-line", ...way)),
    /** The way something goes, with its head at the last point. */
    flow: (name: string, lit: boolean, tone: Tone, ...way: readonly Spot[]) => {
      const [tip, last] = [way.at(-1)!, way.at(-2)!]
      const [dx, dy, dz] = [tip[0] - last[0], tip[1] - last[1], tip[2] - last[2]]
      const length = Math.hypot(dx, dy, dz)
      const [ux, uy, uz] = [dx / length, dy / length, dz / length]
      // A head on something that rises lies along x. Any other lies on the ground.
      const side: Spot = Math.abs(uy) > 0.5 ? [0, 0, 0.24] : [-uz * 0.24, 0, ux * 0.24]
      const barb = (sign: number): Spot => [
        tip[0] - ux * 0.32 + side[0] * sign,
        tip[1] - uy * 0.32 + side[1] * sign,
        tip[2] - uz * 0.32 + side[2] * sign,
      ]
      return h.g
        .class("rb-flow", name)
        .attrs({ "data-lit": lit ? "" : undefined, "data-tone": tone })
        .children(iso.rule("rb-line", ...way), iso.rule("rb-line rb-head", barb(1), tip, barb(-1)))
    },
    /**
     * A state on a piston. It stands above the deck while it is active and sinks into the deck when it
     * is not. The clip is everything that the piston can sweep through, so its walls stay in the hole.
     */
    piston: (
      name: string,
      at: Box,
      y: number,
      on: boolean,
      tone: Tone,
      face: (top: number) => Part,
    ): Part => {
      const [rise, sink] = [0.56, 0.2]
      const clip = id + "-piston-" + name
      const top = y + rise
      return [
        h.g
          .class("rb-cast")
          .attr("data-on", on ? "" : undefined)
          .children(...iso.shadow({ ...at, hx: at.hx + 0.04, hz: at.hz + 0.04 }, y)),
        ...iso.socket(name, { ...at, hx: at.hx + 0.03, hz: at.hz + 0.03 }, y, sink + 0.04),
        h.clipPath
          .attr("id", clip)
          .children(iso.face("rb-clip", ...arc(at, y, -45, 135), ...arc(at, top + 0.1, 135, 315))),
        h.g.attr("clip-path", "url(#" + clip + ")").children(
          h.g
            .class("rb-piston")
            .attrs({ "data-on": on ? "" : undefined, "data-state": name, "data-tone": tone })
            .style({ "--rb-sunk": pixels(rise + sink).toFixed(1) + "px" })
            .children(
              ...iso.solid({ ...at, y, h: rise }),
              ...face(top),
              iso.score(
                { ...at, hx: at.hx - 0.1, hz: at.hz - 0.1, r: Math.max(0.08, at.r - 0.08) },
                top,
                "rb-rim",
              ),
            ),
        ),
      ]
    },
  }
}
export type Parts<Msg> = ReturnType<typeof parts<Msg>>
