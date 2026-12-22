// The release script against throwaway git repositories, as the workflows run it.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let repo;

const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const run = (...args) => spawnSync(process.execPath, ['scripts/release.mjs', ...args], { cwd: repo, encoding: 'utf8' });
const read = (file) => readFileSync(join(repo, file), 'utf8');
const write = (file, text) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
const commit = (subject, body) =>
  git('commit', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []));

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'feedrico-release-'));
  mkdirSync(join(repo, 'scripts'));
  copyFileSync(resolve('scripts/release.mjs'), join(repo, 'scripts/release.mjs'));
  write('package.json', '{ "version": "0.1.0" }\n');
  write('package-lock.json', '{ "version": "0.1.0", "packages": { "": { "version": "0.1.0" } } }\n');
  write('src-tauri/tauri.conf.json', '{ "version": "0.1.0" }\n');
  for (const [file, name] of [['src-tauri', 'feedrico'], ['crates/feedrico-core', 'feedrico-core']]) {
    write(`${file}/Cargo.toml`, `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
  }
  write('Cargo.lock', 'name = "feedrico"\nversion = "0.1.0"\n\nname = "feedrico-core"\nversion = "0.1.0"\n');
  write(
    'src-tauri/linux/de.andi1984.feedrico.metainfo.xml',
    '<releases>\n    <release version="0.1.0" date="2026-11-13"/>\n  </releases>\n',
  );
  write('.github/release-notes.md', '## Changes in {{version}}\n\n{{changes}}\n');
  write('CHANGELOG.md', '# Changelog\n\n## [0.1.0] - 2026-11-13\n\n- First\n');
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  git('config', 'core.hooksPath', '/dev/null');
  git('add', '-A');
  commit('feat: first release');
  git('tag', 'v0.1.0');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('release.mjs prepare', () => {
  it.each([
    ['a feat', 'feat(ui): add a thing', undefined, '0.2.0'],
    ['a fix', 'fix(ui): mend a thing', undefined, '0.1.1'],
    ['a `!`', 'refactor(library)!: new format', undefined, '0.2.0'],
    ['a breaking footer', 'fix(library): new format', 'Why.\n\nBREAKING CHANGE: older apps\ncan\'t open it', '0.2.0'],
    ['a hyphenated footer', 'chore: drop a setting', 'BREAKING-CHANGE: it is gone', '0.2.0'],
  ])('bumps for %s', (_, subject, body, expected) => {
    commit(subject, body);
    const result = run('prepare', 'auto');
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(`${expected}\n`);
    expect(run('check', `v${expected}`).status).toBe(0);
    expect(read('CHANGELOG.md')).toContain(`## [${expected}] - `);
  });

  it('writes breaking changes first, from a multi-line body', () => {
    commit('fix(ui): mend a thing', 'Line one.\nLine two.');
    commit('feat(library)!: new format', 'Why,\nat length.\n\nBREAKING CHANGE: older apps\ncan\'t open it');
    expect(run('prepare').status).toBe(0);
    expect(run('notes', '0.2.0').stdout).toBe(`## Changes in 0.2.0

### Breaking changes

- Older apps can't open it

### Added

- New format

### Fixed

- Mend a thing
`);
  });

  it('refuses when nothing reaches users, unless a bump is picked', () => {
    commit('docs: explain');
    commit('feat(site): new page');
    const refused = run('prepare', 'auto');
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('Pick a bump');
    expect(JSON.parse(read('package.json')).version).toBe('0.1.0');
    expect(run('prepare', 'patch').stdout).toBe('0.1.1\n');
    expect(run('notes', '0.1.1').stdout).toContain('No user-facing changes.');
  });

  it('adds only the commits since the last tag, above the earlier sections', () => {
    commit('feat(ui): in 0.2.0');
    expect(run('prepare').stdout).toBe('0.2.0\n');
    git('add', '-A');
    commit('chore(release): 0.2.0');
    git('tag', 'v0.2.0');
    commit('fix(ui): after 0.2.0');
    expect(run('prepare').stdout).toBe('0.2.1\n');
    const changelog = read('CHANGELOG.md');
    expect(changelog.indexOf('[0.2.1]')).toBeLessThan(changelog.indexOf('[0.2.0]'));
    expect(changelog.indexOf('[0.2.0]')).toBeLessThan(changelog.indexOf('[0.1.0]'));
    expect(run('notes', '0.2.1').stdout).not.toContain('In 0.2.0');
    expect(read('src-tauri/linux/de.andi1984.feedrico.metainfo.xml')).toMatch(/0\.2\.1[\s\S]*0\.2\.0[\s\S]*0\.1\.0/);
  });

  it('has no notes for a version the changelog lacks', () => {
    expect(run('notes', '9.9.9').status).not.toBe(0);
  });
});

describe('release.mjs requested', () => {
  const head = () => git('rev-parse', 'HEAD').trim();
  const requested = (...args) => run('requested', '0.2.0', ...args).stdout.trim();

  it('finds the release commit under an extra changelog commit', () => {
    const before = head();
    commit('chore(release): 0.2.0');
    commit('docs: reword the changelog');
    expect(requested(before, head())).toBe('true');
  });

  it('ignores pushes without the commit for exactly that version', () => {
    commit('chore(release): 0.2.0');
    const before = head();
    commit('chore(release): 0.2.01');
    commit('docs: chore(release): 0.2.0');
    expect(requested(before, head())).toBe('false');
  });

  it.each([
    ['all zeros', '0'.repeat(40)],
    ['unreachable', 'f'.repeat(40)],
    ['missing', ''],
  ])('looks at the head commit only when `before` is %s', (_, before) => {
    commit('chore(release): 0.2.0');
    expect(requested(before, head())).toBe('true');
    commit('docs: later');
    expect(requested(before, head())).toBe('false');
  });
});
