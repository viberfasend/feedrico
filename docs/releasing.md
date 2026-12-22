# Releasing Feedrico

Releases are one click: run the **Release** workflow (`.github/workflows/release.yml`) on `main`.
It works out the version from the commits, builds every package and publishes the GitHub Release,
which creates the `vX.Y.Z` tag. It never runs by itself. "Check for updates" in the app sees the
release as soon as it is published.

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

Actions → Release → Run workflow, or:

```sh
gh workflow run release.yml --ref main               # build and publish
gh workflow run release.yml --ref main -f mode=draft # build, then review before publishing
gh workflow run release.yml --ref main -f mode=plan  # only show the version and notes
```

`plan` builds nothing, so it costs no Blacksmith minutes. The other two use one Blacksmith Linux
runner; Windows and macOS run on free GitHub-hosted ones.

Use `draft` when the release deserves a look first, such as a breaking Library format change:
smoke-test the package for your own system (for the `.deb`: upgrade over the previous release with
`sudo apt install ./…deb`), try Portable Mode, rewrite unclear notes, then publish the draft on
GitHub. The tag is created at that moment.

## Version

The last `v*` tag plus the highest bump among the commits since then:

| Commits | Bump |
|---|---|
| breaking change (`!` or `BREAKING CHANGE:`) | major, but minor while we are on 0.x |
| `feat` | minor |
| `fix`, `perf` | patch |
| anything else, and everything with scope `site` | none: the workflow refuses to release |

The `bump` input overrides this, for example `-f bump=patch` for a release with only dependency
updates, or `-f bump=major` for 1.0.0. To see the next version locally:
`git fetch --tags && node scripts/release.mjs next`.

**The version in the repository is not kept up to date.** The workflow sets it in the build's own
checkout (`node scripts/release.mjs version`), so releasing needs no version commit or PR. The
files on `main` keep the version they last had, and so do local builds. The tags are what counts.
The `.deb`'s AppStream version history is completed from the tags in the same step.

## If something fails

Nothing is published unless all three builds succeed. Re-run the failed jobs, or fix the problem on
`main` and start a new run: it works out the same version again and replaces a leftover draft.

## Library format changes

A release that bumps the Library format version is breaking for older apps (`feat(library)!`).
Walk the version scenario matrix A–E in [`personas.md`](personas.md) before releasing, and keep
the breaking change text readable: it becomes the first section of the release notes.
