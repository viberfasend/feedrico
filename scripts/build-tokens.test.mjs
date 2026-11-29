// The token build: primitives resolve but are never emitted, themes land on the right
// selectors (including the OS-dark media query), densities on data-density, the TypeScript
// accessor maps every token to its CSS variable, and the WCAG 2.2 AA contrast gate passes.
// Runs the real script in a child process so a contrast failure exits non-zero there instead
// of killing the test runner.
//
// The build writes into a temp folder (TOKENS_OUT): other test files read the shared
// src/lib/tokens/generated/ in parallel workers, and a rebuild there made them read a
// half-written file now and then ("--font-line-height-ui not found" in CI).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), 'feedrico-tokens-'));
const shared = join(root, 'src/lib/tokens/generated/base.css');
const generated = (file) => readFileSync(join(out, file), 'utf8');
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('build-tokens.mjs', () => {
  it(
    'builds all token outputs and passes the contrast check',
    () => {
      const sharedBefore = statSync(shared).mtimeMs;
      const log = execFileSync('node', ['scripts/build-tokens.mjs'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 120_000,
        env: { ...process.env, TOKENS_OUT: `${out}/` },
      });
      // The files other tests read were left alone.
      expect(statSync(shared).mtimeMs).toBe(sharedBefore);
      expect(log).toMatch(/Tokens built; \d+ contrast pairs pass WCAG 2\.2 AA in light and dark\./);

      const base = generated('base.css');
      expect(base).toMatch(/:root \{/);
      // Semantic base + component tokens land in base.css…
      expect(base).toContain('--font-family-ui:');
      expect(base).toContain('--article-list-width:');
      // …densities override the component tokens per data-density…
      expect(generated('density-comfortable.css')).toContain('--article-list-row-height:');
      // …and colours live in the theme files.
      expect(generated('theme-light.css')).toContain('--color-surface-base:');
      // Primitives are only included for resolution; they are never emitted.
      for (const file of ['base.css', 'theme-light.css', 'theme-dark.css', 'density-comfortable.css', 'density-compact.css', 'density-large.css']) {
        expect(generated(file), `${file} emits no primitive tokens`).not.toMatch(/--palette-/);
      }

      const light = generated('theme-light.css');
      expect(light).toMatch(/:root,\n\[data-theme="light"\] \{/);
      const dark = generated('theme-dark.css');
      expect(dark).toMatch(/\[data-theme="dark"\] \{/);
      expect(dark).toMatch(/@media \(prefers-color-scheme: dark\)/);
      expect(dark).toMatch(/:root:not\(\[data-theme="light"\]\)/);

      expect(generated('density-comfortable.css')).toMatch(/:root,\n\[data-density="comfortable"\] \{/);
      expect(generated('density-compact.css')).toMatch(/\[data-density="compact"\] \{/);
      expect(generated('density-large.css')).toMatch(/\[data-density="large"\] \{/);

      // Scrollbar tokens exist in both themes (incl. the OS-dark block) and the gate checks them.
      for (const css of [light, dark]) {
        expect(css).toContain('--color-scrollbar-thumb:');
        expect(css).toContain('--color-scrollbar-thumb-hover:');
        expect(css).toContain('--color-scrollbar-track:');
      }
      expect(dark.match(/--color-scrollbar-thumb:/g)).toHaveLength(2);
      const pairs = JSON.parse(readFileSync(new URL('../tokens/contrast-pairs.json', import.meta.url), 'utf8')).pairs;
      for (const fg of ['color.scrollbar.thumb', 'color.scrollbar.thumbHover']) {
        for (const bg of ['base', 'raised', 'sunken']) {
          expect(pairs, `${fg} on ${bg}`).toContainEqual({ fg, bg: `color.surface.${bg}`, min: 3 });
        }
      }

      const tokens = generated('tokens.ts');
      expect(tokens).toMatch(/export const t = /);
      expect(tokens).toMatch(/export type Tokens = typeof t;/);
      // The accessor references the CSS variables, not the raw values.
      expect(tokens).toContain('"var(--color-surface-base)"');
      expect(tokens).not.toContain('#FBF7EF');
      expect(tokens).toContain('"var(--color-scrollbar-thumb)"');
    },
    180_000,
  );
});

// A density that forgets a token silently inherits Comfortable's value, which hides a mistake
// (a 44 px hit box that shrinks back). So every density declares exactly the same names.
describe('density token files', () => {
  const names = (file) => {
    const out = [];
    const walk = (node, path) => {
      if (node && typeof node === 'object' && '$value' in node) out.push(path.join('.'));
      else for (const [k, v] of Object.entries(node ?? {})) if (!k.startsWith('$')) walk(v, [...path, k]);
    };
    walk(JSON.parse(readFileSync(new URL(`../tokens/component/density.${file}.json`, import.meta.url), 'utf8')), []);
    return out.sort();
  };
  const value = (file, path) =>
    path.split('.').reduce((n, k) => n[k], JSON.parse(readFileSync(new URL(`../tokens/component/density.${file}.json`, import.meta.url), 'utf8'))).$value;

  it('declare the same token names', () => {
    const comfortable = names('comfortable');
    expect(comfortable).toContain('action.size');
    expect(names('compact')).toEqual(comfortable);
    expect(names('large')).toEqual(comfortable);
  });

  it('scale the action hit box 32 / 36 / 44 and keep Large list geometry equal to Comfortable', () => {
    expect(['compact', 'comfortable', 'large'].map((d) => value(d, 'action.size'))).toEqual(['32px', '36px', '44px']);
    expect(['compact', 'comfortable', 'large'].map((d) => value(d, 'control.height'))).toEqual(['28px', '32px', '40px']);
    for (const path of ['articleList.row.height', 'cards.textHeight', 'gallery.minTile', 'magazine.bandHeight']) {
      expect(value('large', path), path).toBe(value('comfortable', path));
    }
  });
});

