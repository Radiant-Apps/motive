import type { SiteView } from "../../components/Html.js"
import {
  camera,
  type Flat,
  type Footprint,
  type Isometric,
  type Shapes,
  type Sheet,
  type Spot,
} from "../../components/isometric.js"

/** How big a marble is. */
export const ball = 0.4

/**
 * The marble follows the grooves, so it is given its corners. It gathers speed out of one pocket and
 * settles into the next, and never slows in a corner.
 */
export function rolls(
  plate: string,
  sheet: Omit<Sheet, "id">,
  top: number,
  runs: ReadonlyArray<readonly [name: string, ...line: Flat[]]>,
) {
  const place = camera(sheet)
  const css = runs.map(([name, ...line]) => {
    const legs = line.slice(1).map(([x, z], i) => Math.hypot(x - line[i]![0], z - line[i]![1]))
    const length = legs.reduce((sum, leg) => sum + leg, 0)
    let run = 0
    const frames = line.map(([x, z], i) => {
      const [px, py] = place([x, top + ball * 0.5, z])
      const share = ((run / length) * 100).toFixed(1)
      run += legs[i] ?? 0
      const ease =
        line.length === 2
          ? "cubic-bezier(.5, 0, .25, 1)"
          : i === 0
            ? "cubic-bezier(.333, 0, .667, .333)"
            : i === line.length - 2
              ? "cubic-bezier(.333, .667, .667, 1)"
              : "linear"
      return `${share}% { transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px); animation-timing-function: ${ease}; }`
    })
    return `@keyframes mc-${name} { ${frames.join(" ")} }
.iso-ball[data-roll="${name}"] { animation: mc-${name} ${Math.round(320 + length * 62)}ms backwards; }`
  })
  return `@scope ([data-explorable="${plate}"]) {\n${css.join("\n")}\n}`
}

/** The parts both plates are fitted with. */
export function parts<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, id: string) {
  /** Dark until it has something to say. */
  const lamp = (at: Spot, tone: "fault" | "ok", on: boolean, size = 1) =>
    h.g
      .class("mc-lamp")
      .attrs({ "data-tone": tone, "data-on": on ? "" : undefined })
      .children(
        iso.ring(at, 0.62 * size, "mc-halo").attr("fill", `url(#${id}-${tone})`),
        iso.ring(at, 0.24 * size, "iso-bezel"),
        iso.ring(at, 0.155 * size, "iso-lamp"),
      )
  return {
    lamp,
    defs: h.defs.children(
      ["fault", "ok"].map((tone) =>
        h.radialGradient
          .attrs({ id: id + "-" + tone, "data-tone": tone })
          .class("mc-glow")
          .children(
            (
              [
                ["0", ".85"],
                [".45", ".5"],
                [".75", ".16"],
                ["1", "0"],
              ] as const
            ).map(([offset, opacity]) => h.stop.attrs({ offset, "stop-opacity": opacity })),
          ),
      ),
    ),
    /** A name on the surface beside what it names. */
    name: (text: string, spot: Spot, size: number) =>
      iso.inscribe(text, spot, size, "iso-engraving iso-flat mc-name"),
    /** The event that rolls a marble down a groove. A narrow page sets it larger. */
    event: (text: string, spot: Spot, along: "x" | "z" = "x") =>
      iso.inscribe(text, spot, 0.44, "iso-engraving iso-flat mc-name mc-event", along),
    /** Pockets a marble can rest in, with the grooves that run between them. The mouths stay open. */
    track: (
      y: number,
      half: number,
      runs: ReadonlyArray<readonly [Flat, Flat]>,
      seats: Readonly<Record<string, Flat>>,
      size = 0.8,
    ): Shapes<Msg> => {
      const pits = Object.entries(seats).map(([seat, [x, z]]) =>
        iso.socket(seat, { x, z, hx: size, hz: size, r: 0.32 }, y, 0.2),
      )
      return [
        ...pits.flatMap((pit) => pit.slice(0, 1)),
        ...iso.groove("track", y, half, runs),
        ...pits.flatMap((pit) => pit.slice(1)),
      ]
    },
    /** What the checker said, on a plate let into the bed. */
    plaque: (
      { x = 0, z = 0, hx, hz }: Footprint,
      y: number,
      word: string,
      tone: "fault" | "ok" | "quiet",
    ): Shapes<Msg> => [
      ...iso.socket("plaque", { x, z, hx: hx + 0.05, hz: hz + 0.05, r: 0.15 }, y, 0.1),
      ...iso.solid({
        x,
        z,
        hx,
        hz,
        r: 0.1,
        y: y - 0.05,
        h: 0.09,
        material: tone === "quiet" ? "body" : "brass",
      }),
      ...(tone === "quiet" ? [] : [lamp([x - hx + 0.42, y + 0.04, z], tone, true, 0.82)]),
      iso.inscribe(
        word,
        [x - hx + (tone === "quiet" ? 0.3 : 0.7), y + 0.04, z + 0.19],
        0.5,
        "iso-engraving iso-flat mc-verdict" + (tone === "quiet" ? " mc-quiet" : ""),
      ),
    ],
  }
}
export type Parts<Msg> = ReturnType<typeof parts<Msg>>

/** One compact row under a drawing, and what each press says to someone who cannot see it. */
export function controls<Msg extends string>(
  h: SiteView<Msg>,
  chips: ReadonlyArray<readonly [command: Msg, label: string, enabled: boolean]>,
  said: string,
) {
  return [
    h.div.class("mc-chips").children(
      chips.map(([command, label, enabled]) =>
        h.button
          .key(command)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": command, "aria-disabled": enabled ? undefined : "true" })
          .on("click", () => (enabled ? command : undefined))
          .children(label),
      ),
    ),
    h.p.class("ms-sr-only").attrs({ role: "status", "aria-live": "polite" }).children(said),
  ]
}
