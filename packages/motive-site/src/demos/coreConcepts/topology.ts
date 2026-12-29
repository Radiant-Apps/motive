import type { SiteView } from "../../components/Html.js"
import { active, type hierarchy } from "./ticket.js"

// Keep type legible on phones by moving the terminal above Assigned and
// routing Resolve vertically. All positions are in the same SVG user space.
export function topology(
  h: SiteView<string>,
  runs: ReturnType<typeof hierarchy>,
  nested: boolean,
  compact: boolean,
) {
  const { snapshot, trace } = nested ? runs.nested : runs.flat
  const current = active(snapshot)
  const last = trace.at(-1)?.step?.trace?.[0]
  const winner = last?.winners[0]
  const source = winner && snapshot.program.nodes[winner.source]!.tag
  const label = (x: number, y: number, value: string) =>
    h
      .el("text")
      .attrs({ x: String(x), y: String(y), "text-anchor": "middle" })
      .children(value)
  function box(tag: string, x: number, y: number, width: number, lines = [tag]) {
    const on = current.includes(tag)
    return h.g
      .class("cc-node")
      .attr("data-active", String(on))
      .children(
        h.rect.attrs({
          x: String(x - width / 2),
          y: String(y - 23),
          width: String(width),
          height: "46",
          rx: "8",
        }),
        on && h.circle.attrs({ cx: String(x - width / 2 + (compact ? 8 : 11)), cy: String(y), r: "3.5" }),
        lines.map((line, i) => label(x + (on ? 6 : 0), y + 5 + (i - (lines.length - 1) / 2) * 16, line)),
      )
  }
  function arrow(
    from: string,
    event: string,
    x: number,
    y: number,
    length: number,
    turn: number,
    dx: number,
    dy: number,
  ) {
    const live = source === from && last?.trigger === "e:" + event
    return h.g
      .class("cc-edge")
      .attr("data-taken", String(live))
      .children(
        h.path.attrs({
          transform: "translate(" + x + " " + y + ") rotate(" + turn + ")",
          d: "M0 0H" + length + "m-6 -4 6 4 -6 4",
        }),
        label(x + dx, y + dy, event),
      )
  }
  const [left, right, top, bottom] = compact ? [72, 250, 132, 274] : [116, 354, 85, 219]
  const center = (left + right) / 2
  const width = compact ? 322 : 662
  const w = compact ? 112 : 148
  const p = compact ? 140 : 214
  const inset = compact ? 6 : 10
  const end = right + w / 2 + (compact ? 10 : 18)
  function pair(from: string, x: number, begin: number, finish: number) {
    const length = finish - begin - 3
    return [
      arrow(from, "Pause", x - 35, begin, length, 90, 28, length / 2 - 6),
      arrow(
        nested ? "Paused" : "PausedFrom" + from,
        "Resume",
        x + 35,
        finish,
        length,
        -90,
        -32,
        22 - length / 2,
      ),
    ]
  }
  const description =
    current.join(" → ") + (source ? " · " + source + " handled " + last!.trigger.slice(2) : "")
  return h.svg
    .class(compact ? "cc-compact" : "cc-wide")
    .attrs({
      role: "img",
      "aria-label": description,
      viewBox: "0 0 " + width + " " + (bottom + 37),
    })
    .children(
      nested &&
        h.g
          .class("cc-parent")
          .attr("data-active", String(current.includes("Working")))
          .children(
            h.rect.attrs({
              x: String(inset),
              y: String(top - (compact ? 56 : 67)),
              width: String(end - inset),
              height: compact ? "94" : "105",
              rx: "14",
            }),
            label(inset + 49, top - (compact ? 34 : 43), "Working"),
            h.circle.attrs({ cx: String(center), cy: String(top + 38), r: "12" }),
            label(center, top + 42, "H*"),
          ),
      box("Unassigned", left, top, w),
      box("Assigned", right, top, w),
      arrow(
        "Unassigned",
        "Assign",
        left + w / 2,
        top,
        right - left - w - 3,
        0,
        (right - left - w) / 2,
        -10,
      ),
      compact
        ? [
            box("Resolved", right, 25, w),
            arrow("Assigned", "Resolve", right, top - 23, top - 74, -90, 34, -42),
          ]
        : [
            box("Resolved", 589, top, 138),
            arrow(
              "Assigned",
              "Resolve",
              right + w / 2,
              top,
              517 - right - w / 2,
              0,
              (520 - right - w / 2) / 2 + (nested ? 9 : 0),
              -10,
            ),
          ],
      nested
        ? [
            box("Paused", center, bottom, w),
            arrow("Working", "Pause", center - 35, top + 38, bottom - top - 64, 90, -29, 38),
            arrow("Paused", "Resume", center, bottom - 23, bottom - top - 76, -90, 36, -24),
          ]
        : [left, right].flatMap((x, i) => {
            const name = i ? "Assigned" : "Unassigned"
            return [
              box(
                "PausedFrom" + name,
                x,
                bottom,
                p,
                compact ? ["PausedFrom", name] : ["PausedFrom" + name],
              ),
              ...pair(name, x, top + 23, bottom - 23),
            ]
          }),
    )
}
