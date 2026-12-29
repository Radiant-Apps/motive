import { falsify, workspace } from "../../../scripts/falsify.ts"

const cases = {
  "previous success": {
    file: "Render.ts",
    needle: "return cases.failure(result.cause)",
    replacement:
      'return result.previousSuccess._tag==="Some" ? render(result.previousSuccess.value,cases) : cases.failure(result.cause)',
    suite: "Ticket",
    test: "hides a previous success even when AsyncResult retained it in Failure",
    expected: /private.*Denied/,
  },
  "one stream per selection": {
    file: "Client.ts",
    needle: "changes.set(client, atom)",
    replacement: "changes.delete(client)",
    suite: "Graph",
    test: "shares nine independent selections on one Node and releases only the final reader per registry",
    expected: /expected 9 to be 1/,
  },
  "business key": {
    file: "Client.ts",
    needle: "prior : fromClient(current))",
    replacement: "prior : Object.assign(fromClient(current),{key}))",
    suite: "Graph",
    test: "keys a replaced N-001 by incarnation and resets the child component without retargeting captured clients",
    expected: /expected .*N-001.* to be/,
  },
  "history restore": {
    file: "ChartUI.ts",
    needle: "restore: false,",
    replacement: "restore: undefined,",
    suite: "Ticket",
    test: "mounts an in-memory ticket and forwards clicks with no restorable model",
    expected: /expected undefined to be false/,
  },
  "stale frame": {
    file: "Remote.ts",
    needle: "if (frame.position.seq < min) return Effect.succeed(false)",
    replacement: "",
    suite: "Remote",
    test: "keeps the greatest position across receipts, out-of-order delivery, a late read and a replacement handle",
    expected: /REGRESSION.*CURRENT/,
  },
  "cold hydration": {
    file: "Remote.ts",
    needle: 'if (result._tag === "Some") remember(result.value.position)',
    replacement: "",
    suite: "Hydration",
    test: "adopts the server button, resumes at its position on a new handle and patches it in place",
    expected: /expected undefined to be 2/,
  },
}

falsify(workspace("motive-ui-effect"), cases, { all: true })
