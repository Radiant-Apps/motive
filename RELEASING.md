# Releasing Motive

The [release workflow](.github/workflows/release.yml) publishes all packages at one version when a `v*` tag is pushed. It runs the full CI workflow, checks the packed archives, requires a [speed run](#measure-the-website) of the website and waits for an approval. Then it publishes those archives with npm trusted publishing, so no npm token is stored. A run started by hand verifies and publishes nothing.

Run the commands below in bash or zsh from the repository root. They need Node, `git`, `jq`, the GitHub CLI, npm 11.15 or later and the pnpm version that `package.json` names.

## Before the first release

Follow these steps in order. Each one protects the next.

### 1. Prepare the public repository

Motive is released from `Radiant-Apps/motive`, the repository named in every manifest. Give it a history of its own, with one commit that contains the reviewed files. Never change the visibility of a repository that Motive was developed in, and never push or mirror one into the public repository. Everything reachable from its branches and tags would become public, including files that were deleted later.

```sh
( set -eu
  commit=$(git rev-parse HEAD)
  public=$(mktemp -d)
  git archive "$commit" | tar -x -C "$public"
  cd "$public"
  git init --quiet --initial-branch=main
  git add --all
  git commit --quiet --message="Motive"
  echo "$public" )
```

Create a new and empty private repository. Turn off Actions in its settings, because a push to `main` starts CI. Then push `main` and nothing else. Check that repository in a fresh `git clone --mirror`, not the directory you pushed from:

- **Refs:** `git for-each-ref` lists `refs/heads/main` only.
- **History:** `git rev-list --all --count` prints `1`. `git log --format=fuller` shows names, addresses and a message that may be public.
- **Files:** read the list from `git ls-tree -r --name-only main`. In an ordinary clone, run `pnpm install --frozen-lockfile`, then `node scripts/verify-release.mjs --only hygiene` and a secret scanner.
- **GitHub:** there are no other branches, tags, releases, pull requests, issues, wiki pages or Actions runs. They become public together with the code.

Then make the new repository public and turn Actions on. npm provenance needs a public repository.

### 2. Protect the tags and the publish job

- **Who can release:** add a ruleset for `v*` tags that restricts creations. Let only release managers bypass it.
- **Fixed tags:** add a second ruleset for `v*` tags that restricts updates and deletions. Let nobody bypass it.
- **Approval:** create an environment named `npm`. Add required reviewers and limit it to tags that match `v*`. Turn on "Prevent self-review" and turn off "Allow administrators to bypass configured protection rules".

GitHub creates a missing environment without any protection. Check that `npm` exists with these settings before every step that follows, and never delete it.

**With only one maintainer,** "Prevent self-review" would lock you out, because the person who pushes the tag cannot approve the run. The best answer is a second reviewer, who needs only read access to the repository. Without one, list yourself as the reviewer and leave "Prevent self-review" off. Keep every other setting. The approval is then a pause in which you check the commit, not an independent review. Turn the setting on when someone joins.

### 3. Publish a release candidate by hand

npm accepts a trusted publisher only for a package that exists, and its rules forbid publishing empty packages to hold a name. The first version is therefore a working candidate.

1. Set the version to `0.1.0-rc.0` as described in [Set the version](#set-the-version) and merge it to `main`. Then [measure the website](#measure-the-website).
2. Tag the merged commit `v0.1.0-rc.0` and push the tag. Wait until every other job has passed and only the `npm` approval is left. Do not approve it in GitHub yet.
3. **Approve the upload in writing.** An upload to npm cannot be undone, and here it comes before the approval in GitHub. A reviewer who will not do the upload checks that the run used the commit that was reviewed. Then they comment on the pull request that set the version, with the full commit and the run ID from its address:

   > Approved for manual publication: commit COMMIT, run RUN_ID.

   A sole maintainer writes the same comment after making the same checks. It records a decision, not an independent review. Do not continue without it.

4. Fetch exactly what was approved. Copy the commit and the run ID from the comment:

   ```sh
   ( set -euo pipefail
     commit=COMMIT
     run=RUN_ID
     repo=Radiant-Apps/motive
     gh run view "$run" --repo "$repo" --json headSha,headBranch,event,workflowName,jobs |
       jq -e --arg commit "$commit" '.headSha == $commit and .headBranch == "v0.1.0-rc.0" and
         .event == "push" and .workflowName == "Release" and
         ([.jobs[] | select(.name != "publish") | .conclusion] | length > 1 and all(. == "success"))' > /dev/null ||
       { echo "Run $run is not a finished check of $commit" >&2; exit 1; }
     folder=$(mktemp -d)
     git clone --quiet "https://github.com/$repo.git" "$folder/source"
     git -C "$folder/source" checkout --quiet --detach "$commit"
     gh run download "$run" --repo "$repo" --name npm-packages --dir "$folder/release"
     node "$folder/source/scripts/publish-release.mjs" "$folder/release" --dry-run
     echo "Ready to publish from $folder" )
   ```

   The script refuses the download unless it holds exactly the public packages of that commit. If anything fails, start this step again. It makes a new folder each time.

5. Log in to npm with an account that has two-factor authentication and can publish to `@radiantops`. Publish from the folder that the last step printed:

   ```sh
   npm login
   node FOLDER/source/scripts/publish-release.mjs FOLDER/release --provenance=false
   ```

   The script publishes dependencies first and puts a candidate on the `next` tag. If it stops, run the last command again with the same folder. Do not change anything in that folder. If in doubt, repeat the previous step and publish from the new folder. That downloads the approved archives again, and the upload continues after the packages that npm already has.

   npm also points `latest` at the first version of a new package, so an install without a version gets the candidate until 0.1.0 is out.

6. Approve the waiting run in GitHub. It reports all eleven packages as already published and changes nothing. This tests the approval that protects every later release, before the workflow has any access to npm.

### 4. Let the workflow publish

Do this when 0.1.0 is ready to tag. A trusted publisher that has not been used expires after two days.

```sh
( set -euo pipefail
  trusted() {
    npm trust list "$1" --json | jq -es 'length == 1 and (.[0] |
      .type == "github" and .repository == "Radiant-Apps/motive" and .file == "release.yml" and
      .environment == "npm" and .permissions == ["createPackage"])' > /dev/null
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

After 0.1.0 is published, choose "Require two-factor authentication and disallow tokens" in the publishing settings of every package.

## Each release

1. Set the version, update the [changelog](CHANGELOG.md) and merge to the default branch.
2. [Measure the website](#measure-the-website) on the merged commit. This is required.
3. If you want a rehearsal, start the Release workflow by hand on the default branch.
4. Tag the merged commit with `v` and the version. Push only that tag.
5. When the run waits for approval, compare its commit with the one you meant to release. Any commit on the default branch with the right version passes the check. Then approve it.

### Set the version

Every package and both starters use the same version. This example changes 0.1.0 to 0.1.0-rc.0:

```sh
( set -eu
  perl -pi -e 's/"0\.1\.0"/"0.1.0-rc.0"/' packages/*/package.json starters/*/package.json
  pnpm install --lockfile-only
  pnpm run build
  node packages/motive-site/scripts/generate-api-reference.mjs --write
  pnpm exec vitest run packages/motive-site/test/lessons.test.ts --update
  pnpm run verify:release )
```

The website shows the version of each package, so two of these commands refresh its generated files. A candidate needs nothing else. For any other version, also update the texts that name the old one. `git grep -nF "0.1.0"` lists them.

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

- **The upload by hand stopped:** run its last command again with the same folder.
- **The workflow stopped and nothing changed:** open the original run and choose "Re-run failed jobs". It skips the versions that npm already has and continues. The archives are kept for seven days. After that, choose "Re-run all jobs" on the same run.
- **Something must change:** release a new version of every package, even if some are already published and unchanged. A second tag or commit for the same version would give its packages different provenance.
- **The trusted publisher expired:** delete the entries of the packages that are still missing and repeat step 4 above.
