import { falsify, workspace } from "../../../scripts/falsify.ts"

const cases = {
  "expected-head-fence": {
    file: "IndexedDbStorage.ts",
    needle: "head.epoch !== input.epoch ||",
    replacement: "",
    suite: "IndexedDbStorage",
    test: "rejects a stale epoch at the same sequence and a stale sequence in the current epoch",
    assertion: "staleEpoch._tag",
    expected: /expected 'Success' to be 'Failure'/,
  },
  "namespace-isolation": {
    file: "IndexedDbStore.ts",
    needle: "row.value.namespace === namespace && ",
    replacement: "",
    suite: "IndexedDbStorage",
    test: "validates only the selected namespace and leaves corrupt neighbors unchanged",
    assertion: "Effect.exit(good.validate)",
    expected: /expected 'Failure' to be 'Success'/,
  },
  "migration-head-loss": {
    file: "IndexedDbStore.ts",
    needle: "const value = tables[name].decode(row)",
    replacement:
      'if (name === "migration_receipts") this.tx.objectStore("heads").clear()\n    const value = tables[name].decode(row)',
    suite: "migration",
    test: "reopens a populated IndexedDB database and migrates a live alarm without resetting either namespace",
    assertion: "migration must preserve the other namespace head",
    expected: /migration must preserve the other namespace head: expected undefined to be 1\b/,
  },
  "header-tamper": {
    file: "BrowserRuntime.ts",
    needle: "opts?.primaryKeyHeader !== undefined && opts.primaryKeyHeader !== expected",
    replacement: "false",
    suite: "BrowserEngine",
    test: "refuses only the send that has a conflicting keyed header",
    assertion: "expect(msg.ok).toBe(false)",
    expected: /expected true to be false/,
  },
  "qualified-address-hashing": {
    file: "WireContract.ts",
    needle: "JSON.stringify([address, key])",
    replacement: 'JSON.stringify([address.split("/").at(-1), key])',
    suite: "BrowserClient",
    test: "qualified component keys stay distinct and raw event identities never invent a header",
    assertion: "new Set(headers).size",
    expected: /expected 1 to be 2\b/,
  },
  "raw-event-primary-key": {
    file: "BrowserStatechartClient.ts",
    needle: "let messageId = options?.messageId ?? key",
    replacement: "let messageId = options?.messageId",
    suite: "Integration",
    test: "connects two tabs through BrowserStatechartClient -> runResident -> BrowserStatechartEngine -> IndexedDbStorage across generation succession",
    assertion: "replayRaw.position.seq",
    expected: /expected 4 to be 3\b/,
  },
  "keyed-send-retry": {
    file: "BrowserStatechartClient.ts",
    needle: "if (op.messageId !== undefined) return",
    replacement: "",
    suite: "BrowserClient",
    test: "keyed loss recovers the frozen command and original receipt",
    assertion: "keyed sends must survive worker loss",
    expected: /keyed sends must survive worker loss: expected 'Failure' to be 'Success'/,
  },
  "changes-cursor-gap": {
    file: "BrowserStatechartClient.ts",
    needle: "cursor.seq !== after.seq + 1",
    replacement: "cursor.seq <= after.seq",
    suite: "BrowserClient",
    test: "resumes changes strictly after delivery and rejects a 7 to 9 jump",
    assertion: "non-contiguous successor cursor must fail",
    expected: /non-contiguous successor cursor must fail: expected 'Success' to be 'Failure'/,
  },
}

falsify(workspace("motive-browser", { expandAssertions: true }), cases)
