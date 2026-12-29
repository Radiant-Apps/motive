import { falsify, workspace } from "../../../scripts/falsify.ts"

const cases = {
  snapshot: {
    file: "Events.ts",
    needle: /return \{ _tag: "Handled" as const, position: ack.position \}/,
    replacement: 'return { ...ack, _tag: "Handled" as const, position: ack.position }',
    suite: "views",
    test: "memory / memory / multiplexes two live charts, suppresses equal values and confirms unchanged writes",
    expected: "AssertionError: send disclosed more than the position",
  },
  replay: {
    file: "ViewRpc.ts",
    needle: /if \(!observed \|\| position.seq > observed.seq\)\s*observed =/,
    replacement: "observed =",
    suite: "views",
    test: "sqlite / websocket / binds replay and identity headers to the full qualified event address",
    expected: "AssertionError: a replay lowered the observed write floor",
  },
  address: {
    file: "Events.ts",
    needle: /JSON.stringify\(\[address, key\]\)/,
    replacement: 'JSON.stringify([address.split("/").at(-1), key])',
    suite: "views",
    test: "memory / http / binds replay and identity headers to the full qualified event address",
    expected: "AssertionError: distinct event addresses shared a header",
  },
  revocation: {
    file: "../../motive/src/View.ts",
    needle: /const authorize = entry.spec.authorize/,
    replacement: "const authorize = frame.seq === 1 ? entry.spec.authorize : undefined",
    suite: "authority",
    test: "sqlite / websocket / keeps the middleware principal through delivery and withholds a changed value on denial",
    expected: "AssertionError: the revoked principal received another frame",
  },
  rows: {
    file: "OpsRpc.ts",
    needle: /for \(const rowId of rowIds\)/,
    replacement: "for (const rowId of rowIds.slice(0, 1))",
    suite: "operators",
    test: "websocket / only wakes the authorized target after every named outbox row is checked",
    expected: "AssertionError: a named outbox row bypassed authorization",
  },
}

falsify(workspace("motive-rpc"), cases)
