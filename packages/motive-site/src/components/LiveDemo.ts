import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"

/** What a demo draws on. The signal aborts when the reader resets it or leaves the page. */
export interface Stage {
  readonly controls: HTMLElement
  readonly status: HTMLElement
  readonly body: HTMLElement
  readonly signal: AbortSignal
}

// The engine, the storage and the charts arrive with the first answer. Until
// then a page with a demo costs no more than its question.
const demos = {
  migration: async () => (await import("../demos/migrationDemo.js")).migrationDemo,
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

export function button(id: string, label: string, act: () => void) {
  const node = element("button", label, "ms-button")
  node.type = "button"
  node.dataset.demoAction = id
  node.addEventListener("click", act)
  return node
}

const tag = "motive-live-demo"
function install() {
  if (typeof customElements === "undefined" || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      private session?: AbortController
      connectedCallback() {
        queueMicrotask(() => {
          if (this.isConnected) this.reset()
        })
        // A page kept for the Back button must not return with a run that was cut off.
        addEventListener("pagehide", this.reset)
      }
      disconnectedCallback() {
        removeEventListener("pagehide", this.reset)
        this.session?.abort()
      }
      private readonly reset = () => {
        this.session?.abort()
        const session = new AbortController()
        this.session = session
        const { demo, question = "", options = "[]" } = this.dataset
        const choices = element("div", undefined, "ms-demo-actions")
        choices.setAttribute("role", "group")
        choices.setAttribute("aria-label", question)
        const controls = element("div")
        const status = element("p", undefined, "ms-demo-status")
        status.setAttribute("role", "status")
        const body = element("div")
        let loading = false
        const choose = async (label: string) => {
          if (loading) return
          loading = true
          status.textContent = "Running…"
          try {
            const start = await demos[demo as keyof typeof demos]()
            if (session.signal.aborted) return
            choices.replaceChildren(
              element("p", "Your prediction · " + label),
              button("reset", "Reset lab", () => {
                this.reset()
                this.querySelector("button")?.focus()
              }),
            )
            status.textContent = ""
            start({ controls, status, body, signal: session.signal })
            controls.querySelector("button")?.focus({ preventScroll: true })
          } catch (error) {
            loading = false
            status.textContent = error instanceof Error ? error.message : String(error)
          }
        }
        choices.append(
          ...(JSON.parse(options) as string[]).map((label) =>
            button("predict", label, () => void choose(label)),
          ),
        )
        this.replaceChildren(choices, controls, status, body)
      }
    },
  )
}

export const demoStyles = `@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-prose .ms-demo {
      margin-block: 1.5rem; padding: clamp(14px, 2vw, 20px); font-size: 15px;
      background: var(--ms-surface); border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font-variant-numeric: tabular-nums lining-nums; scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .ms-demo .ms-eyebrow { color: var(--ms-accent); }
    .ms-demo h3 { margin-block: 4px 6px; font-size: 20px; }
    .ms-demo h4 { font-size: 14px; letter-spacing: -.01em; }
    .ms-prose .ms-demo p { margin-block: 0; }
    motive-live-demo { display: grid; gap: 12px; margin-block-start: 14px; min-block-size: 38px; }
    motive-live-demo > div:empty { display: none; }
    .ms-demo-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .ms-demo-actions > p { flex: 1 1 150px; font-size: 14px; }
    .ms-demo .ms-button { scroll-margin-block: calc(var(--ms-header) + 12px) 12px; }
    .ms-demo .ms-button[aria-disabled="true"] {
      cursor: default; transform: none; box-shadow: none;
      background: var(--ms-canvas); color: var(--ms-ink-muted); border-color: var(--ms-hairline);
    }
    .ms-demo .ms-demo-status { color: var(--ms-accent); font-size: 14px; }
    /* Stay in the accessibility tree while empty, or the first announcement can be missed. */
    .ms-prose .ms-demo .ms-demo-status:empty { margin-block-start: -12px; }
    .ms-demo-ledger { display: grid; gap: 14px; }
    .ms-demo-ledger section { padding-block-start: 12px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-demo-ledger dl { margin-block-start: 8px; }
    .ms-demo-ledger dl > div {
      grid-template-columns: minmax(0, min(42%, 11rem)) minmax(0, 1fr); gap: 2px 12px; padding-block: 4px;
    }
    .ms-demo-ledger summary {
      display: list-item; padding-block: 4px; color: var(--ms-accent); font-size: 13px;
    }
    .ms-demo-ledger pre {
      max-block-size: 280px; overflow: auto; padding: 10px; white-space: pre-wrap;
      background: var(--ms-code-bg); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
      font: 400 12px/1.5 var(--ms-mono);
    }
  }
}`

/** A question about something the reader can then run on the page. */
export const LiveDemo = Html.component({
  name: "MotiveLiveDemo",
  props: Schema.Struct({
    demo: Schema.Literal("migration"),
    title: Schema.String,
    question: Schema.String,
    options: Schema.Array(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  head: () => [HtmlHead.style(demoStyles)],
  view(h) {
    install()
    const { demo, title, question, options } = h.props
    return h.section
      .class("ms-demo")
      .attrs({ "aria-label": title, "data-demo": demo })
      .children(
        h.span.class("ms-eyebrow").children("Interactive lab · Make a prediction"),
        h.h3(title),
        h.p(question),
        h.el(tag).attrs({
          "data-demo": demo,
          "data-question": question,
          "data-options": JSON.stringify(options),
        }),
      )
  },
})
