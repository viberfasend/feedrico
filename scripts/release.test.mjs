import { describe, expect, it } from 'vitest';
import {
  addMissingReleases,
  bumpFor,
  addChangelogSection,
  changelogSection,
  checkTag,
  isReleaseCommit,
  parseCommit,
  releaseNotes,
  renderChanges,
  setCargoLockVersion,
  setCargoPackageVersion,
  setJsonVersion,
  setMetainfoRelease,
  latestMetainfoVersion,
  nextVersion,
} from './release.mjs';

const cargoToml = `[package]
name = "feedrico"
version = "0.1.0"
edition = "2024"

[dependencies]
tauri = { version = "2", features = [] }
`;

const cargoLock = `[[package]]
name = "feedrico"
version = "0.1.0"
dependencies = []

[[package]]
name = "feedrico-core"
version = "0.1.0"

[[package]]
name = "feed-rs"
version = "0.1.0"
`;

describe('setting the version', () => {
  it('changes only the version in package.json, tauri.conf.json and the lockfile root', () => {
    const lock = JSON.stringify({ name: 'feedrico', version: '0.1.0', packages: { '': { version: '0.1.0' }, 'node_modules/x': { version: '0.1.0' } } }, null, 2) + '\n';
    const out = JSON.parse(setJsonVersion(lock, '0.2.0'));
    expect(out.version).toBe('0.2.0');
    expect(out.packages[''].version).toBe('0.2.0');
    expect(out.packages['node_modules/x'].version).toBe('0.1.0');
    expect(setJsonVersion('{\n  "version": "0.1.0"\n}\n', '0.2.0')).toBe('{\n  "version": "0.2.0"\n}\n');
  });

  it('changes the [package] version of a Cargo.toml, not dependency versions', () => {
    const out = setCargoPackageVersion(cargoToml, '0.2.0');
    expect(out).toContain('version = "0.2.0"\nedition');
    expect(out).toContain('tauri = { version = "2"');
  });

  it('changes our own crates in Cargo.lock only', () => {
    const out = setCargoLockVersion(cargoLock, ['feedrico', 'feedrico-core'], '0.2.0');
    expect(out.match(/version = "0\.2\.0"/g)).toHaveLength(2);
    expect(out).toContain('name = "feed-rs"\nversion = "0.1.0"');
  });

  it('rejects anything that is not x.y.z', () => {
    expect(() => setJsonVersion('{"version":"0.1.0"}', 'v0.2.0')).toThrow();
    expect(() => setCargoPackageVersion(cargoToml, '0.2')).toThrow();
  });
});

const metainfo = `<component>
  <releases>
    <release version="0.1.0" date="2026-11-13"/>
  </releases>
</component>
`;

describe('AppStream releases', () => {
  it('puts a new release first and keeps the older ones', () => {
    const next = setMetainfoRelease(metainfo, '0.2.0', '2026-12-01');
    expect(next).toContain('<release version="0.2.0" date="2026-12-01"/>');
    expect(next.indexOf('0.2.0')).toBeLessThan(next.indexOf('0.1.0'));
    expect(latestMetainfoVersion(next)).toBe('0.2.0');
  });

  it('only refreshes the date when the version is already the latest', () => {
    const next = setMetainfoRelease(metainfo, '0.1.0', '2026-11-20');
    expect(next).toContain('<release version="0.1.0" date="2026-11-20"/>');
    expect(next.match(/<release /g)).toHaveLength(1);
  });

  it('rejects anything that is not x.y.z', () => {
    expect(() => setMetainfoRelease(metainfo, '1.0', '2026-12-01')).toThrow();
  });
});

describe('AppStream history', () => {
  it('adds tagged releases that are missing, newest first', () => {
    const out = addMissingReleases(metainfo, [
      { version: '0.1.0', date: '2026-11-13' },
      { version: '0.2.0', date: '2026-12-01' },
      { version: '0.3.0', date: '2026-12-05' },
    ]);
    expect([...out.matchAll(/<release version="([^"]*)"/g)].map((m) => m[1])).toEqual(['0.3.0', '0.2.0', '0.1.0']);
  });
});

describe('the next version', () => {
  const commit = (subject, body = '') => ({ subject, body });
  const fix = commit('fix(ui): a');
  const feat = commit('feat(feeds): b');
  const breaking = commit('feat(library)!: c');

  it('takes the highest bump the commits ask for', () => {
    expect(nextVersion('0.6.1', [fix, commit('docs: x')])).toBe('0.6.2');
    expect(nextVersion('0.6.1', [commit('perf(core): x')])).toBe('0.6.2');
    expect(nextVersion('0.6.1', [fix, feat, fix])).toBe('0.7.0');
    expect(nextVersion('1.2.3', [feat, breaking])).toBe('2.0.0');
    expect(nextVersion('1.2.3', [commit('fix: x', 'Why.\n\nBREAKING CHANGE: y')])).toBe('2.0.0');
  });

  it('keeps breaking changes at a minor bump on 0.x', () => {
    expect(nextVersion('0.6.1', [breaking])).toBe('0.7.0');
  });

  it('ignores the website and refuses to release nothing', () => {
    expect(bumpFor([commit('feat(site): x'), commit('chore(deps): y')], '0.6.1')).toBeNull();
    expect(() => nextVersion('0.6.1', [commit('docs: x')])).toThrow('Pick a bump');
    expect(() => nextVersion('0.6.1', [], 'patch')).toThrow('nothing to release');
  });

  it('lets a person choose the bump', () => {
    expect(nextVersion('0.6.1', [commit('chore(deps): y')], 'patch')).toBe('0.6.2');
    expect(nextVersion('0.6.1', [fix], 'major')).toBe('1.0.0');
    expect(() => nextVersion('0.6.1', [fix], 'huge')).toThrow();
  });
});

describe('checking a release tag', () => {
  it('passes when every file carries the tag version', () => {
    expect(checkTag('v0.2.0', { 'package.json': '0.2.0', 'Cargo.lock feedrico': '0.2.0' })).toEqual([]);
  });

  it('names each file that disagrees', () => {
    const errors = checkTag('v0.2.0', { 'package.json': '0.2.0', 'src-tauri/tauri.conf.json': '0.1.0' });
    expect(errors).toEqual(['src-tauri/tauri.conf.json has 0.1.0, the tag says 0.2.0']);
  });

  it('only accepts tags like v1.2.3', () => {
    expect(checkTag('0.2.0', {})).toEqual(['tag 0.2.0 is not vX.Y.Z']);
  });
});

describe('the release commit', () => {
  it('is the release subject, with or without the pull request number', () => {
    expect(isReleaseCommit('chore(release): 0.2.0', '0.2.0')).toBe(true);
    expect(isReleaseCommit('chore(release): 0.2.0 (#165)', '0.2.0')).toBe(true);
    for (const subject of ['chore(release): 0.2.01', 'chore(release): 0.2.0 again', 'docs: chore(release): 0.2.0']) {
      expect(isReleaseCommit(subject, '0.2.0')).toBe(false);
    }
  });
});

describe('release notes', () => {
  it('reads the footer of a pull request description with CRLF line ends', () => {
    const body = '## What\r\n\r\nText.\r\n\r\nBREAKING CHANGE: older apps\r\ncan\'t open it\r\n\r\nMore.';
    expect(parseCommit({ subject: 'feat(library)!: x (#1)', body }).breaking).toBe("Older apps can't open it");
  });

  it('parses Conventional Commit subjects and breaking changes', () => {
    expect(parseCommit({ subject: 'feat(ui): add the Settings dialog', body: '' })).toEqual({
      type: 'feat', scope: 'ui', breaking: null, text: 'Add the Settings dialog',
    });
    expect(parseCommit({ subject: 'feat(library)!: add an unread index', body: 'Why.\n\nBREAKING CHANGE: older apps can\'t open it' }).breaking)
      .toBe("Older apps can't open it");
    expect(parseCommit({ subject: 'fix!: drop old setting', body: '' }).breaking).toBe('Drop old setting');
    expect(parseCommit({ subject: 'Merge branch x', body: '' })).toBeNull();
  });

  it('reads a breaking change footer that wraps over several lines', () => {
    const body = 'Why.\n\nBREAKING CHANGE: Library format version 3. Older Feedrico versions\nrefuse upgraded Libraries.\n\nCo-Authored-By: Someone <a@b.c>';
    expect(parseCommit({ subject: 'feat(library)!: add an index', body }).breaking).toBe(
      'Library format version 3. Older Feedrico versions refuse upgraded Libraries.',
    );
  });

  it('leaves out changes to the website', () => {
    const notes = renderChanges([{ subject: 'feat(site): add the Feedrico website', body: '' }]);
    expect(notes).toBe('No user-facing changes.');
  });

  it('groups user-facing changes and leaves out the rest', () => {
    const notes = renderChanges(
      [
        { subject: 'feat(ui): add the Settings dialog', body: '' },
        { subject: 'fix(ui): link to the original when an image isn\'t cached', body: 'Closes #18' },
        { subject: 'perf(core): count unread in 1 ms', body: '' },
        { subject: 'feat(library)!: add an unread index', body: 'BREAKING CHANGE: older apps can\'t open upgraded Libraries' },
        { subject: 'docs: record the audit', body: '' },
        { subject: 'chore(release): 0.2.0', body: '' },
        { subject: 'test(ui): run axe', body: '' },
      ],
    );
    expect(notes).toBe(`### Breaking changes

- Older apps can't open upgraded Libraries

### Added

- Add the Settings dialog
- Add an unread index

### Fixed

- Link to the original when an image isn't cached

### Changed

- Count unread in 1 ms`);
  });

  it('fills the template and drops its leading comment', () => {
    expect(releaseNotes("- Keep $& as typed", '0.2.0', '<!-- about {{version}} -->\n\n# {{version}}\n{{changes}}'))
      .toBe('# 0.2.0\n- Keep $& as typed');
  });

  it('says so when nothing user-facing changed', () => {
    expect(renderChanges([{ subject: 'ci: cache npm', body: '' }])).toBe('No user-facing changes.');
  });
});

describe('CHANGELOG.md', () => {
  const log = '# Changelog\n\n## [0.10.0] - 2026-12-01\n\n- ten\n\n## [0.2.0] - 2026-11-01\n\n- two\n';

  it('reads one section', () => {
    expect(changelogSection(log, '0.10.0')).toBe('- ten');
    expect(changelogSection(log, '0.2.0')).toBe('- two');
    expect(changelogSection(log, '0.3.0')).toBeUndefined();
  });

  it('puts the new version first', () => {
    const versions = (text) => [...text.matchAll(/^## \[([^\]]+)\]/gm)].map((m) => m[1]);
    expect(versions(addChangelogSection(log, '0.11.0', '2026-12-02', '- x'))).toEqual(['0.11.0', '0.10.0', '0.2.0']);
    expect(versions(addChangelogSection('# Changelog\n', '0.1.0', '2026-12-02', '- x'))).toEqual(['0.1.0']);
  });
});
