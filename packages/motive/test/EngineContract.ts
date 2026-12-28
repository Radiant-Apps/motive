import { describe } from "vitest"
import { suite, type EngineFactory } from "./contract.js"
import { branches } from "./contract-branches.js"
import { core } from "./contract-core.js"
import { children } from "./contract-children.js"
import { time } from "./contract-time.js"
import { views } from "./contract-views.js"
import { work } from "./contract-work.js"

/** Build a fresh Layer per test with both services and timer delivery. Require all
 * 26 common, 6 timer control and 9 child cases on each implementation, and
 * run the View cases. */
export function engineContractSuite<E>(name: string, layer: EngineFactory<E>) {
  describe("engine " + name, () => {
    const seen = new Set<number>()
    const contract = suite(layer, seen)
    core(contract, layer)
    work(contract)
    time(contract)
    children(contract)
    branches(layer)
    views(layer)
    if (seen.size !== 41) throw new Error("Incomplete engine contract, got " + seen.size + " of 41")
  })
}
