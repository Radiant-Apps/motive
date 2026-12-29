import type { SiteView } from "./Html.js"

const tag = "motive-code-morph"
const duration = 680
const reduced = "(prefers-reduced-motion: reduce)"

interface Offset {
  x: number
  y: number
}
interface Flight extends Offset {
  node: HTMLElement
  control: Offset
}

// Invert the time axis of cubic-bezier(.22, .78, .22, 1) once per
// frame. The second control and endpoint are both the destination.
// Substituting a different first control preserves incoming velocity
// even when the direction changes (a scalar easing can't do that).
export function weights(elapsed: number) {
  const time = Math.min(1, Math.max(0, elapsed / duration))
  let t = time
  for (let i = 0; i < 6; i++) {
    t -= (t * t * t + 0.66 * t * (1 - t) - time) / (3 * t * t + 0.66 * (1 - 2 * t))
  }
  const u = 1 - t
  const rate = 1 / (duration * (3 * t * t + 0.66 * (1 - 2 * t)))
  return { a: u ** 3, b: 3 * u * u * t, da: -3 * u * u * rate, db: 3 * u * (1 - 3 * t) * rate }
}

export function control(offset: number, velocity?: number) {
  return velocity === undefined ? offset * 0.22 : offset + velocity * 0.22 * duration
}

export function captureSource(id: string) {
  if (typeof document !== "undefined")
    document
      .getElementById(id)
      ?.closest(".ms-lesson")
      ?.querySelector(tag)
      ?.dispatchEvent(new Event("source-capture"))
}

function install() {
  if (typeof customElements === "undefined" || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      #motion = window.matchMedia(reduced)
      #frame = 0
      #flights: Flight[] = []
      #start = 0
      #last = 0
      #generation = 0
      #first = new Map<HTMLElement, { rect: DOMRect; velocity?: Offset }>()

      connectedCallback() {
        this.addEventListener("source-capture", this.#capture)
        this.#motion.addEventListener("change", this.#reset)
      }

      disconnectedCallback() {
        this.removeEventListener("source-capture", this.#capture)
        this.#motion.removeEventListener("change", this.#reset)
        this.#reset()
      }

      #reset = () => {
        this.#stop()
        for (const effect of this.getAnimations?.({ subtree: true }) ?? []) {
          if (effect.id === "source-appear") effect.cancel()
        }
      }

      #stop() {
        this.#generation++
        this.#first.clear()
        this.removeAttribute("data-gliding")
        cancelAnimationFrame(this.#frame)
        for (const { node } of this.#flights) node.style.removeProperty("transform")
        this.#flights = []
      }

      #draw = (now: number) => {
        this.#last = now
        const elapsed = now - this.#start
        if (elapsed >= duration || this.#motion.matches) return this.#stop()
        const { a, b } = weights(elapsed)
        for (const { node, x, y, control } of this.#flights) {
          node.style.transform =
            "translate(" + (x * a + control.x * b) + "px," + (y * a + control.y * b) + "px) var(--position)"
        }
        this.#frame = requestAnimationFrame(this.#draw)
      }

      // Capture before dispatch, independent of host patch order. Read old
      // positions together, then let scrollRegion reveal the new focus before
      // measuring the patched siblings. No geometry reads on animation frames.
      #capture = () => {
        if (!this.isConnected || this.#motion.matches || !this.getClientRects().length) return
        const first = new Map<HTMLElement, { rect: DOMRect; velocity?: Offset }>()
        for (const node of this.querySelectorAll<HTMLElement>("[data-source-key]"))
          first.set(node, { rect: node.getBoundingClientRect() })
        const { da, db } = weights(this.#last - this.#start)
        for (const { node, x, y, control } of this.#flights) {
          const old = first.get(node)
          if (old) old.velocity = { x: da * x + db * control.x, y: da * y + db * control.y }
        }
        this.#stop()
        this.#first = first
      }

      set morphKey(_key: string) {
        if (!this.#first.size) return
        const first = this.#first
        this.#first = new Map()
        const generation = this.#generation
        queueMicrotask(() => {
          if (!this.isConnected || generation !== this.#generation || this.#motion.matches) return
          const arrivals: HTMLElement[] = []
          // Open space for an insertion between its surviving neighbors.
          // If both used to share a baseline, new text travels with them
          // instead of fading in across a line still passing through it.
          let left: number | undefined
          let pending = 0
          for (const node of this.querySelectorAll<HTMLElement>("[data-source-key]")) {
            const before = first.get(node)
            if (!before) {
              arrivals.push(node)
              continue
            }
            const right = before.rect.top
            if (left !== undefined && left <= right) {
              for (let i = pending; i < arrivals.length; i++) {
                const item = arrivals[i]!
                const top = item.getBoundingClientRect().top
                const y = Math.min(right, Math.max(left, top)) - top
                if (y) this.#flights.push({ node: item, x: 0, y, control: { x: 0, y: control(y) } })
              }
            }
            pending = arrivals.length
            left = right
            const after = node.getBoundingClientRect()
            const x = before.rect.left - after.left
            const y = before.rect.top - after.top
            const v = before.velocity
            if (!x && !y && !v) continue
            this.#flights.push({ node, x, y, control: { x: control(x, v?.x), y: control(y, v?.y) } })
          }
          // The viewport can reveal existing source. Fade every new node,
          // but reserve the accent band for edits to the underlying program.
          for (const node of arrivals)
            node.animate([{ opacity: 0 }, { opacity: 1 }], {
              id: "source-appear",
              duration: 290,
              delay: 70,
              easing: "ease-out",
              fill: "backwards",
            })
          if (this.#flights.length) {
            this.setAttribute("data-gliding", "")
            this.#start = performance.now()
            this.#draw(this.#start)
          }
        })
      }
    },
  )
}

export function morphCanvas<Msg>(h: SiteView<Msg>, key: string) {
  install()
  return h.el(tag).prop("morphKey", key)
}
