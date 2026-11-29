// Action buttons keep their padding: a bar drops labels by its width stages, it never squeezes a
// button. happy-dom can't lay out, so these check the CSS contract; the numbers were measured in
// Chrome with the bundled Inter (mock-ipc harness, every Layout and Density).
import { describe, expect, it } from 'vitest';
import actionButtonSource from './ActionButton.svelte?raw';
import articleListSource from '../components/ArticleList.svelte?raw';
import readerToolbarSource from '../components/reader/ReaderToolbar.svelte?raw';

const style = (source: string) => source.slice(source.indexOf('<style>'));

/** The body of the first `selector { … }` rule, matched literally. */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
}

/** Breakpoint (em) of the `@container action-bar (width < Nem)` block that holds `selector`. */
function stage(css: string, selector: string): number {
  const blocks = css.matchAll(/@container action-bar \(width < ([\d.]+)em\) \{([\s\S]*?)\n {2}\}/g);
  for (const [, em, body] of blocks) {
    if (body?.split('\n').some((line) => line.trim() === `${selector} {`)) return Number(em);
  }
  return Number.NaN;
}

/** flex-basis (em) of the View actions bar, by row-container condition ('' = no query). */
function basis(css: string, selector: string, query: string): number {
  const scope = query ? css.slice(css.indexOf(`@container list-row (${query})`)) : css;
  const body = rule(scope, selector);
  const m = /flex(?:-basis)?: (?:0 [01] )?([\d.]+)em/.exec(body);
  return m ? Number(m[1]) : Number.NaN;
}

describe('action spacing', () => {
  it('never lets a flex bar shrink an action below its content', () => {
    // min-inline-size replaces the auto minimum, so without this a bar ate the padding and the
    // label ran into the next button ("Magazine ⌄" touching "Mark all read").
    expect(rule(style(actionButtonSource), '  .action')).toMatch(/flex-shrink: 0;/);
  });

  describe('View actions on the list heading', () => {
    const css = style(articleListSource);
    // Widest measured content, in bar units (em), across Compact, Comfortable and Large.
    const list = { allLabels: 15.73, layoutLabelOnly: 9.71 }; // "List"
    const grid = { allLabels: 18.33, layoutLabelOnly: 12.31 }; // "Magazine"
    const dropMarkAll = ":global(.action[data-priority='2'] .action-label)";
    const dropAll = ':global(.action .action-label)';

    it('tells the grid Layouts apart, whose Layout names are longer', () => {
      expect(articleListSource).toMatch(/class="row" class:grid=\{app\.isGrid\}/);
    });

    it('drops a label before the content outgrows the bar', () => {
      expect(stage(css, `.row ${dropMarkAll}`)).toBeGreaterThanOrEqual(list.allLabels);
      expect(stage(css, `.row ${dropAll}`)).toBeGreaterThanOrEqual(list.layoutLabelOnly);
      expect(stage(css, `.row.grid ${dropMarkAll}`)).toBeGreaterThanOrEqual(grid.allLabels);
      expect(stage(css, `.row.grid ${dropAll}`)).toBeGreaterThanOrEqual(grid.layoutLabelOnly);
    });

    it('gives the bar at least the width of the stage it is meant to show', () => {
      const bar = ':global(.view-actions)';
      expect(basis(css, `.row ${bar}`, '')).toBeGreaterThanOrEqual(stage(css, `.row ${dropAll}`));
      expect(basis(css, `.row.grid ${bar}`, '')).toBeGreaterThanOrEqual(stage(css, `.row.grid ${dropAll}`));
      expect(basis(css, `.row ${bar}`, 'width >= 28em')).toBeGreaterThanOrEqual(stage(css, `.row ${dropMarkAll}`));
      expect(basis(css, `.row.grid ${bar}`, 'width >= 30em')).toBeGreaterThanOrEqual(
        stage(css, `.row.grid ${dropMarkAll}`),
      );
    });
  });

  it('keeps the Reader bar from forcing a menu trigger with a chevron into a square', () => {
    const css = style(readerToolbarSource);
    expect(css).not.toMatch(/\.column :global\(\.action:not\(\[data-label-mode='never'\]\)\) \{/);
    expect(css).toMatch(/:not\(:has\(\.action-chevron\)\)/);
  });
});

describe('list heading layout', () => {
  const css = style(articleListSource);

  it('stacks the title over its count caption and lets the block take the free width', () => {
    const heading = rule(css, '  .heading');
    expect(heading).toMatch(/flex-direction: column;/);
    expect(heading).toMatch(/flex: 1 20 auto;/);
  });

  it('keeps at least 16 px between the heading and the View actions', () => {
    expect(rule(css, '  .row-inner')).toMatch(/gap: var\(--space-inline-lg\);/);
  });

  it('never shrinks the View actions bar: a long title wraps instead of costing a label', () => {
    expect(rule(css, '  .row :global(.view-actions)')).toMatch(/flex: 0 0 [\d.]+em;/);
  });

  it('lets an overflowing bar spill to the end, never back onto the title', () => {
    expect(rule(css, '  .row :global(.view-actions)')).toMatch(/justify-content: safe flex-end;/);
  });
});
