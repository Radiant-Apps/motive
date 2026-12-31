import type { Explorable } from "../../contracts.js"
import { EscrowExplorerPlate } from "./EscrowExplorerPlate.js"
import { OpenSlotWitnessPlate } from "./OpenSlotWitnessPlate.js"

export const escrowExplorerPlate: Explorable = {
  _tag: "Explorable",
  title: "Escrow deadlock witness and fix",
  outcome:
    "Exploring the buggy Escrow machine returns status Violated with a depth-2 Deadlock witness (send OpenDispute, send Freeze) ending in Running Frozen. Adding on(AwardRefund, Refunded) on Frozen closes the trap and returns status Passed with exhaustive true.",
  render: (h, key) =>
    EscrowExplorerPlate(h, {
      key,
      props: {
        title: escrowExplorerPlate.title,
        caption:
          "ModelCheck.explore checks the real Escrow kernel and returns a two-step deadlock witness (OpenDispute, then Freeze). Opening the AwardRefund exit from Frozen flips the verdict from Violated to Passed.",
      },
    }),
}

export const openSlotWitnessPlate: Explorable = {
  _tag: "Explorable",
  title: "Open Resource slot blind spots and failing-child witness",
  outcome:
    "Wrapping an open-slot Worker in a parent harness with only Exit.succeed reports Passed without stepping inside Worker or entering NeedsAttention. Verifying a closed WorkerModel with local LocalPool plus adding Exit.fail to the parent harness reveals a depth-1 Deadlock witness (rejectChild Worker) in Running NeedsAttention.",
  render: (h, key) =>
    OpenSlotWitnessPlate(h, {
      key,
      props: {
        title: openSlotWitnessPlate.title,
        caption:
          "Left: a parent harness with only Exit.succeed reports Passed while leaving Worker opaque and NeedsAttention unvisited. Right: verifying the closed WorkerModel locally and adding Exit.fail to Coordinator catches the NeedsAttention deadlock in one step.",
      },
    }),
}
