import { availableParallelism, loadavg } from "node:os"
import { Worker } from "node:worker_threads"

/** A turn that comes this much too late can add as much to what the clock says about a page. */
const lateMs = 10
/** With more late turns than this, the clock measures the machine. */
const mostLate = 0.01

// Ask for a turn every 5 ms, on a thread that has nothing else to do.
const source = `const { workerData } = require("node:worker_threads")
const cells = new Int32Array(workerData)
for (;;) {
  const start = performance.now()
  if (Atomics.wait(cells, 0, 0, 5) !== "timed-out") break
  const late = performance.now() - start - 5
  Atomics.add(cells, 1, 1)
  if (late > ${lateMs}) Atomics.add(cells, 2, 1)
  if (late > Atomics.load(cells, 3)) Atomics.store(cells, 3, Math.round(late))
}`

/** Watch whether the machine gives a thread its turn in time. Processors that others use make it wait. */
export function watchTurns() {
  const cells = new Int32Array(new SharedArrayBuffer(16))
  const worker = new Worker(source, { eval: true, workerData: cells.buffer })
  return {
    /**
     * What happened since the last call, and why the clock can't be trusted, if it can't. The load, for each
     * processor, is only for the reader. A machine can have a high one and still give every turn in time.
     */
    read() {
      const [turns, late, worstMs] = [1, 2, 3].map((i) => Atomics.exchange(cells, i, 0))
      const load = Math.round((loadavg()[0]! / availableParallelism()) * 100) / 100
      const share = turns ? late! / turns : 1
      const percent = (n: number) => +(n * 100).toFixed(2) + "%"
      const busy =
        share > mostLate
          ? [
              `${percent(share)} of a thread's turns came over ${lateMs} ms late, more than ${percent(mostLate)}`,
            ]
          : []
      return { load, turns, late, worstMs, busy }
    },
    async stop() {
      Atomics.store(cells, 0, 1)
      Atomics.notify(cells, 0)
      await worker.terminate()
    },
  }
}
