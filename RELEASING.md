# Releasing Motive

The initial `0.1.0` release bootstrapped all eleven packages on npm by hand. From `0.1.1` onward, push a version tag such as `v0.1.1` to start the [release workflow](.github/workflows/release.yml). It checks that the tag matches the package version and the commit is on the default branch, runs CI, verifies the packed archives and requires a [website speed result](#measure-the-website) for that commit.

After approval in the `npm` environment, GitHub Actions publishes the verified archives with provenance through npm Trusted Publishing (OIDC). The job needs no stored npm token. A manual workflow run checks the release without publishing.

Run the commands below in bash or zsh from the repository root. They need Node, `git`, `jq`, the GitHub CLI, npm 11.15 or later and the pnpm version that `package.json` names.

## Release safeguards

Development happens directly on `Radiant-Apps/motive` through reviewed pull requests to `main`, and releases are cut by pushing `v*` tags on `main`.

### Protect the tags and the publish job

- **Who can release:** add a ruleset for `v*` tags that restricts creations. Let only release managers bypass it.
- **Fixed tags:** add a second ruleset for `v*` tags that restricts updates and deletions. Let nobody bypass it.
- **Approval:** create an environment named `npm`. Add required reviewers and limit it to tags that match `v*`. Turn on "Prevent self-review" and turn off "Allow administrators to bypass configured protection rules".

GitHub creates a missing environment without any protection. Check that `npm` exists with these settings before every step that follows, and never delete it.

**With only one maintainer,** "Prevent self-review" would lock you out, because the person who pushes the tag cannot approve the run. The best answer is a second reviewer, who needs only read access to the repository. Without one, list yourself as the reviewer and leave "Prevent self-review" off. Keep every other setting. The approval is then a pause in which you check the commit, not an independent review. Turn the setting on when someone joins.

### Check the trusted publishers

Check all eleven packages before tagging. This command configures a missing trusted publisher for the protected environment.

```sh
( set -euo pipefail
  trusted() {
    npm trust list "$1" --json | jq -es 'length == 1 and (.[0] |
      .type == "github" and .repository == "Radiant-Apps/motive" and .file == "release.yml" and
      .environment == "npm" and (.permissions | index("createPackage") != null))' > /dev/null
  }
  names=$(jq -ers 'map(select(.private != true) | .name) |
    if length == 11 and (unique | length) == 11 and all(startswith("@radiantops/")) then .[]
    else error("Expected eleven public packages") end' packages/*/package.json)
  npm trust list @radiantops/motive
  for name in $(echo "$names"); do
    trusted "$name" || npm trust github "$name" --repo Radiant-Apps/motive --file release.yml --env npm --allow-publish --yes
    sleep 2
    trusted "$name" || { echo "Wrong or missing trusted publisher: $name" >&2; exit 1; }
    echo "ready $name"
  done
  echo "All packages are ready" )
```

npm asks for two-factor authentication once. Choose to skip it for the next five minutes, or the loop stops. It is safe to run again, and it is finished only when it prints `All packages are ready`.

The block cannot see that an entry has expired. If two days have passed without a release, or an entry is wrong, delete it with `npm trust revoke NAME --id=ID` or in the package's settings on npm. Then run the block again.

Choose "Require two-factor authentication and disallow tokens" in the publishing settings of every package.

## Each release

1. Set the version, update the [changelog](CHANGELOG.md) and merge to the default branch.
2. [Measure the website](#measure-the-website) on the merged commit. This is required.
3. If you want a rehearsal, start the Release workflow by hand on the default branch.
4. Tag the merged commit with `v` and the version. Push only that tag.
5. When the run waits for approval, compare its commit with the one you meant to release. Any commit on the default branch with the right version passes the check. Then approve it.

### Set the version

Every package and both starters use the same version. This example updates `0.1.0` to `0.1.1`.

```sh
( set -eu
  perl -pi -e 's/"0\.1\.0"/"0.1.1"/' packages/*/package.json starters/*/package.json
  pnpm install --lockfile-only
  pnpm run build
  node packages/motive-site/scripts/generate-api-reference.ts --write
  pnpm exec vitest run packages/motive-site/test/lessons.test.ts --update
  pnpm run verify:release )
```

The website shows the version of each package, so two of these commands refresh its generated files. Review references to the old version and update examples that should use the new release. Keep historical release notes intact. `git grep -nF "0.1.0"` lists them.

### Measure the website

CI checks how much work the website does. A shared machine cannot tell how long a visitor waits. Measure that on a quiet machine, on the exact commit that you will tag. These limits are the same on every machine:

- **Main content:** it appears within 2.5 seconds (LCP).
- **Clicks and keys:** the slowest one is answered within 200 ms (INP).
- **First example:** on the homepage and in Getting Started, a visitor can use it and see its answer within 5 seconds.
- **Dragging along the Workbench's track:** 95% of the moves take at most 4 ms.
- **An endless loop in the playground:** it is stopped after 2 seconds, and always before 5.

Close other programs, above all those that render or play video, and run nothing else until this has finished:

```sh
( set -euo pipefail
  commit=$(git rev-parse HEAD)
  test -z "$(git status --porcelain)" || { echo "Commit or remove your changes first" >&2; exit 1; }
  pnpm install --frozen-lockfile
  pnpm run build
  pnpm --filter @radiantops/motive-site run build:site
  pnpm run site:speed
  gh api --silent "repos/Radiant-Apps/motive/statuses/$commit" -f state=success \
    -f context=site-speed -f description="The website met its speed limits on a quiet machine" )
```

The last command records the result on the commit, and the release workflow refuses to publish without it. The command runs only if every limit was met. If the machine is too busy, the run fails and says so. Try again when it is quiet. If the website is too slow, fix it and release the fixed commit. Do not record a result by hand.

## When a release stops partway

A published version cannot be replaced, and a release tag never moves.

- **The workflow stopped and nothing changed:** open the original run and choose "Re-run failed jobs". It skips the versions that npm already has and continues. The archives are kept for seven days. After that, choose "Re-run all jobs" on the same run.
- **Something must change:** release a new version of every package, even if some are already published and unchanged. A second tag or commit for the same version would give its packages different provenance.
- **The trusted publisher expired:** delete the entries of the packages that are still missing and [check the trusted publishers](#check-the-trusted-publishers) again.
