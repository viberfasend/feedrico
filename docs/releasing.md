# Releasing Feedrico

A release takes two steps: run the **Release PR** workflow, then merge the pull request it opens.
Merging runs the **Release** workflow, which builds every package and, once you approve it, publishes
the GitHub Release. That creates the `vX.Y.Z` tag. "Check for updates" in the app sees the release
as soon as it is published.

## Packages

| Platform | Package | Portable Mode |
|---|---|---|
| Linux | AppImage (built on Ubuntu 22.04 for an older glibc) | yes |
| Linux | `.deb` | no |
| Windows | NSIS installer (`-setup.exe`) | no |
| Windows | portable `.exe` (the plain executable) | yes |
| macOS 11+ | universal `.dmg` (Apple silicon and Intel) | no, see the spec |

Ubuntu's App Center can install the `.deb` but not upgrade it: if any version of `feedrico` is
installed, it greys out the button ([ubuntu/app-center#2190](https://github.com/ubuntu/app-center/issues/2190)).
`apt` and `dpkg` upgrade in place, so the release notes tell users to update with
`sudo apt install ./Feedrico_<version>_amd64.deb`. Keep the package name `feedrico` and the
version rising, or apt can't upgrade either.

Portable Mode: a `Feedrico Library` folder next to the AppImage or portable `.exe` is opened on
start; an empty one gets a new Library. See "Finding a Library on startup" in
[`spec/v1.md`](spec/v1.md).

The builds are not code-signed yet. The release notes tell users how to get past SmartScreen and
Gatekeeper.

## Steps

1. Actions → **Release PR** → Run workflow on `main`, or `gh workflow run release-pr.yml --ref main`.
2. It opens (or updates) the pull request `chore(release): X.Y.Z` from the branch `release/next`,
   with the version in every file and a new section in [`CHANGELOG.md`](../CHANGELOG.md). It also
   starts CI on that branch.
3. Check the changelog section; it becomes the release notes. Rewrite unclear lines in the pull
   request if you like, committing with the message `chore(release): X.Y.Z`. With another message as
   the last commit, merging releases nothing until you run Release by hand.
4. Merge by rebase.
5. **Release** (`.github/workflows/release.yml`) builds the packages and waits for your approval in
   the `release` environment. Before approving, you can download the packages from the run and
   smoke-test the one for your system (for the `.deb`: upgrade over the previous release with
   `sudo apt install ./…deb`) and Portable Mode. Do that for a breaking Library format change.

If `main` moved after the release PR was opened, run Release PR again before merging: otherwise the
extra commits ship in this release without appearing in any changelog. Running it again replaces
`release/next`, including your edits.

Release runs on every push to `main`, but builds only if the version in `package.json` has no tag
and the head commit is `chore(release): …`. Other pushes end after one short GitHub-hosted job. A
release uses one Blacksmith Linux runner; Windows and macOS run on free GitHub-hosted ones.

## Version

The last `v*` tag plus the highest bump among the commits since then:

| Commits | Bump |
|---|---|
| breaking change (`!` or `BREAKING CHANGE:`) | major, but minor while we are on 0.x |
| `feat` | minor |
| `fix`, `perf` | patch |
| anything else, and everything with scope `site` | none: Release PR fails |

The `bump` input overrides this, for example `-f bump=patch` for a release with only dependency
updates. 1.0.0 only happens with `-f bump=major`. To see the next version locally:
`git fetch --tags && node scripts/release.mjs next`.

The version comes from the tags, not from the files. If a tagged release is missing from
`CHANGELOG.md` or the `.deb`'s AppStream history (0.7.0 was released without a version commit), the
next release PR adds it.

## If something fails

Nothing is published unless all three builds succeed. Re-run the failed jobs, or fix the problem on
`main` and run **Release** by hand (`gh workflow run release.yml --ref main`): as long as the tag
does not exist, it releases the current `main` with the version in `package.json`, and replaces a
leftover draft. A published release is never touched.

## Repository settings

- Environment `release`: deployment branch `main` only, with the owner as required reviewer.
- Actions → General → "Allow GitHub Actions to create and approve pull requests": on.

## Library format changes

A release that bumps the Library format version is breaking for older apps (`feat(library)!`).
Walk the version scenario matrix A–E in [`personas.md`](personas.md) before merging the release PR,
and keep the breaking change text readable: it becomes the first section of the release notes.
