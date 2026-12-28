import { decks } from "./layout.js"
import { mill } from "./mill.js"
import type { MillRequest, MillResponse } from "./millWorker.js"
import { createRelief } from "./relief.js"

self.onmessage = ({ data: { floor, step } }: MessageEvent<MillRequest>) => {
  const work = mill(createRelief(decks[floor]), step)
  let next = work.next()
  while (!next.done) next = work.next()
  const { index, normal, position } = next.value
  const cut: MillResponse = { floor, index, normal, position }
  self.postMessage(cut, { transfer: [index.buffer, normal.buffer, position.buffer] })
}
