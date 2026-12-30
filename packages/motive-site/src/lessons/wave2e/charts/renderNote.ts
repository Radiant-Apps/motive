import { Option } from "effect"

const reconnecting = (waiting: boolean) => (waiting ? " (reconnecting)" : "")

export const noteCases = {
  initial: () => ({ branch: "initial", text: "Loading ticket..." }),
  failure: () => ({ branch: "failure", text: "Ticket unavailable" }),
  absent: (waiting: boolean) => ({
    branch: "absent",
    text: "No active assignment" + reconnecting(waiting),
  }),
  present: (note: Option.Option<string>, waiting: boolean) =>
    Option.match(note, {
      onNone: () => ({ branch: "present(None)", text: "No note yet" + reconnecting(waiting) }),
      onSome: (text) => ({ branch: "present(Some)", text: text + reconnecting(waiting) }),
    }),
}
