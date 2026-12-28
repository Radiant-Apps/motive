import * as Layout from "@radiantops/motive-ui/Layout"
import { describe, expect, it } from "vitest"
import { straighten, type StraightenInput } from "../src/internal/straighten.js"

const point = (x: number, y: number) => new Layout.Point({ x, y })
const bounds = new Layout.Bounds({ x: 40, y: 100, width: 140, height: 54 })
const target = { portId: "in", bounds }

/** Down, a sideways step, then down into the top of the target. */
function kinked(step: number, more: Partial<StraightenInput> = {}): StraightenInput {
  return {
    points: [point(100, 0), point(100, 80), point(100 + step, 80), point(100 + step, 100)],
    source: undefined,
    target,
    label: undefined,
    ...more,
  }
}
function run(input: StraightenInput, others: Readonly<Record<string, Layout.Point>> = {}) {
  const end = input.points.at(-1)!
  const ports = new Map([["in", point(end.x, end.y)], ...Object.entries(others)])
  const [route] = straighten([input], ports, () => [...ports.keys()])
  return { route, port: ports.get("in") }
}

describe("straighten", () => {
  it("slides a free port under its wire and moves the port with the route", () => {
    for (const step of [-11, -2, 5]) {
      const { route, port } = run(kinked(step))
      expect(route).toEqual([point(100, 0), point(100, 100)])
      expect(port).toEqual(point(100, 100))
    }
  })

  it("does the same at the source", () => {
    const { points } = kinked(6)
    const { route, port } = run(
      {
        points: points.toReversed(),
        source: target,
        target: undefined,
        label: undefined,
      },
      { in: point(106, 100) },
    )
    expect(route).toEqual([point(100, 100), point(100, 0)])
    expect(port).toEqual(point(100, 100))
  })

  it("keeps a deliberate bend, a crowded side, a corner and a labelled leg", () => {
    const unchanged = (input: StraightenInput, others?: Readonly<Record<string, Layout.Point>>) => {
      const { route, port } = run(input, others)
      expect(route).toEqual(input.points)
      expect(port).toEqual(input.points.at(-1))
    }
    unchanged(kinked(20))
    unchanged(kinked(6), { sibling: point(90, 100) })
    unchanged(
      kinked(6, {
        target: { portId: "in", bounds: new Layout.Bounds({ x: 90, y: 100, width: 140, height: 54 }) },
      }),
    )
    unchanged(kinked(6, { label: new Layout.Bounds({ x: 90, y: 84, width: 30, height: 10 }) }))
    unchanged(kinked(6, { target: undefined }))
    // A hairpin reverses direction. It is a return, not a kink.
    unchanged({
      ...kinked(0),
      points: [point(100, 0), point(100, 120), point(106, 120), point(106, 100)],
    })
  })
})
