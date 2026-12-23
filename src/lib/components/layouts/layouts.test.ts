import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = (file: string) => readFileSync(new URL(`../../tokens/generated/${file}`, import.meta.url), 'utf8');
const value = (source: string, name: string) => {
  const match = new RegExp(`${name}:\\s*([\\d.]+)`).exec(source);
  if (!match) throw new Error(`${name} not found`);
  return Number(match[1]);
};

const sources = import.meta.glob('./*.svelte', { query: '?raw', import: 'default', eager: true });

describe('Layout components', () => {
  // Bug (Gallery tiles stayed empty): WebKitGTK never starts lazy image loads inside the
  // virtualized scroller, and fires no error either. Virtualization already limits images to
  // visible rows, so lazy loading is never needed here.
  it.each(Object.entries(sources))('%s does not lazy-load images', (_name, source) => {
    expect(source).not.toMatch(/loading=["']lazy["']/);
  });

  it('found the Layout components', () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(4);
  });

  // Bug (#59): the comfortable List row was 76 px, too short for meta, title and excerpt, so the
  // excerpt line lost its descenders. The row must fit all three lines plus padding.
  it('gives a comfortable List row room for meta, title and a full excerpt line', () => {
    const base = css('base.css');
    const comfortable = css('density-comfortable.css');
    const ui = value(base, '--font-line-height-ui');
    const lines =
      (value(base, '--font-size-caption') + value(base, '--font-size-body') + value(base, '--font-size-small')) * 16 * ui;
    const needed =
      lines + 2 * value(base, '--space-stack-2xs') + 2 * value(base, '--space-inset-md') + 1;
    expect(value(comfortable, '--article-list-row-height')).toBeGreaterThanOrEqual(Math.ceil(needed));
  });

  // #104: titles wrap to two lines inside the fixed row, so the row must fit meta, a two-line
  // title and one excerpt line, and compact must fit meta plus a two-line title.
  it('gives List rows room for a two-line title in both densities', () => {
    const base = css('base.css');
    const ui = value(base, '--font-line-height-ui');
    const px = (name: string) => value(base, name) * 16;
    const meta = px('--font-size-caption') * ui;
    const title = 2 * px('--font-size-body') * ui;
    const excerpt = px('--font-size-small') * ui;
    const comfortable =
      meta + title + excerpt + 2 * value(base, '--space-stack-2xs') + 2 * value(base, '--space-inset-md') + 1;
    const compact = meta + title + value(base, '--space-stack-2xs') + 2 * value(base, '--space-inset-sm') + 1;
    expect(value(css('density-comfortable.css'), '--article-list-row-height')).toBeGreaterThanOrEqual(
      Math.ceil(comfortable)
    );
    expect(value(css('density-compact.css'), '--article-list-row-height')).toBeGreaterThanOrEqual(Math.ceil(compact));
  });

  // Bug (seen in WebKitGTK): the fixed row and card heights cut text mid-line. A compact card
  // showed the top half of its second title line, and the List showed the tops of the excerpt's
  // third line under its "…". The excerpt now yields to the title and shows whole lines only.
  describe('text ends at a whole line', () => {
    const rule = (source: string, selector: string) =>
      new RegExp(`\\n {2}${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(source)?.[1] ?? '';

    it.each(['./ListLayout.svelte', './CardsLayout.svelte'])('%s sizes the excerpt by the lines that fit', (file) => {
      const source = String(sources[file]);
      expect(source).toMatch(/<div class="excerpt"[^>]*><div class="lines">/);
      expect(rule(source, '.excerpt')).toMatch(/container:\s*excerpt \/ size/);
      expect(rule(source, '.lines')).toMatch(/max-height:\s*round\(down, 100cqh, 1lh\)/);
      expect(source).toMatch(/@container excerpt \(height < 2lh\) \{\s*\.lines \{[^}]*line-clamp: 1/);
    });

    it('lets the title of a card keep its lines and the excerpt take the rest', () => {
      expect(rule(String(sources['./CardsLayout.svelte']), '.body')).toMatch(
        /grid-template-rows:\s*auto auto minmax\(0, 1fr\)/,
      );
      // Compact, the tightest: border, padding, gaps, meta, two title lines and one excerpt line.
      const base = css('base.css');
      const px = (name: string) => value(base, name) * 16;
      const ui = value(base, '--font-line-height-ui');
      const needed =
        2 + 2 * value(base, '--space-inset-md') + 2 * value(base, '--space-stack-xs') +
        px('--font-size-caption') * ui +
        2 * px('--font-size-body') * value(base, '--font-line-height-heading') +
        px('--font-size-small') * ui;
      expect(value(css('density-compact.css'), '--cards-text-height')).toBeGreaterThanOrEqual(Math.ceil(needed));
    });

    // A clamped box that the grid stretches paints the lines after its "…" in WebKit.
    it('never stretches a clamped Magazine excerpt', () => {
      const magazine = String(sources['./MagazineLayout.svelte']);
      expect(rule(magazine, '.excerpt')).toMatch(/align-self:\s*start/);
    });

    it.each(['./CardsLayout.svelte', './MagazineLayout.svelte'])('%s leaves room for descenders in titles', (file) => {
      expect(rule(String(sources[file]), '.title')).toMatch(/padding-block-end:\s*0\.15em/);
    });
  });

  it('clamps the List title to two lines instead of nowrap, and exposes it as a tooltip', () => {
    const source = String(sources['./ListLayout.svelte']);
    const title = /\.title\s*\{[^}]*\}/.exec(source)?.[0] ?? '';
    expect(title).toMatch(/line-clamp:\s*2/);
    expect(title).not.toMatch(/nowrap/);
    expect(source).toContain('title={article.title}');
  });

  // #107: no Lead Image (or a failed one) is a text card at the same height, not a placeholder.
  describe('text-only Articles', () => {
    const cards = sources['./CardsLayout.svelte'] as string;
    const magazine = sources['./MagazineLayout.svelte'] as string;

    it('Cards render no image area or placeholder art without a Lead Image', () => {
      expect(cards).not.toMatch(/Gossamer|typographic|big-title|motif/);
      expect(cards).toMatch(/\{#if withImage\}\s*<div class="visual"/);
      expect(cards).toContain('class:text-card={!withImage}');
    });

    it('Cards keep the height from the same tokens for text and image cards', () => {
      expect(cards).toContain("tokens.px('--cards-text-height')");
      expect(cards).toContain("tokens.px('--cards-image-ratio')");
      expect(cards.match(/style:height="\{cardHeight\}px"/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Cards show the title up to 4 lines and break long words', () => {
      expect(cards).toMatch(/\.text-card \.title \{[^}]*line-clamp: 4/);
      expect(cards).toContain('overflow-wrap: anywhere');
    });

    it('keeps the offline "image not cached" state distinguishable', () => {
      expect(cards).toContain('Image not cached');
      expect(magazine).toContain('Image not cached');
    });

    it('Magazine hero without an image has no gradient placeholder and keeps band tokens', () => {
      expect(magazine).not.toContain('linear-gradient');
      expect(magazine).toContain("tokens.px('--magazine-band-height')");
      expect(magazine).toContain("tokens.px('--magazine-small-row-height')");
      expect(magazine).toContain('overflow-wrap: anywhere');
    });
  });
});
