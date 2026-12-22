// Release helpers (see docs/releasing.md).
//
//   node scripts/release.mjs next [bump]      print the next version, from the commits since the last tag
//   node scripts/release.mjs prepare [bump]   set that version and add it to CHANGELOG.md; prints it
//   node scripts/release.mjs requested 0.2.0 [before after]
//                                             print whether that push holds the release commit
//   node scripts/release.mjs notes 0.2.0      print release notes from that version's CHANGELOG.md section
//   node scripts/release.mjs version 0.2.0    set the version in every file that carries it
//   node scripts/release.mjs check v0.2.0     fail unless every file matches the tag
//
// `bump` is auto (default), patch, minor or major. The Release PR workflow runs `prepare`, the
// Release workflow `requested`, `notes` and `check`. The next version comes from the tags, not from the files.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VERSION = /^\d+\.\d+\.\d+$/;
const root = fileURLToPath(new URL('..', import.meta.url));

const CHANGELOG = 'CHANGELOG.md';
const CHANGELOG_HEADER = `# Changelog

All notable changes to Feedrico are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
`;

/** The app version lives in all of these; the release workflow checks they agree. */
const JSON_FILES = ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json'];
const CARGO_FILES = ['src-tauri/Cargo.toml', 'crates/feedrico-core/Cargo.toml'];
/** AppStream metadata for the .deb; its newest `<release>` is the app version too. */
const METAINFO = 'src-tauri/linux/de.andi1984.feedrico.metainfo.xml';
const OWN_CRATES = ['feedrico', 'feedrico-core'];

function assertVersion(version) {
  if (!VERSION.test(version)) throw new Error(`${version} is not x.y.z`);
}

/** Sets `version` (and the lockfile's root package) without touching anything else. */
export function setJsonVersion(text, version) {
  assertVersion(version);
  const json = JSON.parse(text);
  json.version = version;
  if (json.packages?.['']) json.packages[''].version = version;
  return JSON.stringify(json, null, 2) + '\n';
}

/** Sets the version in the `[package]` table; dependency versions stay. */
export function setCargoPackageVersion(text, version) {
  assertVersion(version);
  return text.replace(/(\[package\][^[]*?\nversion = ")[^"]*(")/, `$1${version}$2`);
}

/** Sets the version of our own crates in Cargo.lock. */
export function setCargoLockVersion(text, names, version) {
  assertVersion(version);
  return text.replace(/name = "([^"]+)"\nversion = "[^"]*"/g, (entry, name) =>
    names.includes(name) ? `name = "${name}"\nversion = "${version}"` : entry,
  );
}

const RELEASE = /<release version="([^"]*)" date="([^"]*)"\/>/;

/** The newest release listed in the AppStream metainfo (the first one). */
export function latestMetainfoVersion(text) {
  return RELEASE.exec(text)?.[1];
}

/** Lists `version` as the newest AppStream release; a repeat of the latest only gets a new date. */
export function setMetainfoRelease(text, version, date) {
  assertVersion(version);
  const entry = `<release version="${version}" date="${date}"/>`;
  if (latestMetainfoVersion(text) === version) return text.replace(RELEASE, entry);
  return text.replace(/(<releases>\n)(\s*)/, `$1$2${entry}\n$2`);
}

/** Adds the tagged releases the metainfo doesn't list yet; `releases` is oldest first. */
export function addMissingReleases(text, releases) {
  return releases
    .filter(({ version }) => !text.includes(`<release version="${version}"`))
    .reduce((out, { version, date }) => setMetainfoRelease(out, version, date), text);
}

/** Problems with releasing `tag` given the version found in each file; empty when fine. */
export function checkTag(tag, versions) {
  const version = tag.replace(/^v/, '');
  if (!tag.startsWith('v') || !VERSION.test(version)) return [`tag ${tag} is not vX.Y.Z`];
  return Object.entries(versions)
    .filter(([, found]) => found !== version)
    .map(([file, found]) => `${file} has ${found}, the tag says ${version}`);
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** `{ type, breaking, text }` for a Conventional Commit, `null` for anything else. */
export function parseCommit({ subject, body }) {
  const match = /^(\w+)(?:\(([^)]*)\))?(!)?: (.+)$/.exec(subject.trim());
  if (!match) return null;
  const [, type, scope = null, bang, text] = match;
  // The footer runs until a blank line, wrapped at 72 like the rest of the body.
  const footer = /^BREAKING[ -]CHANGE: ([\s\S]+?)(?:\n\s*\n|$(?![\s\S]))/m.exec(body ?? '');
  const footerText = footer?.[1].replace(/\s*\n\s*/g, ' ').trim();
  const breaking = footerText ? capitalize(footerText) : bang ? capitalize(text) : null;
  return { type, scope, breaking, text: capitalize(text) };
}

const SECTIONS = [
  ['Added', 'feat'],
  ['Fixed', 'fix'],
  ['Changed', 'perf'],
];

/** Commits that ship with the app; the website (scope `site`) is deployed separately. */
const appCommits = (commits) => commits.map(parseCommit).filter((c) => c && c.scope !== 'site');

/**
 * The bump the commits ask for, `null` when none of them reaches users. On 0.x a breaking change
 * is a minor bump: going to 1.0.0 is a decision, not something a commit triggers.
 */
export function bumpFor(commits, previous) {
  const parsed = appCommits(commits);
  if (parsed.some((c) => c.breaking)) return previous.startsWith('0.') ? 'minor' : 'major';
  if (parsed.some((c) => c.type === 'feat')) return 'minor';
  if (parsed.some((c) => c.type === 'fix' || c.type === 'perf')) return 'patch';
  return null;
}

/** The version after `previous`; `bump` is `auto` (from the commits) or an explicit choice. */
export function nextVersion(previous, commits, bump = 'auto') {
  assertVersion(previous);
  const [major, minor, patch] = previous.split('.').map(Number);
  if (!commits.length) throw new Error(`No commits since ${previous}, nothing to release.`);
  switch (bump === 'auto' ? bumpFor(commits, previous) : bump) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    case null:
      throw new Error(`No feat, fix, perf or breaking change since ${previous}. Pick a bump to release anyway.`);
    default:
      throw new Error(`${bump} is not auto, patch, minor or major`);
  }
}

/** The CHANGELOG.md text for these commits: user-facing changes only, breaking changes first. */
export function renderChanges(commits) {
  const parsed = appCommits(commits);
  const blocks = [];
  const breaking = parsed.filter((c) => c.breaking).map((c) => c.breaking);
  if (breaking.length) blocks.push(section('Breaking changes', breaking));
  for (const [title, type] of SECTIONS) {
    const items = parsed.filter((c) => c.type === type).map((c) => c.text);
    if (items.length) blocks.push(section(title, items));
  }
  return blocks.length ? blocks.join('\n\n') : 'No user-facing changes.';
}

function section(title, items) {
  return `### ${title}\n\n${items.map((item) => `- ${item}`).join('\n')}`;
}

const HEADING = /^## \[(\d+\.\d+\.\d+)\].*$/gm;

/** The text under `version`'s heading in a changelog, `undefined` when it has none. */
export function changelogSection(text, version) {
  const headings = [...text.matchAll(HEADING)];
  const at = headings.findIndex((heading) => heading[1] === version);
  if (at < 0) return undefined;
  const start = headings[at].index + headings[at][0].length;
  return text.slice(start, headings[at + 1]?.index).trim();
}

/** Adds the section of the new `version` above the earlier ones. */
export function addChangelogSection(text, version, date, changes) {
  assertVersion(version);
  const entry = `## [${version}] - ${date}\n\n${changes}\n`;
  const at = text.search(new RegExp(HEADING.source, 'm'));
  if (at < 0) return `${text.trimEnd()}\n\n${entry}`;
  return `${text.slice(0, at)}${entry}\n${text.slice(at)}`;
}

/** The GitHub Release text: a version's changelog section, filled into `template`. */
export function releaseNotes(changes, version, template) {
  return template
    .replace(/^<!--[\s\S]*?-->\s*/, '')
    .replaceAll('{{version}}', version)
    .replaceAll('{{changes}}', () => changes);
}

// --- command line -------------------------------------------------------------------------

// Git on the Windows runner checks out CRLF; the patterns above expect LF.
const read = (file) => readFileSync(new URL(file, `file://${root}`), 'utf8').replaceAll('\r\n', '\n');
const write = (file, text) => writeFileSync(new URL(file, `file://${root}`), text);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

function currentVersions() {
  const versions = {};
  for (const file of JSON_FILES) {
    const json = JSON.parse(read(file));
    versions[file] = json.version;
    if (json.packages?.['']) versions[`${file} (root package)`] = json.packages[''].version;
  }
  for (const file of CARGO_FILES) {
    versions[file] = /\[package\][^[]*?\nversion = "([^"]*)"/.exec(read(file))?.[1];
  }
  versions[`${METAINFO} (newest release)`] = latestMetainfoVersion(read(METAINFO));
  const lock = read('Cargo.lock');
  for (const name of OWN_CRATES) {
    versions[`Cargo.lock ${name}`] = new RegExp(`name = "${name}"\\nversion = "([^"]*)"`).exec(lock)?.[1];
  }
  return versions;
}

/** Every released version with its date, oldest first. */
function taggedReleases() {
  return git('for-each-ref', 'refs/tags/v*', '--sort=v:refname', '--format=%(refname:short) %(creatordate:short)')
    .split('\n')
    .map((line) => line.trim().split(' '))
    .filter(([tag]) => VERSION.test(tag.slice(1)))
    .map(([tag, date]) => ({ version: tag.slice(1), date }));
}

function lastVersion() {
  const last = taggedReleases().at(-1);
  if (!last) throw new Error('No vX.Y.Z tag found. Fetch the tags first: git fetch --tags');
  return last.version;
}

/** The commits in a git revision range, newest first. */
function commitsIn(range) {
  return git('log', '--format=%s%x1f%b%x1e', range)
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [subject, body = ''] = entry.split('\x1f');
      return { subject, body };
    });
}

/**
 * Whether the push `before..after` holds the commit `chore(release): <version>`. Commits may sit on
 * top of it (a changelog edit, merged by rebase). Without a usable `before` (all zeros for a new
 * branch, or gone after a force push) only the head commit counts.
 */
function releaseRequested(version, before, after = 'HEAD') {
  assertVersion(version);
  let known = Boolean(before) && !/^0+$/.test(before);
  if (known) {
    try {
      execFileSync('git', ['cat-file', '-e', `${before}^{commit}`], { cwd: root, stdio: 'ignore' });
    } catch {
      known = false;
    }
  }
  const range = known ? [`${before}..${after}`] : ['-1', after];
  return git('log', '--format=%s', ...range)
    .split('\n')
    .includes(`chore(release): ${version}`);
}

const today = () => new Date().toISOString().slice(0, 10);

function writeVersion(version) {
  for (const file of JSON_FILES) write(file, setJsonVersion(read(file), version));
  for (const file of CARGO_FILES) write(file, setCargoPackageVersion(read(file), version));
  write('Cargo.lock', setCargoLockVersion(read('Cargo.lock'), OWN_CRATES, version));
  const listed = addMissingReleases(read(METAINFO), taggedReleases());
  write(METAINFO, setMetainfoRelease(listed, version, today()));
}

/** Adds the section of `version`, from the commits since the last tag. */
function writeChangelog(version) {
  const text = existsSync(new URL(CHANGELOG, `file://${root}`)) ? read(CHANGELOG) : CHANGELOG_HEADER;
  const changes = renderChanges(commitsIn(`v${lastVersion()}..HEAD`));
  write(CHANGELOG, addChangelogSection(text, version, today(), changes));
}

function versionFromCommits(bump) {
  const previous = lastVersion();
  return nextVersion(previous, commitsIn(`v${previous}..HEAD`), bump || 'auto');
}

function assertFilesMatch(tag) {
  const errors = checkTag(tag, currentVersions());
  for (const error of errors) console.error(error);
  if (errors.length) process.exit(1);
}

function main([command, arg, ...rest]) {
  if (command === 'next') {
    console.log(versionFromCommits(arg));
  } else if (command === 'prepare') {
    const version = versionFromCommits(arg);
    writeVersion(version);
    writeChangelog(version);
    assertFilesMatch(`v${version}`);
    console.log(version);
  } else if (command === 'version' && arg) {
    writeVersion(arg);
    console.log(`Version set to ${arg}.`);
  } else if (command === 'check' && arg) {
    assertFilesMatch(arg);
    console.log(`All files carry ${arg}.`);
  } else if (command === 'requested' && arg) {
    console.log(releaseRequested(arg, ...rest));
  } else if (command === 'notes' && arg) {
    const changes = changelogSection(read(CHANGELOG), arg);
    if (!changes) throw new Error(`${CHANGELOG} has no section for ${arg}.`);
    process.stdout.write(releaseNotes(changes, arg, read('.github/release-notes.md')));
  } else {
    console.error('usage: node scripts/release.mjs next [bump] | prepare [bump] | requested <x.y.z> [before after] | notes <x.y.z> | version <x.y.z> | check <vX.Y.Z>');
    process.exit(2);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
