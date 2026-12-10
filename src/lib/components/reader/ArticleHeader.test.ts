// @vitest-environment happy-dom
// The reader's byline: who wrote it, when, and how long it takes. The separator between the items
// is a real element at the end of the item before it, so a wrap never starts a line with "·".
import { mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ArticleDetail } from '../../api';

const { default: ArticleHeader } = await import('./ArticleHeader.svelte');

/** Enough words that readingMinutes() reports more than one minute. */
const LONG = `<p>${Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ')}</p>`;

const article = (over: Partial<ArticleDetail> = {}): ArticleDetail => ({
  id: 1,
  feedId: 5,
  feedTitle: 'Rust Blog',
  title: 'A title',
  excerpt: '',
  articleDate: Math.floor(new Date(2026, 10, 14, 21, 3).getTime() / 1000),
  isRead: false,
  isStarred: false,
  leadImage: null,
  favicon: null,
  feedSiteUrl: null,
  url: null,
  author: 'Ada Lovelace',
  contentHtml: LONG,
  enclosures: [],
  video: null,
  ...over,
});

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = null;
  document.body.innerHTML = '';
});

function bylineOf(a: ArticleDetail) {
  mounted = mount(ArticleHeader, { target: document.body, props: { article: a, onview: () => {} } });
  return document.querySelector('.byline') as HTMLElement;
}

/** textContent with the template's whitespace collapsed, for phrase matching. */
const words = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('ArticleHeader byline', () => {
  it('keeps every separator at the end of the item before it', () => {
    const byline = bylineOf(article());
    const items = [...byline.children];
    const seps = [...byline.querySelectorAll('.sep')];

    // Author, date and reading time: two separators.
    expect(items.length).toBe(3);
    expect(seps.length).toBe(2);
    for (const sep of seps) {
      const parent = sep.parentElement!;
      expect(parent.classList.contains('author') || parent.tagName === 'TIME').toBe(true);
      const index = items.indexOf(parent);
      expect(index).toBeGreaterThanOrEqual(0);
      // An item that follows, so the separator has somewhere to go.
      expect(index).toBeLessThan(items.length - 1);
    }
  });

  it('never lets a separator start a byline line', () => {
    const byline = bylineOf(article());
    const starts = [...byline.children].map(words).filter((t) => t.startsWith('·'));
    expect(starts).toEqual([]);
  });

  it('leaves the last item without a separator', () => {
    const items = [...bylineOf(article()).children];
    expect(items.at(-1)!.querySelector('.sep')).toBeNull();
    expect(words(items.at(-1)!)).toBe('2 min read');
  });

  it('separates date and reading time when there is no author', () => {
    const byline = bylineOf(article({ author: null }));
    const items = [...byline.children];
    expect(items.length).toBe(2);
    expect(items[0]!.tagName).toBe('TIME');

    const seps = [...byline.querySelectorAll('.sep')];
    expect(seps.length).toBe(1);
    expect(seps[0]!.parentElement).toBe(items[0]);
    expect(items[1]!.querySelector('.sep')).toBeNull();
  });
});
