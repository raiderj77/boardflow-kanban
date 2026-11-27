# Boardflow Kanban

A maintained Kanban board plugin for Obsidian that opens your existing
Kanban board files exactly as they are. No migration, no conversion, no
new file format: if you have boards built with the original Kanban
plugin (unmaintained since 2023, its repository now sits in a community
archive asking for new maintainers), Boardflow reads the same Markdown
files and writes the same format back.

Your boards stay plain Markdown in your vault. There is no account, no
sync service, and no telemetry. Everything the plugin knows lives in
the board file itself.

## Compatibility promise

Boardflow implements the publicly documented board format:

- `kanban-plugin: board` in the frontmatter marks a board file.
- Lists are `##` headings; a trailing `(N)` on a heading is that
  list's card limit.
- Cards are `- [ ]` checklist items. Indented lines under a card are
  the card's details and are kept verbatim, including nested items and
  fenced code blocks.
- Card dates (`@{2026-01-15}` or `@[[2026-01-15]]`), `#tags`,
  `[[links]]`, Dataview-style `[field:: value]` pairs, and trailing
  `^block-ids` all stay in the card text, untouched.
- A `**Complete**` line marks a list as the finished state.
- Archived cards live after a `***` rule under `## Archive`.
- Board settings live in the trailing `%% kanban:settings %%` block.
  Settings Boardflow does not know about are preserved, never dropped.

Parsing and re-saving a board never loses content, order, settings, or
metadata. Like every tool that edits these files, Boardflow normalizes
the blank lines between sections to a consistent spacing when it
saves.

## What works today

- Board view for any board file, with columns and cards rendered from
  the file, Markdown formatting, links, and date chips included.
- Add, edit, delete, check off, and archive cards. Drag cards between
  and within lists, or move them from the card editor.
- Add and rename lists (rename understands the `(N)` limit suffix);
  delete empty lists.
- Create a new board from the command palette, and open any board
  from the file menu. Board files open as boards automatically; the
  board header has an "Open as markdown" escape hatch.
- Edits made in the Markdown view show up in the board, and board
  edits write straight back to the same file.

## Not in this first build

- Bases integration. The Obsidian API in our dependency set does
  expose custom Bases views, and the integration point is prepared
  and documented in `bases.ts`. It is a separate shape (notes grouped
  by a property, not cards inside one file), so it ships as its own
  step rather than a bolt-on.
- Card detail editing covers the card's first line; indented detail
  lines are shown read-only and always preserved.
- Collapsed-list rendering: collapse state in board settings is
  preserved, not yet honored visually.

## Install (manual, for now)

Copy `main.js`, `manifest.json`, and `styles.css` into
`<your vault>/.obsidian/plugins/boardflow-kanban/`, then enable
Boardflow Kanban under Settings, Community plugins.

## Development

- `npm test` runs the headless format test suite (fixtures in
  `fixtures/`, parser and edit operations in `board.ts`).
- `npm run build` type-checks, bundles, and produces
  `release/boardflow-kanban.zip`.
