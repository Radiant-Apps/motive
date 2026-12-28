import { assetFile } from "../client/assetFile.js"
import type { Milled } from "./mill.js"
import type { Floor } from "./plant.js"
import type { Relief } from "./relief.js"

export interface MillRequest {
  readonly floor: Floor
  readonly step: number
}
export interface MillResponse extends Milled {
  readonly floor: Floor
}

/** A single order placed by the homepage before the client module loads. */
interface EarlyMill {
  readonly worker: Worker
  readonly step: number
  readonly cut?: MillResponse
  readonly release: () => void
}

/**
 * Cut decks away from the page's thread. Meshing one is the longest sum the machine does, and a
 * phone would spend it out of the reader's scroll. Without a worker the page cuts it in slices.
 */
export function createMill(step: number, early?: EarlyMill) {
  const orders = new Map<Floor, Promise<Milled | undefined>>()
  const settle = new Map<Floor, (cut?: Milled) => void>()
  let worker: Worker | undefined
  let over = false
  /** Every deck still on order falls to the page. */
  function close() {
    worker?.terminate()
    worker = undefined
    for (const done of settle.values()) done()
  }
  try {
    worker =
      early?.worker ?? new Worker(assetFile("mill-worker.js"), { type: "module", name: "motive-mill" })
    worker.onmessage = ({ data }: MessageEvent<MillResponse>) => settle.get(data.floor)?.(data)
    worker.onerror = close
    if (early) {
      // Delivery either filled the slot before adoption or will use the new handler.
      orders.set(0, new Promise((resolve) => settle.set(0, resolve)))
      if (early.cut) settle.get(0)!(early.cut)
    }
  } catch {
    // An asset host on another origin cannot start one.
  }
  return {
    order(floor: Floor) {
      if (!worker || orders.has(floor)) return
      orders.set(floor, new Promise((resolve) => settle.set(floor, resolve)))
      worker.postMessage({ floor, step } satisfies MillRequest)
    },
    /** The deck, or nothing once the mill has stopped. */
    async take(floor: Floor, relief: Relief, breathe: () => Promise<void>): Promise<Milled | undefined> {
      const cut = await orders.get(floor)
      if (over) return undefined
      if (cut) return cut
      const { mill } = await import("./mill.js")
      const work = mill(relief, step)
      while (!over) {
        const next = work.next()
        if (next.done) return next.value
        await breathe()
      }
      return undefined
    },
    stop: () => {
      over = true
      close()
    },
  }
}

/** Start cutting the first deck without waiting for the renderer or touching the page. */
export function startMill() {
  const touch = matchMedia("(pointer: coarse)").matches
  const handheld = touch || innerWidth < 620
  const coarse = touch || Math.min(innerWidth, innerHeight) < 620
  const step = handheld ? 0.24 : coarse ? 0.16 : 0.12
  const early = (window as Window & { __motiveMill?: EarlyMill }).__motiveMill
  early?.release()
  if (early && early.step !== step) early.worker.terminate()
  const mill = createMill(step, early?.step === step ? early : undefined)
  mill.order(0)
  return { mill, handheld, coarse }
}
