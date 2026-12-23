import { describe, expect, it } from 'vitest';
import source from './Sidebar.svelte?raw';

describe('Sidebar chrome', () => {
  // The footer holds the Library menu and a labelled Settings button; the old ⋯ More menu and
  // the sun button (two unlabelled icons that clipped in the fixed sidebar) are gone.
  it('has a Library menu and a Settings button in the footer, and no More menu', () => {
    const footer = source.slice(source.indexOf('<footer'), source.indexOf('</footer>'));
    expect(footer).toMatch(/<Menu\b/);
    expect(footer).toMatch(/label="Settings"/);
    expect(footer).not.toMatch(/More actions|IconButton/);
  });

  it('keeps only Add Feed in the header and opens the palette from the Go to row', () => {
    const header = source.slice(source.indexOf('<header'), source.indexOf('</header>'));
    expect(header).toMatch(/label="Add Feed"/);
    expect(header).not.toMatch(/Refresh/);
    expect(source).toMatch(/aria-label="Go to… \(command palette\)"/);
    expect(source).toMatch(/app\.paletteOpen = true/);
  });
});

describe('Sidebar tree', () => {
  // Bug (found while checking #61): a long Feed title pushed its row wider than the sidebar.
  // The lists are grids with an `auto` track, whose items never shrink below their content, so
  // the title didn't ellipsize: the sidebar scrolled sideways and the broken-Feed badge and
  // unread count were pushed out of sight. The track must be allowed to shrink.
  it('lets rows shrink to the sidebar width so long titles ellipsize', () => {
    const ul = /\n {2}ul \{([^}]*)\}/.exec(source)?.[1] ?? '';
    expect(ul).toMatch(/display:\s*grid/);
    expect(ul).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });

  // Bug (#101): the Folder row sits next to the 32 px disclosure button in a flex row but kept
  // `.row`'s `width: 100%`. It was as wide as the whole list, so it overflowed the sidebar by the
  // button's width (a sideways scrollbar) and Folder names indented unevenly. It must fill the
  // space left over instead.
  it('sizes the Folder row to the space beside the disclosure button, not to 100%', () => {
    const rule = /\n {2}\.row\.folder \{([^}]*)\}/.exec(source)?.[1] ?? '';
    expect(rule).toMatch(/flex:\s*1/);
    expect(rule).toMatch(/min-width:\s*0/);
    expect(rule).toMatch(/width:\s*auto/);
  });

  // Folder names used to sit 8 px right of the Smart View names, and their Feeds' icons 12 px left
  // of the Folder name. One icon column and one name column, in every Density.
  it('puts Folder names in the name column and their Feeds’ icons under it', () => {
    const rule = (selector: string) => new RegExp(`\\n {2}${selector} \\{([^}]*)\\}`).exec(source)?.[1] ?? '';
    const iconColumn = String.raw`var\(--sidebar-row-padding-inline\) \+ var\(--feed-icon-size\)`;
    expect(rule('\\.disclosure')).toMatch(new RegExp(`width: calc\\(${iconColumn}\\)`));
    expect(rule('\\.row\\.folder')).toMatch(/padding-inline-start: var\(--space-inline-sm\)/);
    expect(rule('\\.row\\.nested')).toMatch(
      new RegExp(`padding-inline-start: calc\\(${iconColumn} \\+ var\\(--space-inline-sm\\)\\)`),
    );
  });
});
