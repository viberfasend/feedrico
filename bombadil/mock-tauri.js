// Bombadil browser mock for the Tauri shell.
//
// Feedrico is a Tauri app: every piece of data crosses the IPC bridge through
// `window.__TAURI_INTERNALS__.invoke()`. Bombadil drives a plain Chrome browser, where that
// bridge does not exist, so without this file the app would throw on startup (the event
// listeners in `AppState.start()` sit outside its try/catch) and never leave the loading phase.
//
// This script is served by `bombadil/server.mjs`, which injects it into the built
// `index.html` as a classic <script> ahead of the deferred app module. It installs an
// in-memory Library behind the same `invoke()` interface the Rust core implements, so the
// *unmodified* production frontend boots into the ready phase and Bombadil can explore the
// real UI. Nothing here is part of the app bundle; the Tauri build never sees this file.
//
// The fake Library is deterministic: the same Feeds, Folders and Articles on every run, so a
// property violation is reproducible. Mutating commands (set_read, add_feed, …) update this
// in-memory state exactly like the core would, which is what makes state-consistency
// properties (sidebar counts match the list, read state persists) meaningful.
(() => {
  'use strict';

  // ---- The fake Library ----------------------------------------------------------------

  const NOW = Math.floor(Date.now() / 1000);
  const DAY = 24 * 60 * 60;

  let nextFeedId = 100;
  let nextFolderId = 100;
  let nextArticleId = 1000;

  const folders = [
    { id: 1, name: 'Tech' },
    { id: 2, name: 'News' },
  ];

  /** @type {{id:number,title:string,siteUrl:string|null,folderId:number|null,lastError:string|null,lastSuccessAt:number|null,favicon:string|null}[]} */
  const feeds = [
    { id: 1, title: 'Rust Blog', siteUrl: 'https://blog.rust-lang.org', folderId: 1, lastError: null, lastSuccessAt: NOW - 60, favicon: null },
    { id: 2, title: 'Hacker News', siteUrl: 'https://news.ycombinator.com', folderId: 2, lastError: null, lastSuccessAt: NOW - 120, favicon: null },
    { id: 3, title: 'Design Weekly', siteUrl: 'https://design.example.com', folderId: 1, lastError: null, lastSuccessAt: NOW - 300, favicon: null },
    // A broken Feed, so the Broken Feeds surface and error states are reachable.
    { id: 4, title: 'Broken Feed', siteUrl: 'https://broken.example.com', folderId: null, lastError: 'HTTP 404: Not Found', lastSuccessAt: null, favicon: null },
  ];

  /** @type {{id:number,feedId:number,title:string,excerpt:string,articleDate:number,isRead:boolean,isStarred:boolean,leadImage:string|null,url:string|null,author:string|null,contentHtml:string}[]} */
  const articles = [];
  {
    const titles = [
      'Announcing Rust 1.80',
      'Why local-first software matters',
      'A tour of the new borrow checker',
      'Designing for readability',
      'The hidden cost of context switching',
      'Show HN: a tiny feed reader',
      'Typography for dense interfaces',
      'Async Rust in practice',
      'What makes a good error message',
      'The case for plain text',
      'Grid layouts without tears',
      'Understanding accessibility trees',
      'A field guide to RSS',
      'Slow software',
      'Keyboard-first design',
      'The psychology of unread counts',
    ];
    const feedIds = [1, 1, 1, 2, 2, 2, 3, 3, 1, 2, 3, 1, 2, 3, 1, 2];
    for (let i = 0; i < titles.length; i++) {
      const feedId = feedIds[i];
      const feed = feeds.find((f) => f.id === feedId);
      // Spread Article Dates over the last ~20 days so the Today Smart View has content.
      const articleDate = NOW - i * DAY - 3600;
      articles.push({
        id: i + 1,
        feedId,
        title: titles[i],
        excerpt: `Excerpt for “${titles[i]}” from ${feed.title}.`,
        articleDate,
        // Leave a realistic mix of read/unread and starred/unstarred.
        isRead: i % 3 === 2,
        isStarred: i % 5 === 1,
        // A few Articles carry a Lead Image so the Gallery Layout has something to show.
        leadImage: i % 4 === 0 ? `lead-${i + 1}` : null,
        url: `https://example.com/articles/${i + 1}`,
        author: i % 2 === 0 ? 'A. Writer' : null,
        contentHtml: `<p>${titles[i]}</p><p>Body of the article, with enough text to scroll.</p>`,
      });
    }
  }

  const settings = {
    appearance: { theme: 'system', density: 'comfortable', unreadCounts: 'show', buttonLabels: 'show' },
    reader: { fontFamily: 'serif', fontSize: 18, measure: 66, lineHeight: 1.65 },
    refresh: { intervalMinutes: 30 },
    imageCacheCapBytes: 1024 ** 3,
    pruneReadDays: 90,
    pruneUnreadDays: 365,
  };

  const layouts = { default: 'list', views: {} };
  let lastView = null;

  // A 1×1 transparent PNG, so cached-media URLs resolve without any HTTP request (a 404 would
  // trip Bombadil's default no-HTTP-errors property).
  const PIXEL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  // ---- Helpers --------------------------------------------------------------------------

  const feedById = (id) => feeds.find((f) => f.id === id);
  const articleById = (id) => articles.find((a) => a.id === id);

  function feedNode(feed) {
    const unread = articles.filter((a) => a.feedId === feed.id && !a.isRead).length;
    return {
      id: feed.id,
      title: feed.title,
      siteUrl: feed.siteUrl,
      unread,
      lastError: feed.lastError,
      lastSuccessAt: feed.lastSuccessAt,
      favicon: feed.favicon,
    };
  }

  function libraryInfo() {
    return {
      path: '/mock/Feedrico Library',
      name: 'Mock Library',
      formatVersion: 3,
      feedCount: feeds.length,
      portable: false,
    };
  }

  function sidebar(todaySince) {
    const folderNodes = folders.map((folder) => {
      const nodes = feeds.filter((f) => f.folderId === folder.id).map(feedNode);
      return {
        id: folder.id,
        name: folder.name,
        unread: nodes.reduce((n, f) => n + f.unread, 0),
        feeds: nodes,
      };
    });
    const topFeeds = feeds.filter((f) => f.folderId === null).map(feedNode);
    return {
      allUnread: articles.filter((a) => !a.isRead).length,
      starred: articles.filter((a) => a.isStarred).length,
      today: articles.filter((a) => a.articleDate >= todaySince).length,
      folders: folderNodes,
      feeds: topFeeds,
    };
  }

  /** The Articles of a View, before search text and Lead-Image filtering. */
  function articlesForView(view) {
    switch (view.kind) {
      case 'allUnread':
        return articles.filter((a) => !a.isRead);
      case 'starred':
        return articles.filter((a) => a.isStarred);
      case 'today':
        return articles.filter((a) => a.articleDate >= view.since);
      case 'feed':
        return articles.filter((a) => a.feedId === view.id);
      case 'folder': {
        const ids = feeds.filter((f) => f.folderId === view.id).map((f) => f.id);
        return articles.filter((a) => ids.includes(a.feedId));
      }
      case 'search': {
        let result = articles;
        if (view.feed != null) result = result.filter((a) => a.feedId === view.feed);
        if (view.folder != null) {
          const ids = feeds.filter((f) => f.folderId === view.folder).map((f) => f.id);
          result = result.filter((a) => ids.includes(a.feedId));
        }
        if (view.since != null) result = result.filter((a) => a.articleDate >= view.since);
        if (view.until != null) result = result.filter((a) => a.articleDate <= view.until);
        return result;
      }
      default:
        return articles;
    }
  }

  /** Applies a full ListQuery: View, search text, Lead-Image filter and sort order. */
  function applyQuery(query) {
    let result = articlesForView(query.view);
    const text = (query.search || '').trim().toLowerCase();
    if (text) {
      result = result.filter(
        (a) => a.title.toLowerCase().includes(text) || a.excerpt.toLowerCase().includes(text),
      );
    }
    if (query.withLeadImage) result = result.filter((a) => a.leadImage !== null);
    const sorted = [...result].sort((a, b) =>
      query.sort === 'oldestFirst' ? a.articleDate - b.articleDate : b.articleDate - a.articleDate,
    );
    return sorted;
  }

  function rowOf(article) {
    const feed = feedById(article.feedId);
    return {
      id: article.id,
      feedId: article.feedId,
      feedTitle: feed ? feed.title : 'Unknown',
      title: article.title,
      excerpt: article.excerpt,
      articleDate: article.articleDate,
      isRead: article.isRead,
      isStarred: article.isStarred,
      leadImage: article.leadImage,
      favicon: feed ? feed.favicon : null,
    };
  }

  function detailOf(article) {
    const feed = feedById(article.feedId);
    return {
      ...rowOf(article),
      feedSiteUrl: feed ? feed.siteUrl : null,
      url: article.url,
      author: article.author,
      contentHtml: article.contentHtml,
      enclosures: [],
      video: null,
    };
  }

  // ---- The IPC bridge -------------------------------------------------------------------

  let nextCallbackId = 1;
  let nextEventId = 1;
  /** transformCallback(id) → the JS function, so emitted events can reach their handler. */
  const callbacks = new Map();
  /** event name → [{ callbackId, eventId }] */
  const listeners = new Map();

  function emit(event, payload) {
    for (const { callbackId, eventId } of listeners.get(event) || []) {
      const cb = callbacks.get(callbackId);
      if (cb) cb({ event, id: eventId, payload });
    }
  }

  /** command name → (args) => result. Anything not listed resolves to null. */
  const commands = {
    startup: () => ({ kind: 'opened', library: libraryInfo() }),
    recent_libraries: () => [],
    library_info: () => libraryInfo(),
    library_inspect: () => ({ kind: 'ready' }),
    library_open: () => libraryInfo(),
    library_create: () => libraryInfo(),
    library_close: () => null,

    sidebar: (args) => sidebar(args.todaySince ?? 0),
    count_articles: (args) => applyQuery(args.query).length,
    count_new_articles: () => 0,
    list_articles: (args) => {
      const rows = applyQuery(args.query).map(rowOf);
      return rows.slice(args.offset, args.offset + args.limit);
    },
    get_article: (args) => {
      const article = articleById(args.id);
      if (!article) throw { kind: 'notFound', message: `No Article ${args.id}` };
      return detailOf(article);
    },
    article_index: (args) => {
      const index = applyQuery(args.query).findIndex((a) => a.id === args.id);
      return index === -1 ? null : index;
    },

    set_read: (args) => {
      const article = articleById(args.id);
      if (article) article.isRead = args.read;
      return null;
    },
    set_starred: (args) => {
      const article = articleById(args.id);
      if (article) article.isStarred = args.starred;
      return null;
    },
    mark_all_read: (args) => {
      const ids = applyQuery(args.query).filter((a) => !a.isRead).map((a) => a.id);
      for (const id of ids) articleById(id).isRead = true;
      return ids;
    },
    mark_unread: (args) => {
      for (const id of args.ids) {
        const article = articleById(id);
        if (article) article.isRead = false;
      }
      return null;
    },

    layouts: () => layouts,
    set_layout: (args) => {
      if (args.view) layouts.views[args.view] = args.layout;
      else layouts.default = args.layout;
      return null;
    },
    last_view: () => lastView,
    set_last_view: (args) => {
      lastView = args.view;
      return null;
    },

    settings: () => settings,
    set_settings: (args) => {
      Object.assign(settings, args.new);
      return null;
    },
    has_setting: () => false,
    library_size: () => 12 * 1024 * 1024,
    media_size: () => 3 * 1024 * 1024,
    autostart_enabled: () => false,
    set_autostart: () => null,

    refresh: () => true,
    retry_feed: () => ({ error: null, newArticles: 0 }),

    discover_feed: (args) => {
      const input = String(args.input || '').trim();
      if (!input) throw { kind: 'notFound', message: 'No Feed found — is the site up?' };
      // Deterministic discovery: a "choose" for one magic address, a plain find otherwise.
      if (input.includes('choose')) {
        return {
          kind: 'choose',
          candidates: [
            { url: 'https://example.com/atom.xml', title: 'Example (Atom)' },
            { url: 'https://example.com/rss.xml', title: null },
          ],
        };
      }
      if (input.includes('fail')) {
        throw { kind: 'notFound', message: `No Feed found at ${input} — is the site up?` };
      }
      return {
        kind: 'found',
        url: `https://${input.replace(/^https?:\/\//, '')}/feed.xml`,
        title: `Feed for ${input}`,
        siteUrl: `https://${input.replace(/^https?:\/\//, '')}`,
      };
    },
    add_feed: (args) => {
      const existing = feeds.find((f) => f.siteUrl === args.siteUrl);
      if (existing) return { kind: 'exists', feedId: existing.id };
      const feed = {
        id: nextFeedId++,
        title: args.title,
        siteUrl: args.siteUrl,
        folderId: args.folderId,
        lastError: null,
        lastSuccessAt: null,
        favicon: null,
      };
      feeds.push(feed);
      return { kind: 'added', feedId: feed.id };
    },
    suggest_feeds: () => [],

    rename_feed: (args) => {
      const feed = feedById(args.id);
      if (feed) feed.title = args.title;
      return null;
    },
    rename_folder: (args) => {
      const folder = folders.find((f) => f.id === args.id);
      if (folder) folder.name = args.name;
      return null;
    },
    move_feed: (args) => {
      const feed = feedById(args.id);
      if (feed) feed.folderId = args.folderId;
      return null;
    },
    move_feeds_to_folder: (args) => {
      for (const id of args.feedIds) {
        const feed = feedById(id);
        if (feed) feed.folderId = args.folderId;
      }
      return null;
    },
    delete_folder: (args) => {
      const index = folders.findIndex((f) => f.id === args.id);
      if (index === -1) return null;
      if (args.unsubscribeFeeds) {
        const ids = feeds.filter((f) => f.folderId === args.id).map((f) => f.id);
        for (let i = feeds.length - 1; i >= 0; i--) if (ids.includes(feeds[i].id)) feeds.splice(i, 1);
        for (let i = articles.length - 1; i >= 0; i--) if (ids.includes(articles[i].feedId)) articles.splice(i, 1);
      } else {
        for (const feed of feeds) if (feed.folderId === args.id) feed.folderId = null;
      }
      folders.splice(index, 1);
      return null;
    },
    unsubscribe: (args) => {
      const index = feeds.findIndex((f) => f.id === args.id);
      if (index !== -1) feeds.splice(index, 1);
      for (let i = articles.length - 1; i >= 0; i--) if (articles[i].feedId === args.id) articles.splice(i, 1);
      return null;
    },
    unsubscribe_feeds: (args) => {
      for (const id of args.ids) commands.unsubscribe({ id });
      return args.ids.length;
    },

    feed_health: () =>
      feeds.map((feed) => ({
        id: feed.id,
        title: feed.title,
        url: `https://example.com/feed/${feed.id}.xml`,
        folderId: feed.folderId,
        folderName: (folders.find((f) => f.id === feed.folderId) || {}).name ?? null,
        lastSuccessAt: feed.lastSuccessAt,
        newestArticleDate: Math.max(...articles.filter((a) => a.feedId === feed.id).map((a) => a.articleDate), 0) || null,
        articleCount: articles.filter((a) => a.feedId === feed.id).length,
        starredCount: articles.filter((a) => a.feedId === feed.id && a.isStarred).length,
        isBroken: feed.lastError !== null,
        lastError: feed.lastError,
        siteUrl: feed.siteUrl,
        unread: articles.filter((a) => a.feedId === feed.id && !a.isRead).length,
        favicon: feed.favicon,
      })),
    duplicate_feeds: () => [],
    empty_folders: () =>
      folders
        .filter((folder) => !feeds.some((f) => f.folderId === folder.id))
        .map((folder, position) => ({ id: folder.id, name: folder.name, position })),
    remove_empty_folders: () => [],
    restore_folders: () => null,
    apply_folder_moves: () => ({ createdFolderIds: [], moved: [] }),
    undo_folder_moves: () => null,

    import_opml: () => ({ added: 0, skipped: 0, foldersCreated: 0 }),
    export_opml: () => null,
    export_library: () => null,

    open_external: () => null,
    save_to_ferrico: () => ({ id: 'mock-bookmark', createdAt: NOW }),
    starred_ferrico_status: () => ({ total: 0, notSaved: 0 }),
    export_starred_to_ferrico: () => ({ total: 0, saved: 0, skipped: 0, failed: 0 }),
    check_for_updates: () => ({ kind: 'upToDate', current: '0.9.0' }),

    // Tauri's own plugin commands.
    'plugin:app|version': () => '0.9.0',
    'plugin:app|name': () => 'feedrico',
    'plugin:app|tauri_version': () => '2.0.0',
    'plugin:app|identifier': () => 'com.feedrico.app',
    'plugin:dialog|open': () => null, // no file chosen: the caller treats null as "cancelled"
    'plugin:dialog|save': () => null,
    'plugin:dialog|message': () => null,
    'plugin:path|join': (args) => (args.paths || []).join('/'),
    'plugin:event|listen': (args) => {
      const eventId = nextEventId++;
      const list = listeners.get(args.event) || [];
      list.push({ callbackId: args.handler, eventId });
      listeners.set(args.event, list);
      return eventId;
    },
    'plugin:event|unlisten': (args) => {
      const list = listeners.get(args.event) || [];
      listeners.set(args.event, list.filter((l) => l.eventId !== args.eventId));
      return null;
    },
    'plugin:event|emit': () => null,
    'plugin:event|emit_to': () => null,
  };

  window.__TAURI_INTERNALS__ = {
    invoke: (cmd, args = {}) => {
      const handler = commands[cmd];
      // Unknown commands resolve to null rather than throwing: the app reports command failures
      // as toasts, and a missing mock must not crash the page under test.
      if (!handler) return Promise.resolve(null);
      try {
        return Promise.resolve(handler(args));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    transformCallback: (callback, once = false) => {
      const id = nextCallbackId++;
      callbacks.set(id, once ? (...a) => { callbacks.delete(id); callback(...a); } : callback);
      return id;
    },
    unregisterCallback: (id) => {
      callbacks.delete(id);
    },
    convertFileSrc: () => PIXEL,
  };

  // The event plugin keeps its own registry for unlisten(); the app only reaches it through the
  // unlisten function that `listen()` returns.
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => {},
  };

  // Realism flag some Tauri helpers read.
  window.isTauri = true;

  // A hook for specification custom actions to simulate backend events (a background refresh,
  // media caching, pruning) without waiting for the real shell. Reloading the page re-runs this
  // script and restores the initial Library, so no explicit reset is needed.
  window.__feedricoMock = { emit };
})();
