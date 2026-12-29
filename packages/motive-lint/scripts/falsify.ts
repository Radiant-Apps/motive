import { falsify, workspace } from "../../../scripts/falsify.ts"

const advisory = {
  file: "advisories.ts",
  suite: "advisories",
  test: "keeps every advisory optional and pins it to its unfixable rule",
  expected: "AssertionError: missing or misplaced advisory",
}

const cases = {
  "unsourced-listeners": {
    ...advisory,
    needle: /!sources\.has\(event\)/,
    replacement: "false",
  },
  "shadowed-handlers": {
    ...advisory,
    needle: /else if \(options\.shadowedHandlers\)/,
    replacement: "else if (false)",
  },
  "unconditional-self-loops": {
    ...advisory,
    needle: /options\.unconditionalSelfLoops &&/,
    replacement: "false &&",
  },
  "cs6-rules": {
    file: "style.ts",
    suite: "fix",
    needle: /const declarationStatics = new Set\(\["states", "rules", "default"\]\)/,
    replacement: 'const declarationStatics = new Set(["states", "default"])',
    test: "removes static readonly rules with exact Unicode offsets",
    expected: "AssertionError: CS6 missed static readonly rules",
  },
  "cs1-late-event": {
    file: "style.ts",
    suite: "fix",
    needle: /for \(const entry of misplaced\) explain\("CS1", entry\)/,
    replacement: 'for (const entry of misplaced) explain(entry.kind === "alphabet" ? "CS2" : "CS1", entry)',
    test: "pins a late event to CS1 and keeps its documentation through the reorder",
    expected: "AssertionError: late event lost CS1",
  },
  "cs4-expect-error": {
    file: "style.ts",
    suite: "fix",
    needle: /witnesses\.has\(line\)/,
    replacement: "false",
    test: "honors an immediate @ts-expect-error witness during a rename",
    expected: "AssertionError: witness was renamed",
  },
  "forward-contract": {
    file: "style.ts",
    suite: "fix",
    needle: /  "Statechart\.contract",\n/,
    replacement: "",
    test: "moves Statechart.contract ahead of the root and closes it only after the children",
    expected: "AssertionError: contract or closure misplaced",
  },
  "api-authority": {
    file: "fix.ts",
    suite: "fix",
    needle: /if \(api && authority\.publicApi !== "change"\)/,
    replacement: 'if (api && kind !== "state" && authority.publicApi !== "change")',
    test: "refuses an exported state without API authority",
    expected: "AssertionError: exported class changed without API authority",
  },
  "identity-authority": {
    file: "fix.ts",
    suite: "fix",
    needle: /if \(tag && authority\.durableIdentity !== "change"\)/,
    replacement: "if (false)",
    test: "preserves literal quotes and reports tag-only migrations without renaming an exported class",
    expected: "AssertionError: tag changed without identity authority",
  },
  "cli-usage-exit": {
    file: "cli.ts",
    suite: "cli",
    rebuild: true,
    needle: /if \(!fix && \(allowApiChanges \|\| allowIdentityChanges\)\)/,
    replacement: "if (false)",
    test: "requires --fix for --allow-api-changes",
    expected: "AssertionError: the flag without --fix must exit 2",
  },
}

falsify(workspace("motive-lint"), cases, { build: ["pnpm", "exec", "tsc", "-b", "packages/motive-lint"] })
