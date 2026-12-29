import type { SemanticLodTier, DiagramCameraState } from "../Contracts.js"
import { innerRadius } from "../Theme.js"
import type { ColorToken } from "../theme/Palette.js"
import { cameraTransform, fitBoundsToViewport, type Point, type Viewport } from "./Camera.js"
import { labelSizes, resolveLod, type LabelSizes } from "./Lod.js"
import { textWidth } from "./Measure.js"
import { glyphPitch, ownership, symbols, type Ownership } from "./Ownership.js"
import type { Pose } from "./Continuity.js"
import {
  arrowPath,
  clearArrow,
  headerHeight,
  morphPath,
  tickAt,
  placeHeader,
  type DiagramScene,
  type SceneRoute,
  type SceneState,
} from "./Geometry.js"
import { selectionPaint, type PaintProps, type SelectionPaint } from "./Paint.js"

export interface DiagramPaint extends PaintProps {
  readonly camera?: DiagramCameraState
  readonly lod?: SemanticLodTier
}

/** A closed vocabulary shared by the XML exporter and native effect/ui
 * elements. Neither rendering path needs HTML injection or a DOM parser. */
export interface Vector {
  readonly tag: "g" | "path" | "rect" | "circle" | "text" | "title"
  readonly attributes: Readonly<Record<string, string | undefined>>
  readonly children: readonly Vector[] | string
}
function vector(
  tag: Vector["tag"],
  attributes: Vector["attributes"],
  children: Vector["children"] = [],
): Vector {
  return { tag, attributes, children }
}

type Ink = ColorToken | "none"
const color = (token: Ink) => (token === "none" ? token : `var(--motive-${token})`)
const escapeXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&apos;")
const strokeStyle = (stroke: Ink, weight: number, dash?: string) => ({
  stroke: color(stroke),
  "stroke-width": String(weight),
  "vector-effect": "non-scaling-stroke",
  "stroke-dasharray": dash || undefined,
})
const line = (d: string, stroke: Ink, weight = 1, dash = "") =>
  vector("path", { d, fill: "none", ...strokeStyle(stroke, weight, dash) })
const circle = (cx: number, cy: number, r: number, fill: Ink, stroke: Ink = "none", weight = 1) =>
  vector("circle", {
    cx: String(cx),
    cy: String(cy),
    r: String(r),
    fill: color(fill),
    ...strokeStyle(stroke, weight),
  })
const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: Ink,
  stroke: Ink = "none",
  weight = 1,
  dash = "",
) =>
  vector("rect", {
    x: String(x),
    y: String(y),
    width: String(w),
    height: String(h),
    rx: String(radius),
    fill: color(fill),
    ...strokeStyle(stroke, weight, dash),
  })

const textAdvance = (value: string, px: number, mono = false) =>
  (textWidth(value, mono) * px) / (mono ? 11 : 14)

function text(
  value: string,
  x: number,
  y: number,
  px: number,
  ink: Ink,
  available: number,
  mono = false,
  anchor: "start" | "middle" | "end" = "middle",
  weight = 560,
): Vector {
  const fit = Math.min(1, Math.max(1, available) / textAdvance(value, px, mono))
  return vector(
    "text",
    {
      x: String(x),
      y: String(y),
      "dominant-baseline": "central",
      "text-anchor": anchor,
      fill: color(ink),
      "font-size": String(px * fit),
      "font-weight": String(weight),
      "font-family": `var(--motive-font-${mono ? "mono" : "sans"})`,
    },
    value,
  )
}

// A through-route can split a header into shorter runs. Leave at least
// a third of the actual free run for the name, even during a fold.
function stripWidth(count: number, scale: number, available: number) {
  return Math.min(count * glyphPitch * scale, (Math.max(0, available) * 2) / 3)
}

function workStrip(
  parts: Vector[],
  work: readonly Ownership[],
  right: number,
  center: number,
  available: number,
  scale: number,
  ink: Ink,
) {
  if (!work.length) return 0
  const width = stripWidth(work.length, scale, available)
  const pitch = width / work.length
  for (const [i, { kind, title }] of work.entries()) {
    const size = pitch / glyphPitch
    parts.push(
      vector(
        "g",
        {
          "data-ownership": kind,
          role: "img",
          "aria-label": title,
          transform: `translate(${right - width + i * pitch + 5 * size} ${center - 8 * size}) scale(${size})`,
        },
        [
          vector("title", {}, title),
          vector("path", {
            d: symbols[kind].path,
            fill: "none",
            stroke: color(ink),
            "stroke-width": "1.5",
          }),
        ],
      ),
    )
  }
  return width
}

function status(
  x: number,
  y: number,
  active: boolean,
  entered: boolean,
  exited: boolean,
  scale: number,
  reverse = false,
): Vector[] {
  if (!active && !entered && !exited) return []
  const role = entered ? "entered" : exited ? "exited" : "active"
  const ink = reverse ? "executed-ink" : role
  const r = 6 * scale
  const dot = 3 * scale
  const inset =
    entered && exited
      ? line(
          `M${x - r / 2} ${y - r / 5}h${r}M${x} ${y - r * 0.65}v${r * 0.9}M${x - r / 2} ${y + r * 0.55}h${r}`,
          ink,
          1.25,
        )
      : entered || exited
        ? line(`M${x - r / 2} ${y}h${r}` + (entered ? `M${x} ${y - r / 2}v${r}` : ""), ink, 1.4)
        : vector("path", {
            d: `M${x - dot} ${y}a${dot} ${dot} 0 1 0 ${dot * 2} 0a${dot} ${dot} 0 1 0 ${-dot * 2} 0`,
            fill: color(ink),
            stroke: "none",
          })
  return [
    vector("g", { "data-status": entered && exited ? "entered-exited" : role }, [
      circle(x, y, r, "none", ink, 1.25),
      inset,
    ]),
  ]
}

const tint = (shape: Vector, opacity: string): Vector => ({
  ...shape,
  attributes: { ...shape.attributes, "fill-opacity": opacity },
})

function terminal(x: number, y: number, done: boolean, reverse: boolean) {
  const ink = reverse ? "executed-ink" : done ? "done" : "rejected"
  if (done) return [circle(x, y, 7.5, "none", ink, 1.5), circle(x, y, 4, ink)]
  return [
    line(`M${x - 3.25} ${y - 7.75}h6.5l4.5 4.5v6.5l-4.5 4.5h-6.5l-4.5-4.5v-6.5Z`, ink, 1.5),
    line(`M${x} ${y - 3.5}v4`, ink, 1.6),
    circle(x, y + 3.5, 1, ink),
  ]
}

function kindGlyph(x: number, y: number, parallel: boolean, region: boolean, amount: number): Vector[] {
  if (region) return [line(`M${x} ${y - 5}v10m4-10v10m4-10v10`, "muted", 1.25)]
  const width = 13 * amount
  const height = 10 * amount
  return [
    rect(x, y - height / 2, width, height, 2, "none", "muted", 1.25),
    line(
      parallel ? `M${x + width / 2} ${y - height / 2}v${height}` : `M${x} ${y - amount}h${width}`,
      "muted",
      1,
    ),
  ]
}

/** Draw in chart coordinates. The browser can move the entire group at
 * compositor speed without remaking geometry, labels, or focus targets. */
export function drawScene(scene: DiagramScene, paint: SelectionPaint, lod: SemanticLodTier, zoom: number) {
  return drawFrame(scene, paint, lod, zoom)
}

const terminalKind = (kind: string) => kind === "Done" || kind === "Error"

/** Leading and trailing insets inside an atomic card. The status slot is
 * reserved in every frame, so a title never moves when its state activates. */
function leafSlots(
  width: number,
  final: boolean,
  workCount: number,
  zoom: number,
  { scale, compact }: LabelSizes,
) {
  const left = final ? (compact ? 30 : 36) : compact ? 10 : 14
  const marker = width - (compact ? 15 : 18)
  // The clearance is in screen pixels, including at the lower mid-LOD stop.
  const room = (marker - left - 6 * scale - Math.min(44, 11 / zoom)) / 1.08
  return { left, marker, room, titleRoom: room - stripWidth(workCount, scale, room) }
}

/** Return mark, then the room left for the trigger inside a measured label. */
function labelSlots(width: number, stay: boolean, icon: boolean, compact: boolean) {
  const lead = icon ? (compact ? 18.75 : 15) : 0
  return { lead, available: width - (stay ? 22 : 12) - lead }
}

/** Peers share one size. Shrinking each word to its own box would make
 * otherwise equal states look like a hierarchy. Measurement guarantees the
 * minimum. In the far view legibility wins, so short names may stay larger. */
function peerSize(base: number, minimum: number, fits: readonly number[], compact: boolean) {
  const floor = compact ? Math.max(minimum, base * 0.82) : minimum
  return Math.min(base, Math.max(floor, Math.min(...fits)))
}

export function drawFrame(
  scene: DiagramScene,
  paint: SelectionPaint,
  lod: SemanticLodTier,
  zoom: number,
  pose?: Pose,
) {
  const detail = lod === "focus"
  const macro = lod === "macro"
  const sizes = labelSizes(zoom, lod)
  const { scale, compact } = sizes
  // Strokes keep their screen width. Thin them as the chart itself recedes.
  const stroke = compact ? 0.8 : 1

  const leafSize = peerSize(
    sizes.title,
    14,
    scene.states.flatMap(({ state, bounds }) =>
      state.children.length || state.kind === "History"
        ? []
        : [
            (14 *
              leafSlots(bounds.width, terminalKind(state.kind), ownership(state).length, zoom, sizes)
                .titleRoom) /
              textWidth(state.identity.id),
          ],
    ),
    compact,
  )
  // A container may lead its states slightly, but shouldn't dwarf them.
  const headerSize = compact ? sizes.header : Math.min(sizes.header, leafSize * 1.1)
  const triggers = new Map(
    [...scene.routes, ...scene.states.flatMap((state) => state.stays)].map((route) => {
      const { edge } = route
      const ink = paint.route(edge)
      const mark =
        edge.kind === "stay" ||
        (!macro && !ink.evidence && (edge.kind === "reentry" || ink.stayed || ink.escalates))
      const content = ink.evidence ? `${edge.label} ${ink.evidence.count}` : edge.label
      return [route, { ink, mark, content }] as const
    }),
  )
  const triggerSize = peerSize(
    sizes.route,
    11,
    [...triggers].flatMap(([{ edge, label }, { mark, content }]) => {
      if (!label || !edge.label) return []
      const { available } = labelSlots(label.width, edge.kind === "stay", mark, compact)
      return [(11 * available) / textWidth(content, true)]
    }),
    compact,
  )

  const dots = new Map<string, Point>()
  const planes: Array<{
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly fill: Ink
  }> = []
  function surfaceAt(px: number, py: number): Ink {
    for (let i = planes.length - 1; i >= 0; i--) {
      const plane = planes[i]!
      if (px >= plane.x && px <= plane.x + plane.width && py >= plane.y && py <= plane.y + plane.height) {
        return plane.fill
      }
    }
    return "canvas"
  }
  function statePlane(node: SceneState): Vector {
    const { id, state, stays } = node
    const bounds = pose?.boxes.get(node.bounds) ?? node.bounds
    const initial = node.initial && (pose?.boxes.get(node.initial) ?? node.initial)
    const { x, y, width: w, height: h } = bounds
    const cy = y + h / 2
    const { kind, identity } = state
    const nested = state.children.length > 0
    const region = state.containmentRole === "Region"
    const { work, isActive, plus, minus, evidence, emphasis, title } = paint.state(id, state)
    const solid = isActive && !nested && kind !== "History" && !evidence
    const fill =
      evidence?.fill ??
      (nested ? (isActive ? "active-plane" : "compound-fill") : solid ? "active" : "node-fill")
    if (nested) planes.push({ x, y, width: w, height: h, fill })
    const ink = isActive ? "active" : minus ? "exited" : region ? "region-separator" : "node-border"
    // The filled leaf carries the configuration. Its ancestors only trace
    // the path to it, so nested active frames don't compete with the leaf.
    const weight = ((isActive ? (region ? 1.35 : 1.6) : 1) + (evidence?.weight ?? 0) * 0.5) * stroke
    const fold = state.parentPath === undefined ? pose?.fold : undefined
    const expansion = fold?.expansion ?? (state.parentPath === undefined && nested ? 1 : 0)
    const radius = innerRadius(12, 4) + 4 * expansion
    const parts: Vector[] = [vector("title", {}, title)]
    if (emphasis)
      parts.push(
        rect(
          x - 4,
          y - 4,
          w + 8,
          h + 8,
          radius + 4,
          "none",
          "focus",
          emphasis === "primary" ? 2.5 : 1.75,
          emphasis === "linked" ? "3 4" : "",
        ),
      )
    if (kind === "History") {
      // Ring strokes are in screen pixels. Grow the badge at fitted zoom
      // and leave daylight between the strokes even in the macro view.
      const r = Math.min(Math.max(14 * scale, 8 / zoom), h / 2 - 3, 27)
      const ringGap = Math.min(0.4 * r, Math.max(0.32 * r, 1.85 / zoom))
      const badge = x + r + 4
      const left = badge + r + 6
      const space = x + w - 10 - left
      parts.push(
        rect(x, y, w, h, h / 2, fill, "history", stroke),
        circle(badge, cy, r, "none", "history", compact ? 0.9 : 1.4),
        circle(badge, cy, r - ringGap, "none", "history", compact ? 0.7 : 1),
        text(state.anatomy.history === "Deep" ? "H*" : "H", badge, cy, r * 0.82, "history", r * 1.1, true),
      )
      const strip = workStrip(parts, work, x + w - 10, cy, space, scale, "muted")
      parts.push(text(identity.id, left, cy, leafSize, "ink", space - strip, false, "start", 620))
    } else {
      const dash = minus && !plus ? "4 4" : region ? "5 4" : ""
      const body = rect(x, y, w, h, radius, fill)
      parts.push(
        nested
          ? { ...body, attributes: { ...body.attributes, "data-surface": "" } }
          : { ...body, attributes: { ...body.attributes, "data-node-hit": "" } },
      )
      const final = terminalKind(kind)
      const slots = leafSlots(w, final, work.length, zoom, sizes)
      let left = x + slots.left
      let marker = x + slots.marker
      let center = cy
      if (nested || fold) {
        // Both root shapes use the same title and status positions. Keep
        // the dividing rule below the title as the header narrows.
        const container = fold?.container ?? node
        const row = fold
          ? headerHeight + (fold.leaf.bounds.height - headerHeight) * (1 - expansion)
          : headerHeight
        center = y + row / 2
        if (nested) {
          const divider = y + Math.min(row, h - radius)
          parts.push(
            vector("path", {
              "data-node-hit": "",
              "data-surface": "",
              d: `M${x} ${divider}V${y + radius}q0 -${radius} ${radius} -${radius}h${w - 2 * radius}q${radius} 0 ${radius} ${radius}V${divider}Z`,
              fill: color(evidence?.fill ?? (isActive ? "active-fill" : "header-fill")),
            }),
            line(`M${x + 1} ${divider}H${x + w - 1}`, "hairline"),
          )
        }
        const titleWidth = (textWidth(identity.id) * headerSize) / 14
        const preferredStrip = work.length * glyphPitch * scale
        const glyph = detail ? (region ? 17 : 21) : 0
        const chipWidth = detail ? 74 : compact ? 123 : 102
        const wantChip = container.state.kind === "Parallel" && !macro
        const placed = placeHeader(
          container.header,
          titleWidth + preferredStrip + glyph + (wantChip ? chipWidth + 8 : 0),
          Math.max(zoom, 0.3),
        )
        if (placed) {
          // Keep the destination child list stable for Morph.patch. Project
          // the chosen run into the moving box, reserving its trailing slots.
          const dx = x - container.bounds.x
          const trailing = dx + w - container.bounds.width
          // Lend the title the counter's slot while there is nothing to count.
          const { title: lead, count } = placed
          const gap = count ? count.x - lead.x - lead.width : Infinity
          const spare = !evidence && gap >= 0 && gap < 7 ? count : undefined
          const width = spare ? spare.x + spare.width - lead.x : lead.width
          const offset = lead.x - container.bounds.x
          const reserved = 10 + (placed.marker === undefined ? 0 : 28) + (evidence && count ? 44 : 0)
          const ratio = Math.max(0, (w - reserved) / Math.max(1, container.bounds.width - reserved))
          const run = { x: x + offset * ratio, width: width * ratio }
          const inset = width >= glyph + titleWidth + preferredStrip ? glyph : 0
          const showChip = wantChip && width >= inset + titleWidth + chipWidth + 8 + preferredStrip
          // Keep glyphs at their normal size as long as the content fits.
          const needed = inset + titleWidth + preferredStrip + (showChip ? chipWidth + 8 : 0)
          const shrink = Math.min(1, run.width / Math.min(width, needed))
          const amount = fold?.expansion ?? 1
          left += (run.x + inset * shrink - left) * amount
          if (placed.marker !== undefined) marker += (placed.marker + trailing - marker) * amount
          if (nested) {
            if (inset) parts.push(...kindGlyph(run.x, center, kind === "Parallel", region, amount * shrink))
            const room = run.x + run.width - left
            const strip = workStrip(parts, work, run.x + run.width, center, room, scale * shrink, "muted")
            parts.push(
              text(
                identity.id,
                left,
                center,
                headerSize,
                "ink",
                room - strip - (showChip ? (chipWidth + 8) * shrink : 0),
                false,
                "start",
                620,
              ),
            )
            if (showChip) {
              const chip = left + (titleWidth + 8) * shrink
              const height = detail ? 18 : 24
              parts.push(
                tint(rect(chip, center - height / 2, chipWidth * shrink, height, 4, "ink"), "0.07"),
              )
              parts.push(
                text(
                  "PARALLEL",
                  chip + (chipWidth * shrink) / 2,
                  center,
                  compact ? 19 : (11 * headerSize) / 14,
                  "muted",
                  (chipWidth - 8) * shrink,
                  true,
                ),
              )
            }
            if (placed.marker !== undefined)
              parts.push(...status(marker, center, isActive, plus, minus, scale))
            if (evidence && placed.count) {
              const { x: start, width } = placed.count
              parts.push(
                text(
                  evidence.count,
                  start + width - 4 + trailing,
                  center,
                  11 * scale,
                  "ink",
                  width - 4,
                  true,
                  "end",
                ),
              )
            }
          }
        }
      }
      if (!nested) {
        // Split the space above the first dock between the incoming arrow
        // and the title, including the taller band on phones.
        const dock = stays[0]?.label
        const dockTop = dock && (pose?.boxes.get(dock) ?? dock).y
        const baseline =
          dockTop !== undefined
            ? (y + dockTop) / 2
            : fold
              ? center
              : evidence && !macro
                ? cy - 10 * scale
                : cy
        // A folding root moves both slots, so measure between them again.
        const room = fold ? slots.room + (marker - left - slots.marker + slots.left) / 1.08 : slots.room
        if (final) parts.push(...terminal(x + (compact ? 17 : 22), baseline, kind === "Done", solid))
        const nodeTitleSize = stays.length ? Math.min(leafSize, 31) : leafSize
        const titleInk = solid ? "executed-ink" : "ink"
        const strip = workStrip(
          parts,
          work,
          left + room,
          baseline,
          room,
          scale,
          solid ? "executed-ink" : "muted",
        )
        parts.push(
          text(identity.id, left, baseline, nodeTitleSize, titleInk, room - strip, false, "start", 620),
        )
        if (evidence && !macro) {
          const countWidth = stays.length ? w - (stays.at(-1)?.label?.width ?? 0) - 20 : w - 24
          parts.push(
            text(
              evidence.count,
              x + w - 12,
              y + h - 13 * scale,
              11 * scale,
              "ink",
              countWidth,
              true,
              "end",
            ),
          )
        }
        const border = rect(x, y, w, h, radius, "none", ink, weight, dash)
        parts.push({ ...border, attributes: { ...border.attributes, "data-surface": "" } })
        parts.push(...status(marker, baseline, isActive, plus, minus, scale, solid))
      }
      if (nested) {
        const border = rect(x, y, w, h, radius, "none", ink, weight, dash)
        parts.push({ ...border, attributes: { ...border.attributes, "data-surface": "" } })
      }
    }
    if (initial)
      dots.set("initial:" + identity.path, {
        x: initial.x + initial.width / 2,
        y: initial.y + initial.height / 2,
      })
    for (const stay of stays) parts.push(route(stay, solid, nested))
    return vector(
      "g",
      {
        "data-state": id,
        "data-kind": kind,
        "data-active": String(isActive),
        "data-emphasis": emphasis,
        "data-visits": evidence?.count,
        role: "group",
        "aria-label": title,
      },
      parts,
    )
  }

  function route(drawn: SceneRoute, solid = false, docked = false): Vector {
    const { edge, sections, junctions, label: measured } = drawn
    const { ink: painted, mark: icon, content } = triggers.get(drawn)!
    const label = measured && (pose?.boxes.get(measured) ?? measured)
    const { ran, ownerActive, candidate, emphasis, evidence, title } = painted
    // Emphasis darkens an arrow. Only one that ran takes the executed color.
    const roleOf = (reached: boolean) =>
      reached ? "executed" : emphasis ? "ink" : candidate ? "candidate" : "route"
    const weightOf = (target: number, reached: boolean) => {
      const quiet = !reached && !candidate && !emphasis && !evidence && edge.kind !== "initial"
      return (
        (reached ? 2 : candidate ? 1.5 : quiet ? 1.1 : 1.25) * stroke +
        painted.observedWeight(target) * 0.65 +
        (emphasis === "primary" ? 1.5 : emphasis ? 0.75 : 0)
      )
    }
    const parts: Vector[] = [vector("title", {}, title)]
    // Drawn last. In a dense far view a label may reach its own arrowhead.
    const arrows: Vector[] = []
    // The dot shares its route's lifetime, including exit ghosts.
    const dot = dots.get(edge.owner.value)
    if (dot) parts.push(circle(dot.x, dot.y, 5, "initial-dot"))
    // Branches share a trunk. Draw the one that ran over the others.
    const ordered = sections.toSorted(
      (a, b) => Number(painted.reached(a.target)) - Number(painted.reached(b.target)),
    )
    for (const part of ordered) {
      const { outside, target } = part
      const reached = painted.reached(target)
      const role = roleOf(reached)
      let { path, arrow, tick } = part
      const points = pose?.lines.get(part)
      const end = points?.at(-1) ?? part.section.end
      if (points) {
        const line = { start: points[0]!, bends: points.slice(1, -1), end }
        path = morphPath(arrow ? clearArrow(line) : line)
        // Opposing routes can briefly collapse to one point.
        const direction = points.some((p) => p.x !== end.x || p.y !== end.y)
          ? line
          : { ...line, start: { x: end.x - 1, y: end.y } }
        if (arrow) arrow = arrowPath(direction)
        if (tick) tick = tickAt(end, direction)
      }
      const dash =
        emphasis === "linked"
          ? "3 3"
          : edge.kind === "history"
            ? "3 4"
            : outside && tick
              ? "8 4"
              : candidate
                ? "6 4"
                : ""
      parts.push(
        vector("path", {
          "data-wire": reached ? "executed" : "",
          d: path,
          fill: "none",
          ...strokeStyle(role, weightOf(target, reached), dash),
          // A round cap would leave a stray dot where a label interrupts a dash.
          "stroke-linecap": dash ? "butt" : undefined,
        }),
      )
      if (arrow) {
        const { x, y } = end
        const transform = detail
          ? undefined
          : `translate(${x} ${y}) scale(${Math.min(scale, compact ? 1.5 : 1.3)}) translate(${-x} ${-y})`
        arrows.push(
          vector("path", {
            "data-arrow": reached ? "executed" : "",
            d: arrow,
            fill: color(role),
            transform,
          }),
        )
      }
      if (tick) parts.push(vector("g", { "data-reentry-port": "" }, [line(tick, role, 2.5)]))
      if (edge.fact)
        parts.push(
          vector("path", {
            "data-hit-route": edge.id.value,
            d: path,
            fill: "none",
            stroke: "transparent",
            "stroke-width": "24",
            "vector-effect": "non-scaling-stroke",
            "pointer-events": "stroke",
            "aria-hidden": "true",
          }),
        )
    }
    for (const junction of junctions) {
      const point = pose?.points.get(junction.point) ?? junction.point
      parts.push(circle(point.x, point.y, 3.25 * scale, roleOf(junction.targets.some(painted.reached))))
    }
    if (label) {
      const { x, y, width: w, height: h } = label
      const cx = x + w / 2
      const cy = y + h / 2
      const stay = edge.kind === "stay"
      const ink = solid
        ? "executed-ink"
        : ran
          ? "executed"
          : emphasis || candidate || (stay && ownerActive)
            ? "ink"
            : "muted"
      const { lead, available } = labelSlots(w, stay, icon, compact)
      const px = compact ? Math.min(h - 7, triggerSize) : triggerSize
      const advance = Math.min(available, textAdvance(content, px, true))
      const badge: Vector[] = []
      let middle = cx
      if (stay) {
        // Fit the capsule to its trigger. The measured label also reserves
        // room for a count. Docked in a header, it lines up with the status.
        const width = Math.min(w - 10, lead + advance + 16)
        const left = docked ? x + w - 5 - width : x + 5
        middle = left + width / 2
        const fill = solid
          ? "executed-ink"
          : (evidence?.fill ?? (ran ? (ownerActive ? "active-fill" : "surface-subtle") : "ink"))
        const border = emphasis ? (solid ? "executed-ink" : "focus") : "none"
        const chip = rect(left, y + 1, width, h - 2, (h - 2) / 2, fill, border, 1.5)
        badge.push(solid ? tint(chip, "0.12") : fill === "ink" ? tint(chip, "0.07") : chip)
      }
      // Center the return mark and its trigger as one group, at any width.
      const s = compact ? 1.25 : 1
      const start = middle - (lead + advance) / 2
      const halo = compact ? 4 : 9
      const plane = surfaceAt(cx, cy)
      if (icon) {
        const mid = start + 4 * s
        // An escalation leaves the machine upward. A stay returns.
        const d = painted.escalates
          ? `M${mid} ${cy + 4 * s}v${-8 * s}m${-3 * s} ${3 * s}l${3 * s} ${-3 * s} ${3 * s} ${3 * s}`
          : `M${mid + 4 * s} ${cy - 3 * s}v${5 * s}h${-8 * s}m${3 * s} ${-3 * s}l${-3 * s} ${3 * s} ${3 * s} ${3 * s}`
        if (!stay) badge.push(line(d, plane, halo))
        badge.push(line(d, ink, 1.25))
      }
      const verb = text(content, start + lead + advance / 2, cy, px, ink, available, true, "middle", 600)
      badge.push(
        stay
          ? verb
          : {
              ...verb,
              attributes: {
                ...verb.attributes,
                ...strokeStyle(plane, halo),
                "stroke-linejoin": "round",
                "paint-order": "stroke fill",
              },
            },
      )
      parts.push(vector("g", { "data-edge-label": edge.id.value, "aria-hidden": "true" }, badge))
    }
    if (painted.internal && sections[0]) {
      const first = sections[0]
      const { x, y } = pose?.lines.get(first)?.[0] ?? first.section.start
      parts.push(
        vector("g", { "data-internal-anchor": "" }, [
          vector("title", {}, "Parent stays active"),
          circle(x, y, 4 * scale, "node-fill", roleOf(ran), 1.7 * stroke),
        ]),
      )
    }
    parts.push(...arrows)
    return vector(
      "g",
      {
        "data-route": edge.id.value,
        "data-routing": edge.kind,
        "data-executed": String(ran),
        "data-candidate": String(candidate),
        "data-emphasis": emphasis,
        "data-visits": evidence?.count,
        role: "group",
        "aria-label": title,
      },
      parts,
    )
  }
  const layers = scene.states.map(statePlane)
  for (const routed of scene.routes) layers.push(route(routed))
  return layers
}

export function svgTransform(camera: DiagramCameraState, view: Viewport) {
  const { tx, ty, scale } = cameraTransform(camera, view)
  return `translate(${tx} ${ty}) scale(${scale})`
}

function serialize(node: Vector): string {
  const attributes = Object.entries(node.attributes)
    .map(([k, v]) => (v === undefined ? "" : ` ${k}="${escapeXml(v)}"`))
    .join("")
  const body =
    typeof node.children === "string" ? escapeXml(node.children) : node.children.map(serialize).join("")
  return `<${node.tag}${attributes}>${body}</${node.tag}>`
}

/** No DOM reads. All values interpolated from the chart are XML escaped. */
export function renderDiagramSvg(scene: DiagramScene, view: Viewport, options: DiagramPaint = {}): string {
  const camera = options.camera ?? fitBoundsToViewport(scene.size, view)
  const lod = options.lod ?? resolveLod(camera.zoom)
  const label = escapeXml(options.ariaLabel ?? `${scene.chartName} statechart`)
  const paint = selectionPaint(
    [...scene.routes, ...scene.states.flatMap((state) => state.stays)].map((r) => r.edge),
    options,
  )
  const body = drawScene(scene, paint, lod, camera.zoom).map(serialize).join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" data-motive-diagram="" data-lod="${lod}" width="${view.width}" height="${view.height}" role="img" aria-label="${label}" font-variant-numeric="lining-nums tabular-nums" stroke-linecap="round" stroke-linejoin="round"><g data-camera="" transform="${svgTransform(camera, view)}">${body}</g></svg>`
}
