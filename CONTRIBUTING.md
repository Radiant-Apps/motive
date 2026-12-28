# Contributing to Motive

We welcome bug reports, API questions, and minimal reproductions in [GitHub Issues](https://github.com/Radiant-Apps/motive/issues).

## When to open an issue

**Small, self-contained fixes are welcome as pull requests.** You can correct a typo, clarify the docs, or fix a clear bug with a focused regression test without opening an issue first.

**For a feature, API change, or refactor, open or join an issue before writing code.** Describe what you're trying to do and where the current API or behavior gets in the way. Agree on the design and scope with a maintainer first. We may close large pull requests that skip this discussion, so talking it through early can save you work.

If you used AI tools, describe how they helped in your pull request. You are responsible for understanding, testing, and standing behind every line you submit.

## Local verification

Motive uses Node 24.12+ (pinned to 26.15.1 in `mise.toml`) and pnpm 12.25.1. Run these checks before submitting a pull request.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run verify:release
```

Requirements for every change:

- Zero TypeScript errors (`effect-tsgo`), zero Oxlint warnings, zero Oxfmt formatting diffs, and zero `motive-lint` violations.
- Keep browser-facing modules and browser-safe subpaths free of `node:*` imports.
- Never persist raw secret material in durable checkpoints or deployment state.
- For behavior changes, add or update focused tests (unit, deterministic simulation, or consumer pack proofs).

Maintainers publish releases by following [RELEASING.md](RELEASING.md).

## Security issues

Do not open public issues for security vulnerabilities. Follow [SECURITY.md](SECURITY.md) to report them privately.
