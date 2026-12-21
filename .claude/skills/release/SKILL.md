---
name: release
description: Release pulsr - bump the version, commit and tag, hand over the pushes, follow the release build to its draft, hand over publishing, then point the Homebrew tap at the new release. Use only when asked to release or bump the version.
disable-model-invocation: true
---

# Release pulsr

The `v*` tag starts `.github/workflows/release.yml`: it checks the tag against `Cargo.toml`, builds
on native runners and leaves a draft release, published by hand. The tap
(`~/projects/homebrew-tap`, `1337raspberry/homebrew-tap`) reads the published release's `.sha256`
files, so it is updated last. Both repos are public: never push, push a tag, publish a release or
run a `gh` write. At each **Stop** below, print the command in a `bash` block, end the turn, and
go on only when the maintainer says it is done.

Never re-tag, delete a tag or replace a published version: the formula pins each archive's hash.

## 1. Prepare

1. `git fetch origin`, then check `git status` is clean, the branch is `main` and
   `git rev-parse HEAD origin/main` prints the same hash twice. Uncommitted work (often in progress
   here) means stop and ask; the README is edited on GitHub, so a behind `main` means pull first.
2. Agree the version with the maintainer (semver against the last tag, `git describe --tags
   --abbrev=0`; read `git log <last-tag>..HEAD --oneline` to suggest one). A suffix after a hyphen
   (`0.2.0-rc1`) makes a pre-release.
3. Set `version` in `Cargo.toml`, then run `cargo check` (not `--locked`) so `Cargo.lock` carries
   the new version too: CI and the release build run `--locked` and fail on a stale lock. Only those
   two files may change.
4. `node scripts/check.mjs`. Stop if it fails.

## 2. Commit and tag

5. Commit `Cargo.toml` and `Cargo.lock` by path with the `commit` skill. The headline is the bare
   version (`0.2.0`), as in earlier release commits; the body says the package version goes from
   `<old>` to `<new>` in `Cargo.toml` and `Cargo.lock`. The headline is fixed, so skip the skill's
   headline sign-off.
6. Tag it with a lightweight tag, as every earlier tag is: `git tag v<version>`.
7. **Stop.** The push starts the release build:
   ```bash
   git push origin main v<version>
   ```
   The local pre-push hook refuses a tag that does not match `Cargo.toml`.

## 3. Follow the build

8. Read-only: `gh run list --workflow release.yml --limit 1`, then `gh run watch <run-id>
   --exit-status`.
9. If a job fails, read why with `gh run view <run-id> --log-failed`.
   - A runner shortage or flaky step: **Stop** and hand over a re-run of the failed jobs, which
     builds into the same draft:
     ```bash
     gh run rerun <run-id> --failed
     ```
   - "does not match version": the tag is wrong. Do not move it; tell the maintainer.
   - A code or lint failure: the fix needs a new version. Say so and stop; the unpublished draft
     and the tag are the maintainer's to deal with.
10. When every job is green, list the draft:
    `gh release view v<version> --json isDraft,isPrerelease,name,assets --jq '.isDraft, .isPrerelease, .name, .assets[].name'`.
    It must be a draft (a pre-release only for a suffixed version) named `pulsr <version>` with exactly these six assets, the names
    `scripts/update-formula.sh` and `Formula/pulsr.rb` expect:
    - `pulsr-<version>-macos-apple-silicon.tar.gz` and `.tar.gz.sha256`
    - `pulsr-<version>-linux-x86_64.tar.gz` and `.tar.gz.sha256`
    - `pulsr-<version>-linux-arm64.tar.gz` and `.tar.gz.sha256`
11. **Stop.** Publishing is the maintainer's call (they may edit the generated notes first):
    ```bash
    gh release edit v<version> --repo 1337raspberry/pulsr --draft=false
    ```
    After this the release's files are fixed: `release.yml` refuses to replace them.

## 4. Update the tap

12. In `~/projects/homebrew-tap`: `git fetch origin` and check `main` is clean and level with
    `origin/main`, then `scripts/update-formula.sh <version>` (it downloads the published `.sha256`
    files; a draft fails here) and `ruby -c Formula/pulsr.rb`. Only `Formula/pulsr.rb` may change.
13. Commit `Formula/pulsr.rb` by path with the `commit` skill. The headline is the bare version, as
    in earlier tap commits; the body says the formula points at the `<version>` release: the three
    archive URLs and their hashes, written by the script from the release's `.sha256` files.
14. **Stop.**
    ```bash
    git -C ~/projects/homebrew-tap push origin main
    ```
    (The tap's `update.yml` does the same on GitHub, `gh workflow run update.yml -R
    1337raspberry/homebrew-tap -f version=<version>`; use one route, not both.)
15. Suggest the maintainer's own check: `brew update && brew upgrade pulsr && brew test pulsr`,
    then `brew list --versions pulsr` shows `<version>`.
