# Changelog

All notable changes to Feedrico are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.9.0] - 2026-12-31

### Added

- Add bulk actions and move-to affordance to Library Health (#200)

## [0.8.0] - 2026-12-23

### Added

- Redesign the Library Health dialog (#191)

### Fixed

- Stop the Library Health dialog from jumping (#184)
- Make every recent Library reachable on the welcome screen (#192)
- Stop cutting Article titles and excerpts mid-line (#187)
- Update Tauri to 2.13 (#189)
- Theme destructive menu entries, checkboxes and radios (#193)
- Keep the command palette in place while typing (#183)
- Show hover and separators in dark dialogs and menus (#173)
- Keep one Feed when cleaning up duplicates (#175)
- Keep global shortcuts away from buttons and open dialogs (#182)
- Update serde_json, url and cookie for security fixes (#179)
- Show the whole reading preview and Library path in Settings (#190)
- Update ammonia to 4.2.7 (#180)
- Format numbers in the UI language, not the OS locale (#174)
- Keep Follow and Dismiss in view in Suggest Feeds (#176)
- Give every toast its own width and room for long messages (#195)
- Make the Broken Feeds confirmation calm and clearly a danger (#185)
- Keep Cancel and the address in place in Add Feed (#186)
- Always show the target Folder in Suggest Folders (#181)

## [0.7.0] - 2026-12-22

### Added

- Add Duplicate Feeds tab to Library Health dialog
- Suggest new Feeds with the Assistant, verified by autodiscovery

### Fixed

- Don't re-suggest a Feed whose stored URL spelling fails to parse

## [0.6.1] - 2026-12-12

### Fixed

- Make Suggest Feeds open, validate and report what it found
- Stop Library Health from unsubscribing Feeds by Folder id

## [0.6.0] - 2026-12-11

### Added

- Add Library Health dialog for stale feeds and empty folders
- Suggest new Feeds based on the ones you follow

### Fixed

- Never start a byline line with a separator
- Format dates in the UI language, not the OS locale

## [0.5.2] - 2026-11-29

### Fixed

- Give the list heading's count its own line under the title

## [0.5.1] - 2026-11-29

### Fixed

- Stop squeezing action buttons into each other

## [0.5.0] - 2026-11-28

### Added

- Put View actions on the View heading and widen search
- Mark all as read with Shift+A
- Give the sidebar a Library menu, Settings and Go to
- Show keys in the command palette
- Make toast actions real buttons that wait while you look
- Put Article actions at the reading column, labelled
- Offer Large density and icons-only buttons in Settings
- Store a Large density and a button labels choice
- Draw every action with one ActionButton that shows its key
- Add an action size scale and a Large density
- Export all starred Articles to Ferrico from the Starred View

### Fixed

- Only offer "New Articles · show" when the current View has one
- Don't report a dropped Ollama connection as not installed

## [0.4.0] - 2026-11-15

### Added

- Save Articles to Ferrico through its loopback API
- Show the Assistant search's date range as a removable chip
- List Codex, Gemini and Ollama like the other Assistants
- Add Codex, Gemini and fully local Ollama as Assistants
- Briefing panel and picks for the current View (#120, #121)
- Briefing of a View and Assistant picks (#120, #121)
- Assistant search trigger next to the search field
- Add AssistantAction::SearchQuery for NL search
- Natural-language search task and raw fts search
- Preview Folder suggestions with per-Feed accept, batching and undo
- Add the Folder suggestions action and the apply/undo commands
- Suggest Folders for unsorted Feeds, apply and undo
- Add Translate and Ask to the Assistant panel and Settings
- Run Translate and Ask on the open Article
- Add translate and ask prompts for the open Article
- Wire Summarize and Explain into menu, palette and panel
- Accept the ExplainTerm action and build its task
- Add the Explain-a-term prompt with capped, wrapped selection
- Run Summarize and Explain on the open Article
- Add Article input and summarize and explain prompts
- Add a read-only MCP server, feedrico-mcp
- Open a Library read-only without lock or migration
- Run Assistants only from the accepted machine-local setup
- Add the Assistant panel for results in the reader
- Keep the set-up Assistant listed when it is not found
- Set up an Assistant in Settings
- Store the Assistant setup in the app data dir
- Add assistant_run and assistant_cancel commands
- Run an Assistant task with streaming, cancel and hardening
- Pick a manual path's Assistant by file name prefix
- Detect Claude Code and Mistral Vibe on this machine
- Add the Assistant contract for epic #110

### Fixed

- Derive assistant CLI path expectations via Path::join in tests
- Satisfy clippy needless_bool on windows
- Put Brief and Picks in the View menu, not a header button
- Keep the Ask field focused while the answer runs
- Show an Ask answer once and focus the question field
- Let the View panel fill its row instead of leaving a gap
- Give detection probe reads a grace window under load
- Forget the reader selection once it is cleared
- Scope Folder suggestions to a chosen Folder, validate names at apply
- Retry the detection probe when the CLI file is busy

## [0.3.0] - 2026-11-14

### Added

- Don't download tracking pixels at fetch time
- Name known video hosts in embed cards
- Resize the panes by dragging or with the keyboard
- Thin scrollbars that follow the theme
- Text cards for Articles without a Lead Image
- One View menu for Layout and sort order
- Give Article titles two lines in the List Layout

### Fixed

- Never clip long words; show the full text of truncated names
- Keep Folder rows inside the sidebar
- Scale reader tables with the reader font size
- Keep the open Article open when changing the Layout

## [0.2.0] - 2026-11-14

### Breaking changes

- Libraries at format 4 are upgraded on open (after the library.db backup); older builds refuse them with "needs Feedrico X" and write nothing. The Carrier/Host version matrix A-E is walked in the PR.
- Library format version 3 to 4 (enclosure table gains duration_secs, kind, player_url). Older apps refuse a version-4 Library ("needs a newer Feedrico"); upgrading asks first, backs up library.db, and never touches a newer Library.

### Added

- Render the video card in the reader
- Store video metadata on the article table (migration V5)
- Extract video identity per Article and card placeholders
- Enclosure duration, kind, player URL; JSON Feed attachments
- Style MathML equations in the reader
- Allow inert MathML elements through the sanitizer
- Highlight reader code blocks locally and add a copy button
- Add code syntax colors with AA-checked contrast pairs
- Keep language-* classes on pre/code through the sanitizer
- Redesign the reader around images
- Add media backdrop, viewer background and two layers
- List each release in the .deb's AppStream metadata
- Show the installed version and update status in Settings

### Fixed

- Stop feed align attributes from floating reader images
- Open attachments in the browser when clicked
- Ship AppStream metadata and valid icon sizes in the .deb

## [0.1.0] - 2026-11-13

### Added

The first release of Feedrico: a fast, local-only desktop RSS reader. No account, no backend,
no sync service, no telemetry. Your Feeds, Articles, Read and Starred state, cached content and
settings all live in one portable **Library** folder.

**Getting started**

- Import your OPML file from the welcome screen, or add a Feed by its site or feed URL
  (Feedrico finds the feed for you).
- Export your subscriptions as OPML at any time.

**Reading**

- Four Layouts per View: List, Cards, Magazine and Gallery, with Lead Images and a slide-over
  reader.
- Feed favicons in the sidebar, Article lists and reader.
- Page through the open Article with Space; jump anywhere with the command palette
  (Ctrl/⌘+K).
- Search everything, or only the selected Folder or Feed.
- Feedrico remembers the last open View and the window size and position.

**Organizing**

- Folders: rename, move and delete them, and unsubscribe from Feeds.
- One place to review and clean up broken Feeds.

**Your Library**

- Back up a consistent snapshot of the Library from the sidebar footer.
- Old Articles and their cached images are pruned in the background; the image and favicon
  caches stay within a size cap.
- Settings for appearance, reader and refresh travel with the Library; optionally hide unread
  counts and start Feedrico with your system.
- Portable Mode: keep app and Library together on a USB stick (see above).

**Accessibility**

- Screen-reader landmarks, F6 to cycle panes, focus that returns where you left it, and colours
  checked against WCAG 2.2 AA.

"Check for updates" in Settings looks for newer releases on GitHub only when you click it.
