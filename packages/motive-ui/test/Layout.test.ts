/**
 * @module
 *
 * Schema round-trip witnesses for the primitive-neutral layout boundary.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import * as Layout from "../src/Layout.js"

const id = (value: string) => new Layout.SemanticId({ value })

const request = new Layout.LayoutRequest({
  generation: new Layout.LayoutGeneration({ value: 7 }),
  anatomySignature: "anatomy-v1",
  viewport: new Layout.ViewportConstraint({ width: 1024, height: 768, padding: 24 }),
  roots: [
    new Layout.LayoutNode({
      id: id("state:root"),
      role: "State",
      documentOrder: 0,
      size: new Layout.Size({ width: 300, height: 200 }),
      labels: [],
      ports: [],
      children: [
        new Layout.LayoutNode({
          id: id("state:root:initial"),
          parentId: id("state:root"),
          role: "Initial",
          documentOrder: 0,
          size: new Layout.Size({ width: 12, height: 12 }),
          labels: [],
          ports: [],
          children: [],
        }),
        new Layout.LayoutNode({
          id: id("transition:root-to-child:source-anchor"),
          parentId: id("state:root"),
          role: "TransitionAnchor",
          documentOrder: 1,
          size: new Layout.Size({ width: 14, height: 14 }),
          labels: [],
          ports: [
            new Layout.LayoutPort({
              id: id("transition:root-to-child:port:source"),
              ownerId: id("transition:root-to-child:source-anchor"),
              size: new Layout.Size({ width: 1, height: 1 }),
            }),
          ],
          children: [],
        }),
      ],
    }),
  ],
  transitions: [],
})

const result = new Layout.LayoutResult({
  generation: request.generation,
  anatomySignature: request.anatomySignature,
  decision: new Layout.LayoutDecision({ direction: "right", tier: "downTieBreak" }),
  contentSize: new Layout.Size({ width: 320, height: 220 }),
  nodes: [
    new Layout.PositionedNode({
      id: id("state:root"),
      bounds: new Layout.Bounds({ x: 10, y: 10, width: 300, height: 200 }),
    }),
  ],
  ports: [],
  labels: [],
  transitions: [],
})

const failures = Schema.Union([Layout.InvalidLayoutInput, Layout.LayoutUnavailable, Layout.LayoutFailed])

describe("Layout", () => {
  it.effect("round-trips requests and results", () =>
    Effect.gen(function* () {
      const encodedRequest = yield* Schema.encodeUnknownEffect(Layout.LayoutRequest)(request)
      expect(yield* Schema.decodeEffect(Layout.LayoutRequest)(encodedRequest)).toEqual(request)
      const encodedResult = yield* Schema.encodeUnknownEffect(Layout.LayoutResult)(result)
      expect(yield* Schema.decodeEffect(Layout.LayoutResult)(encodedResult)).toEqual(result)
    }),
  )

  it.effect("round-trips every public layout failure", () =>
    Effect.gen(function* () {
      const values: ReadonlyArray<Layout.LayoutFailure> = [
        new Layout.InvalidLayoutInput({ generation: request.generation, reason: "bad input" }),
        new Layout.LayoutUnavailable({ generation: request.generation, reason: "offline" }),
        new Layout.LayoutFailed({ generation: request.generation, reason: "failed" }),
      ]
      for (const value of values) {
        const encoded = yield* Schema.encodeUnknownEffect(failures)(value)
        expect(yield* Schema.decodeEffect(failures)(encoded)).toMatchObject({
          _tag: value._tag,
          generation: value.generation,
          reason: value.reason,
        })
      }
    }),
  )
})
