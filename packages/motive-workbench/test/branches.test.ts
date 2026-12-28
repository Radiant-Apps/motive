// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest"
import { ReadModel } from "@radiantops/motive-ui"
import { DateTime, Effect } from "effect"
import { HtmlServer } from "effect/ui/html"
import { buildLayoutRequest, diagramAnatomy, StatechartDiagram } from "../src/Diagram.js"
import type { DiagramProps } from "../src/Contracts.js"
import { MacrostepDetails } from "../src/Inspector.js"
import { ConfigurationPreview } from "../src/workbench/Shell.js"
import { StatusBar, type WorkbenchInput } from "../src/Workbench.js"
import {
  branchRows,
  edited,
  escalatedRow,
  foreignRow,
  gate,
  loan,
  observed,
  reentryRows,
  selfRow,
  session,
  shelf,
  signalsOf,
} from "./branches-fixture.js"
import { read } from "./diagram-fixture.js"
import { position } from "./diagram-layout.js"

function element(html: string) {
  const host = document.createElement("main")
  host.innerHTML = html
  return host
}
const layoutOf = (model: ReadModel.StatechartReadModel) =>
  position(buildLayoutRequest(model, { width: 1200, height: 800 }, 1))
const draw = (props: Pick<DiagramProps, "model"> & Partial<DiagramProps>) =>
  Effect.map(
    HtmlServer.renderToHtml(StatechartDiagram, {
      layout: layoutOf(props.model),
      presentation: "document",
      ...props,
    }),
    ({ failures, html }) => {
      expect(failures).toEqual([])
      return element(html)
    },
  )
const inspect = (model: ReadModel.StatechartReadModel, selected: ReadModel.InspectStepRow) =>
  read(
    ReadModel.projectInspection({
      model,
      selected,
      armingRows: [],
      referenceTime: DateTime.makeUnsafe(0),
    }),
  )
const input = (model: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow): WorkbenchInput => ({
  model,
  layout: null,
  inspection: inspect(model, row),
  rows: [
    {
      seq: row.seq,
      occurredAtMs: 0,
      causeKind: "External",
      triggerLabel: "Submit",
      moved: true,
      activeStateCount: 2,
      summaryText: "Review",
    },
  ],
  totalRetainedCount: 1,
  retainedStartSeq: row.seq,
  liveHeadSeq: row.seq,
  selectedSeq: row.seq,
  pinned: true,
  availability: "Ready",
  paintMode: "model",
  inspectorMode: "State",
  focusedId: null,
  anatomyId: null,
  acceptedEvents: [],
  onCommand: () => {},
})

/** Each rule that ran, its description, and where its painted arrows end. The
 * test layout ends the arrow to target `n` of an edge `n * 8` below the first. */
const painted = (model: ReadModel.StatechartReadModel, host: HTMLElement) =>
  [...host.querySelectorAll<SVGElement>('[data-route][data-executed="true"]')].map((route) => {
    const edge = diagramAnatomy(model).edges.find(({ id }) => id.value === route.dataset.route)!
    const { sections } = layoutOf(model).transitions.find(
      ({ transitionId }) => transitionId.value === edge.id.value,
    )!
    return [
      edge.id.value.slice("transition:".length),
      route.querySelector("title")!.textContent,
      [...route.querySelectorAll('[data-arrow="executed"]')].map((arrow) => {
        const target = sections.findIndex(({ end }) =>
          arrow.getAttribute("d")!.includes(` L${end.x} ${end.y} `),
        )
        return target + " " + edge.targets[target]?.value
      }),
    ]
  })

it.effect("paints the arrow of the branch that ran, and no arrow when it stayed", () =>
  Effect.gen(function* () {
    const rows = yield* branchRows
    const at = (seq: number) =>
      Effect.map(
        draw({ model: loan, signals: signalsOf(loan, rows[seq - 1]!), paintMode: "model" }),
        (host) => painted(loan, host),
      )
    expect(yield* at(2)).toEqual([
      [
        "Request.Open#2",
        "Ask, Executed branch #1, stayed, other targets: Request.Approved, Potential exit before guards",
        [],
      ],
    ])
    expect(yield* at(3)).toEqual([["Ledger#0", "Decide / Score, Executed branch #1, stayed", []]])
    expect(yield* at(5)).toEqual([
      ["Ledger#0", "Decide / Score, Executed branch #0, stayed", []],
      [
        "Request.Open#0",
        "Decide, Executed branch #0, to Request.Approved, other targets: Request.Rejected",
        ["0 state:Request.Approved"],
      ],
      [
        "Request.Approved.Checking#0",
        "always, Executed branch #1, to Request.Approved.Small, other targets: Request.Approved.Large",
        ["1 state:Request.Approved.Small"],
      ],
    ])
    expect((yield* at(7))[1]).toEqual([
      "Request.Open#0",
      "Decide, Executed branch #1, to Request.Rejected, other targets: Request.Approved",
      ["1 state:Request.Rejected"],
    ])
    // Two branches lead to one state. Each has its own arrow.
    expect((yield* at(9))[0]).toEqual([
      "Request.Open#1",
      "Settle, Executed branch #1, to Request.Approved",
      ["1 state:Request.Approved"],
    ])
    expect((yield* at(11))[0]).toEqual([
      "Request.Open#1",
      "Settle, Executed branch #0, to Request.Approved",
      ["0 state:Request.Approved"],
    ])
  }),
)

it.effect("describes a target that the machine was already in as a stay", () =>
  Effect.gen(function* () {
    const row = yield* selfRow
    const host = yield* draw({ model: gate, signals: signalsOf(gate, row), paintMode: "model" })
    expect(painted(gate, host)).toEqual([
      [
        "Open#0",
        "Knock, Executed branch #1, stayed, other targets: Shut, Potential exit before guards",
        [],
      ],
    ])
    const { html } = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection: inspect(gate, row) })
    expect(element(html).textContent).toContain("Open#0 · branch #1 → Stay")
  }),
)

it.effect("names the state that reentered apart from the state that it led to", () =>
  Effect.gen(function* () {
    const [, fill, shake] = yield* reentryRows
    const titles = (row: ReadModel.InspectStepRow) =>
      Effect.map(draw({ model: shelf, signals: signalsOf(shelf, row), paintMode: "model" }), (host) =>
        painted(shelf, host).map(([, title]) => title),
      )
    expect(yield* titles(fill!)).toEqual(["Fill, Executed branch #0, reentered Box, to Box.Full"])
    expect(yield* titles(shake!)).toEqual(["Shake, Executed, reentered Box"])
  }),
)

it.effect("does not judge the rules of a step without a trace", () =>
  Effect.gen(function* () {
    const row = { ...(yield* branchRows)[1]!, trace: [] }
    const { html } = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection: inspect(loan, row) })
    const text = element(html).textContent
    expect(text).toContain("No microsteps recorded")
    expect(text).not.toContain("Candidates")
    expect(text).not.toContain("Did not run")
  }),
)

it.effect("describes an escalation as one, and paints nothing in the other region", () =>
  Effect.gen(function* () {
    const row = yield* escalatedRow
    const host = yield* draw({ model: session, signals: signalsOf(session, row), paintMode: "model" })
    expect(painted(session, host)).toEqual([
      ["Left#0", expect.stringMatching(/, Executed branch #0, escalated$/), []],
    ])
    const { html } = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection: inspect(session, row) })
    const text = element(html).textContent
    expect(text).toContain("Left#0 · branch #0 → Escalate")
    expect(text).not.toContain("EmitAudited")
  }),
)

it.effect("darkens an arrow under the pointer without painting it as one that ran", () =>
  Effect.gen(function* () {
    const row = (yield* branchRows)[4]!
    const id = "transition:Request.Open#0"
    const host = yield* draw({
      model: loan,
      signals: signalsOf(loan, row),
      paintMode: "model",
      brush: { hoveredTransitionId: id },
    })
    expect(
      [...host.querySelectorAll(`[data-route="${id}"] [data-arrow]`)].map((arrow) => [
        arrow.getAttribute("data-arrow"),
        arrow.getAttribute("fill"),
      ]),
    ).toEqual([
      ["", "var(--motive-ink)"],
      ["executed", "var(--motive-executed)"],
    ])
  }),
)

it.effect("still offers a rule that stayed as a way out", () =>
  Effect.gen(function* () {
    const rows = yield* branchRows
    const offered = (seq: number) =>
      Effect.map(
        draw({ model: loan, signals: signalsOf(loan, rows[seq - 1]!), paintMode: "model" }),
        (host) =>
          [...host.querySelectorAll('[data-route][data-candidate="true"]')].map((route) =>
            route.getAttribute("data-route"),
          ),
      )
    const open = [0, 1, 2].map((rule) => "transition:Request.Open#" + rule)
    expect(yield* offered(2)).toEqual(open)
    expect(yield* offered(3)).toEqual(open)
    expect(yield* offered(5)).toEqual(["transition:Request.Approved#0"])
  }),
)

it.effect("weighs each branch by its own visits", () =>
  Effect.gen(function* () {
    const host = yield* draw({
      model: loan,
      signals: null,
      paintMode: "observed",
      temporalIndex: yield* observed,
    })
    const widths = [...host.querySelectorAll('[data-route="transition:Request.Open#0"] [data-wire]')].map(
      (wire) => Number(wire.getAttribute("stroke-width")),
    )
    expect(widths).toHaveLength(2)
    expect(widths[0]).toBeGreaterThan(widths[1]!)
    expect(host.querySelector('[data-route="transition:Request.Open#0"]')?.textContent).toContain("×4")
  }),
)

it.effect("names the branch, where it led and what it did beside the step", () =>
  Effect.gen(function* () {
    const rows = yield* branchRows
    const details = (row: ReadModel.InspectStepRow) =>
      Effect.map(
        HtmlServer.renderToHtml(MacrostepDetails, { inspection: inspect(loan, row) }),
        ({ html }) => element(html),
      )
    const rush = (yield* details(rows[10]!)).textContent
    expect(rush).toContain("Request.Open#1 · branch #0 → Request.Approved")
    expect(rush).not.toContain("do not identify")
    const stayed = yield* details(rows[1]!)
    expect(stayed.textContent).toContain("✓ RanRequest.Open#2 · branch #1 → Stay")
    expect(stayed.textContent).toContain("Did not runRequest.Open#2 · branch #0 → Request.Approved")
    expect(
      [...stayed.querySelectorAll("li[data-selected]")].map((item) => item.getAttribute("data-selected")),
    ).toEqual(["false", "true"])
    const preview = yield* HtmlServer.renderToHtml(ConfigurationPreview, input(loan, rows[6]!))
    expect(preview.failures).toEqual([])
    expect(element(preview.html).textContent).toContain("Request.Open#0 · branch #1")
  }),
)

it.effect("says that the rules of a step are unavailable, and shows none", () =>
  Effect.gen(function* () {
    const row = yield* foreignRow
    const p = input(edited, row)
    const text = <E, R>(
      rendered: Effect.Effect<{ readonly failures: readonly unknown[]; readonly html: string }, E, R>,
    ) =>
      Effect.map(rendered, ({ failures, html }) => {
        expect(failures).toEqual([])
        return element(html).textContent
      })
    const details = yield* text(HtmlServer.renderToHtml(MacrostepDetails, { inspection: p.inspection! }))
    expect(details).toContain("The saved step and this chart do not identify which rules and actions ran.")
    expect(details).toContain("Review")
    expect(details).not.toContain("Draft#")
    expect(yield* text(HtmlServer.renderToHtml(StatusBar, p))).toContain("Rules unavailable for this step")
    const preview = yield* text(HtmlServer.renderToHtml(ConfigurationPreview, p))
    expect(preview).toContain("Rules unavailable for this step")
    expect(preview).not.toContain("Draft#")
    const host = yield* draw({ model: edited, signals: signalsOf(edited, row), paintMode: "model" })
    expect(painted(edited, host)).toEqual([])
    expect(host.querySelector('article[data-state-path="Review"]')?.getAttribute("data-active")).toBe(
      "true",
    )
  }),
)
