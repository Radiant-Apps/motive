import { Resource } from "@radiantops/motive"
import { Submission, EditTree } from "@radiantops/motive-proof-cases/Send"
const node = { text: Submission.acquire("k"), revision: 1, children: [] }
Resource.ProducerSchemaOf(EditTree).make({
  ...node,
  children: [{ ...node, text: { text: "private" } }],
})
