# Contributing to Motive

Thank you for your interest in Motive. Motive is maintained by RadiantOps with a focus on strict type safety, durable runtime invariants, and clean, minimal abstractions.

## Issue-first & Vouch policy

Bug reports, API questions, and minimal reproductions are always welcome in [GitHub Issues](https://github.com/Radiant-Apps/motive/issues).

Pull requests follow an issue-first, maintainer-vouched policy:

- **Open or join an issue first.** Before writing code for a feature, refactor, or non-trivial fix, discuss the problem and proposed design in an issue so we can align on architecture and scope.
- **Maintainer vouch required for PRs.** Unsolicited pull requests that are not tied to an aligned issue or vouched by a maintainer may be closed without review. This keeps review bandwidth focused on well-scoped changes and prevents drive-by automated submissions.
- **Disclose AI assistance honestly.** If you used AI coding tools, you are still responsible for understanding, testing, and standing behind every line in the diff.

## Local verification

Motive uses Node 24.12+ (pinned to 26.15.1 in `mise.toml`) and pnpm 12.25.1. Before submitting a vouched pull request, run the workspace verification gates:

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run verify:release
```

Requirements for every change:

- Zero TypeScript errors (`effect-tsgo`), zero Oxlint warnings, zero Oxfmt formatting diffs, and zero `motive-lint` violations.
- Keep browser-facing modules and browser-safe subpaths free of `node:*` imports.
- Never persist raw secret material in durable checkpoints or deployment state.
- Add or update focused tests (unit, deterministic simulation, or consumer pack proofs) that exercise the changed behavior.

Maintainers publish releases by following [RELEASING.md](RELEASING.md).

## Security issues

Do not open public issues for security vulnerabilities. Follow [SECURITY.md](SECURITY.md) to report them privately.
