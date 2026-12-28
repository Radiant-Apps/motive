import type { View } from "effect/ui"
import { SiteRoute } from "../contracts.js"
import type { CalloutName } from "../machine/callouts.js"
import { excerpts, type Excerpt } from "../machine/excerpts.js"
import { startMill } from "../machine/millWorker.js"
import type { MachineHandle } from "../machine/mount.js"
import { StartButtons, tokenizeTypeScript } from "./CodeFrame.js"
import type { SiteView } from "./Html.js"
import { MachineLoader } from "./MachineLoader.js"

export const thesis =
  "Composable, durable state machines in TypeScript and Effect. Verified at compile time, from browser workers to distributed clusters."

const tag = "motive-machine"
/** Fetch on connection, but leave the server markup alone until hydration has painted. */
function install() {
  if (typeof customElements === "undefined" || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      private session?: AbortController
      /** The live machine, once it has mounted. */
      machine?: MachineHandle | undefined
      connectedCallback() {
        this.start()
        // A page kept for the Back button must not keep the press worker or its lock with it.
        addEventListener("pagehide", this.stop)
        addEventListener("pageshow", this.resume)
      }
      disconnectedCallback() {
        removeEventListener("pagehide", this.stop)
        removeEventListener("pageshow", this.resume)
        this.stop()
      }
      private start() {
        const session = new AbortController()
        this.session = session
        const cutting = matchMedia("(prefers-reduced-motion: reduce)").matches ? undefined : startMill()
        if (cutting) session.signal.addEventListener("abort", cutting.mill.stop, { once: true })
        const scene =
          cutting &&
          import("../machine/scene/stage.js").catch((error: unknown) => {
            if (!session.signal.aborted) console.error(error)
            return undefined
          })
        void Promise.all([import("../machine/mount.js"), painted(session.signal), scene])
          .then(async ([{ mountMachine }, , stage]) => {
            if (session.signal.aborted) return
            const machine = await mountMachine(this, session.signal, stage, cutting)
            if (!session.signal.aborted) this.machine = machine
          })
          .catch((error: unknown) => {
            cutting?.mill.stop()
            if (!session.signal.aborted) console.error(error)
          })
      }
      private readonly stop = () => {
        this.session?.abort()
        this.machine = undefined
      }
      private readonly resume = ({ persisted }: PageTransitionEvent) => {
        if (persisted) this.start()
      }
    },
  )
}
/** Wait for hydration to adopt this subtree, then for one painted frame. */
async function painted(signal: AbortSignal) {
  const root = document.documentElement
  if (root.dataset.hydrated !== "true")
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (root.dataset.hydrated !== "true") return
        observer.disconnect()
        resolve()
      })
      observer.observe(root, { attributes: true, attributeFilter: ["data-hydrated"] })
      signal.addEventListener("abort", () => observer.disconnect(), { once: true })
    })
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
}

/** An instruction that floats beside a part of the machine and does what pressing that part does. */
const chip = <Msg>(h: SiteView<Msg>, name: string, label: string) =>
  h.button
    .class("ms-chip")
    .attrs({ type: "button", "data-do": name })
    .children(
      h.span.class("ms-beacon").attr("aria-hidden", "true"),
      h.span.attr("data-label", name).children(label),
    )
const extra = <Msg>(h: SiteView<Msg>, name: string, label: string) =>
  h.button.class("ms-chip", "ms-extra").attrs({ type: "button", "data-do": name }).children(label)

/** The page moves the card, its leader and the leader's tip. Everything starts at its layer's corner. */
const callout = <Msg>(h: SiteView<Msg>, name: CalloutName, ...chips: readonly View.Content<Msg>[]) =>
  h.div
    .class("ms-cue")
    .attr("data-cue", name)
    .children(
      h.span.class("ms-leader").attr("aria-hidden", "true"),
      h.span.class("ms-tip").attr("aria-hidden", "true"),
      h.div.class("ms-card").children(...chips),
    )

function code<Msg>(h: SiteView<Msg>, name: string, { file, passages }: Excerpt, hidden = false) {
  return h.figure
    .class("ms-excerpt")
    .attrs({ "data-excerpt": name, hidden: hidden ? "" : undefined })
    .children(
      h.figcaption(file),
      h.pre.children(
        h.code.children(
          passages.map(({ on, code }) =>
            h.span
              .class("ms-passage")
              .attr("data-on", on)
              .children(
                tokenizeTypeScript(code).map((line) =>
                  h.span.class("ms-row").children(
                    line.map(({ kind, text }) => h.span.attr("data-token", kind).children(text)),
                    "\n",
                  ),
                ),
              ),
          ),
        ),
      ),
    )
}
/** A field whose label changes as well carries a third name, for the page to find it by. */
const readout = <Msg>(
  h: SiteView<Msg>,
  fields: ReadonlyArray<readonly [name: string, label: string, live?: string]>,
) =>
  h.dl
    .class("ms-readout")
    .children(
      fields.map(([name, label, live]) =>
        h.div.children(
          h.dt.attrs({ "data-label": live }).children(label),
          h.dd.attr("data-read", name).children("–"),
        ),
      ),
    )

function floors<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  const window = (floor: number, ...children: readonly View.Content<Msg>[]) =>
    h.div
      .class("ms-window")
      .attr("data-window", String(floor))
      .children(...children)
  // Instructions keep the canvas's place on the screen. If they scrolled with their floor, a script
  // would have to move them back each frame, and the browser scrolls before it asks a script.
  const cues = (floor: number, ...children: readonly View.Content<Msg>[]) =>
    h.div
      .class("ms-cues")
      .attr("data-cues", String(floor))
      .children(...children)
  const floor = (index: number, title: string, body: string, controls: readonly View.Content<Msg>[]) =>
    h.section
      .class("ms-floor")
      .attrs({ "data-floor": String(index), "aria-labelledby": "floor-" + index })
      .children(
        h.div
          .class("ms-pin")
          .children(
            h.div
              .class("ms-side")
              .children(h.h2.attr("id", "floor-" + index).children(title), h.p(body), ...controls),
            window(index),
          ),
      )
  return h.div.class("ms-floors").children(
    h.section
      .class("ms-floor", "ms-hero")
      .attr("data-floor", "0")
      .children(
        h.div.class("ms-pin").children(
          h.div.class("ms-strip").children(
            h.div.class("ms-strip-inner").children(
              h.div
                .class("ms-lede")
                .children(
                  h.h1("Your TypeScript ", h.em.class("ms-display-serif").children("is"), " the spec."),
                  h.p(thesis),
                ),
              h.div.class("ms-hero-actions").children(
                StartButtons(h, "hero"),
                h.a
                  .class("ms-button", "ms-primary")
                  .attr(
                    "href",
                    SiteRoute.DocsLesson.href({ params: { section: "start", slug: "getting-started" } }),
                  )
                  .children("Start Tutorial →"),
                h.a.class("ms-button").attr("href", SiteRoute.Playground.href()).children("Playground"),
                // Every commit lands here, far too often to read aloud, so it only describes the button.
                h.button
                  .class("ms-live")
                  .attrs({
                    type: "button",
                    "data-do": "source",
                    "aria-expanded": "false",
                    "aria-controls": "machine-source",
                    "aria-labelledby": "machine-invite",
                    "aria-describedby": "machine-latest",
                  })
                  .children(
                    h.span
                      .class("ms-live-head")
                      .children(
                        h.span.class("ms-beacon").attr("aria-hidden", "true"),
                        h.span
                          .class("ms-invite")
                          .attrs({ id: "machine-invite", "data-label": "source" })
                          .children("Watch live TypeScript"),
                        h.span.class("ms-arrow").attr("aria-hidden", "true").children("→"),
                      ),
                    h.span
                      .class("ms-latest")
                      .attrs({ id: "machine-latest", "data-read": "latest" })
                      .children("Loading machine"),
                  ),
              ),
            ),
          ),
          window(0, MachineLoader(h)),
          h.aside
            .class("ms-drawer")
            .attrs({ id: "machine-source", "aria-label": "Live TypeScript" })
            .children(
              h.div.class("ms-drawer-head").children(
                h.span
                  .class("ms-drawer-title")
                  .children(
                    h.span.class("ms-drawer-dot").attr("aria-hidden", "true"),
                    h.strong("marbleMachine.ts"),
                    h.span.class("ms-drawer-status").attr("data-part", "status").children("Live"),
                  ),
                h.div.class("ms-drawer-actions").children(
                  h.button
                    .class("ms-drawer-btn")
                    .attrs({ type: "button", "data-drawer-action": "pause", "aria-pressed": "false" })
                    .children("Pause"),
                  h.button
                    .class("ms-drawer-btn", "ms-drawer-close")
                    .attrs({
                      type: "button",
                      "data-drawer-action": "close",
                      "aria-label": "Close live TypeScript",
                    })
                    .children("×"),
                ),
              ),
              h.dl.attr("data-part", "state"),
              h.pre.attrs({ "data-part": "source", tabindex: "0" }).children(h.code()),
              h.ol.attr("data-part", "trace"),
            ),
        ),
      ),
    cues(
      0,
      callout(
        h,
        "drop",
        chip(h, "drop", "Click to drop"),
        extra(h, "drop5", "+5").attr("aria-label", "Drop +5"),
      ),
      callout(h, "flip", chip(h, "flip", "Flip diverter")),
    ),
    floor(
      1,
      "Composable state machines, checked by TypeScript.",
      "States nest inside each other, run in parallel, and compose from reusable components. TypeScript checks reachable topology, invalid state reads, missing data, and unhandled outcomes at compile time, with assembly checks catching the remaining whole-chart constraints before a machine starts. Machines can also spawn supervised child actors, including recursive ones bounded by an explicit depth limit.",
      [
        readout(h, [
          ["socket", "Socket"],
          ["depth", "Well depth"],
          ["chamber", "Chamber"],
        ]),
        h.div.class("ms-code-card").children(
          h.div
            .class("ms-code-tabs")
            .attrs({ role: "group", "aria-label": "Inspect hardware source" })
            .children(
              h.button
                .attrs({ type: "button", "data-show": "compose", "aria-pressed": "true" })
                .children(h.strong("Socket"), h.span("marbleMachine.ts")),
              h.button
                .attrs({ type: "button", "data-show": "nest", "aria-pressed": "false" })
                .children(h.strong("Well"), h.span("chamber.ts")),
            ),
          code(h, "compose", excerpts.compose),
          code(h, "nest", excerpts.nest, true),
        ),
      ],
    ),
    cues(
      1,
      callout(h, "socket", chip(h, "snap", "Click socket to snap")),
      callout(h, "well", chip(h, "recurse", "Click well to recurse")),
    ),
    floor(
      2,
      "Timers, activities, and fair resource scheduling.",
      "Durable timers, long-running activities, and child machines are scoped to the state that started them and cancelled automatically on exit. Shared quotas and worker pools are scheduled directly in the runtime with FIFO, strict priority, bounded priority, or weighted fair queuing.",
      [code(h, "schedule", excerpts.schedule)],
    ),
    cues(
      2,
      h.div
        .class("ms-lanes")
        .attr("aria-hidden", "true")
        .children(
          [1, 2, 3, 4].map((n) =>
            h.span
              .class("ms-lane-tag")
              .attr("data-lane-tag", String(n))
              .children(
                h.span.class("ms-lane-dot"),
                h.strong("L" + n),
                h.span.class("ms-lane-role").attr("data-lane-tag-role", String(n)),
              ),
          ),
        ),
      callout(
        h,
        "dial",
        chip(h, "turn", "Turn dial · FIFO"),
        h.div
          .class("ms-chip", "ms-stops")
          .attrs({ role: "group", "aria-label": "Discipline" })
          .children(
            [
              ["Fifo", "FIFO"],
              ["StrictPriority", "Priority"],
              ["Bounded", "Bounded"],
              ["WeightedFair", "WFQ"],
            ].map(([policy, label]) =>
              h.button
                .attrs({
                  type: "button",
                  "data-policy": policy,
                  "aria-pressed": policy === "Fifo" ? "true" : "false",
                })
                .children(label),
            ),
          ),
      ),
      callout(h, "supply", chip(h, "supply", "Drop 5")),
    ),
    floor(
      3,
      "Atomic commits and crash recovery.",
      "Every transition commits state, idempotency receipts, and pending work in one atomic transaction across IndexedDB, SQLite, or Postgres. If a worker dies mid-flight or a browser tab reloads, the successor resumes from the last committed checkpoint without replaying history. Saved Activity outcomes are not re-run; work still in flight, or outbound settlement after a crash, can retry under a stable idempotency key and monotonic settlement order so external systems can deduplicate and fence writes.",
      [
        readout(h, [
          ["worker", "Worker"],
          ["delivery", "Stamp", "stamp"],
          ["effects", "Effect count"],
          ["journal", "IndexedDB"],
        ]),
        code(h, "survive", excerpts.survive),
      ],
    ),
    cues(3, callout(h, "power", chip(h, "power", "Pull switch to cut power"))),
  )
}

/** The homepage's working machine: four floors of page over one sticky canvas. */
export function MarbleMachine<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  install()
  return h
    .el(tag)
    .attr("class", "ms-machine")
    .children(
      h.div.class("ms-stage").attr("aria-hidden", "true"),
      h.lazy(floors<Msg>),
      h.p.class("ms-sr-only").attrs({ role: "status", "aria-live": "polite", "data-part": "announce" }),
    )
}
