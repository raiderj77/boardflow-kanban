// Board model, parser, and serializer for Kanban board Markdown files.
//
// Clean-room implementation written from the publicly documented board
// format (the same format the archived Kanban plugin reads and writes):
//
//   ---
//
//   kanban-plugin: board
//
//   ---
//
//   ## List name
//   - [ ] A card
//   - [x] A finished card @{2026-01-15}
//
//   ## Done (3)
//   **Complete**
//   - [x] Shipped
//
//
//   ***
//
//   ## Archive
//   - [ ] An archived card
//
//
//   %% kanban:settings
//   ```
//   {"kanban-plugin":"board","list-collapse":[false,false]}
//   ```
//   %%
//
// Format rules implemented here, all from public documentation and from
// board files in the wild:
// - The frontmatter key `kanban-plugin: board` marks a file as a board.
// - Lists are level-2 headings. A trailing "(N)" on a heading is the
//   list's card limit, not part of its name.
// - Cards are checkbox list items. Indented lines that follow a card are
//   the card's body (descriptions, sub-items) and are kept verbatim.
// - A `**Complete**` line directly under a heading marks a "complete"
//   list (checking a card there is the finished state).
// - Cards may carry @{YYYY-MM-DD} or @[[YYYY-MM-DD]] dates, #tags,
//   [[links]], Dataview-style [field:: value] pairs, and a trailing
//   ^block-id. All of that lives in the card text and is preserved as-is;
//   the helpers below only read it for display.
// - Archived cards live after a `***` rule under a `## Archive` heading.
// - Board settings live in a trailing %% kanban:settings %% comment
//   block holding one JSON object in a fenced block. Unknown keys are
//   preserved untouched.
// - Headings and list items inside fenced code blocks are content, not
//   structure.
//
// Fidelity contract: parsing and re-serializing never loses content,
// order, settings, or metadata. Whitespace between sections is
// normalized to this module's canonical spacing on save (blank line
// after the frontmatter, two blank lines between sections), the same
// bargain every tool that rewrites these files makes.

export interface BoardCard {
  checked: boolean;
  /** First line of the card, without the "- [ ] " prefix. */
  text: string;
  /** Indented continuation lines, verbatim, in order. */
  body: string[];
}

export type ListItem =
  | { kind: "card"; card: BoardCard }
  | { kind: "raw"; lines: string[] };

export interface BoardList {
  /** Display name, with any "(N)" limit suffix removed. */
  name: string;
  /** Card limit from a trailing "(N)" in the heading. 0 means no limit. */
  maxCards: number;
  /** True when the list carries the **Complete** marker line. */
  complete: boolean;
  items: ListItem[];
}

export interface Board {
  /** Raw frontmatter block including both --- fences, no trailing newline. Empty string when absent. */
  frontmatter: string;
  /** Non-structural lines between the frontmatter and the first list, verbatim. */
  preamble: string[];
  lists: BoardList[];
  /** Items of the archive section, or null when the file has none. */
  archive: ListItem[] | null;
  /** Parsed settings object, or null when absent or unparsable. */
  settings: Record<string, unknown> | null;
  /** Raw settings block when present. Kept so an unparsable block survives untouched. */
  settingsRaw: string | null;
  /** Content after the settings block, preserved verbatim. */
  tail: string;
}

const CARD_RE = /^- \[([ xX])\] ?(.*)$/;
const CARD_INDENTED_RE = /^\s{1,3}- \[([ xX])\] ?(.*)$/;
const HEADING_RE = /^##\s+(.*)$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const SETTINGS_START = "%% kanban:settings";
const ARCHIVE_RULE_RE = /^\s*(\*\*\*|___)\s*$/;

/** Split a lane heading into its display name and card limit. */
export function parseLaneTitle(title: string): { name: string; maxCards: number } {
  const m = /^(.*?)\s*\((\d+)\)$/.exec(title.trim());
  if (m) return { name: m[1], maxCards: parseInt(m[2], 10) };
  return { name: title.trim(), maxCards: 0 };
}

export function laneTitle(list: BoardList): string {
  return list.maxCards > 0 ? `${list.name} (${list.maxCards})` : list.name;
}

/** True when the source is a Kanban board file (frontmatter marker present). */
export function isBoardContent(source: string): boolean {
  const fm = extractFrontmatter(source.split(/\r?\n/));
  if (!fm) return false;
  return /^\s*kanban-plugin:\s*"?board"?\s*$/m.test(fm.text);
}

interface FrontmatterResult {
  /** The raw block, fences included, joined with \n, no trailing newline. */
  text: string;
  /** Index of the first line after the closing fence. */
  next: number;
}

function extractFrontmatter(lines: string[]): FrontmatterResult | null {
  if (lines.length < 2 || lines[0].trim() !== "---") return null;
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === "---" || t === "...") {
      return { text: lines.slice(0, i + 1).join("\n"), next: i + 1 };
    }
  }
  return null;
}

function cardFromMatch(m: RegExpExecArray): BoardCard {
  return { checked: m[1].toLowerCase() === "x", text: m[2], body: [] };
}

function pushRaw(items: ListItem[], line: string): void {
  const last = items[items.length - 1];
  if (last && last.kind === "raw") last.lines.push(line);
  else items.push({ kind: "raw", lines: [line] });
}

export function parseBoard(source: string): Board {
  const lines = source.split(/\r?\n/);
  const board: Board = {
    frontmatter: "",
    preamble: [],
    lists: [],
    archive: null,
    settings: null,
    settingsRaw: null,
    tail: "",
  };

  let i = 0;
  const fm = extractFrontmatter(lines);
  if (fm) {
    board.frontmatter = fm.text;
    i = fm.next;
  }

  let currentList: BoardList | null = null;
  let inArchive = false;
  let currentCard: BoardCard | null = null;
  let rawRunOpen = false; // a raw run in the preamble (no list yet)
  let fence: { ch: string; len: number } | null = null;

  const currentItems = (): ListItem[] | null =>
    inArchive ? board.archive : currentList ? currentList.items : null;

  const addRaw = (line: string) => {
    const items = currentItems();
    if (items) pushRaw(items, line);
    else if (rawRunOpen || board.preamble.length) board.preamble.push(line);
    else board.preamble.push(line);
  };

  for (; i < lines.length; i++) {
    const line = lines[i];

    // Settings block: capture wholesale until the closing %%.
    if (!fence && line.trim() === SETTINGS_START) {
      const block: string[] = [line];
      i++;
      for (; i < lines.length; i++) {
        block.push(lines[i]);
        if (lines[i].trim() === "%%") break;
      }
      board.settingsRaw = block.join("\n");
      board.settings = parseSettingsJson(block);
      // Anything after the settings block is tail content.
      const rest = lines.slice(i + 1);
      while (rest.length && rest[0].trim() === "") rest.shift();
      while (rest.length && rest[rest.length - 1].trim() === "") rest.pop();
      board.tail = rest.join("\n");
      break;
    }

    // Fence tracking: structure inside fenced code is content.
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = { ch: marker[0], len: marker.length };
      else if (marker[0] === fence.ch && marker.length >= fence.len) fence = null;
      if (currentCard) currentCard.body.push(line);
      else addRaw(line);
      continue;
    }
    if (fence) {
      if (currentCard) currentCard.body.push(line);
      else addRaw(line);
      continue;
    }

    // Archive separator.
    if (ARCHIVE_RULE_RE.test(line)) {
      inArchive = true;
      if (!board.archive) board.archive = [];
      currentCard = null;
      rawRunOpen = false;
      continue;
    }

    // Headings.
    const heading = HEADING_RE.exec(line);
    if (heading) {
      currentCard = null;
      rawRunOpen = false;
      if (inArchive) {
        // The ## Archive heading is structural; anything else is kept.
        if (heading[1].trim().toLowerCase() !== "archive") addRaw(line);
        continue;
      }
      const { name, maxCards } = parseLaneTitle(heading[1]);
      currentList = { name, maxCards, complete: false, items: [] };
      board.lists.push(currentList);
      continue;
    }

    // Complete marker, only before any card in the list.
    if (
      !inArchive &&
      currentList &&
      !currentList.complete &&
      line.trim() === "**Complete**" &&
      !currentList.items.some((it) => it.kind === "card")
    ) {
      currentList.complete = true;
      continue;
    }

    // Cards at column 0.
    const cardMatch = CARD_RE.exec(line);
    if (cardMatch && (currentList || inArchive)) {
      const card = cardFromMatch(cardMatch);
      const items = currentItems();
      if (items) items.push({ kind: "card", card });
      currentCard = card;
      rawRunOpen = false;
      continue;
    }

    // Blank lines end cards and raw runs; spacing is regenerated on save.
    if (line.trim() === "") {
      currentCard = null;
      rawRunOpen = false;
      continue;
    }

    // Indented lines belong to the current card's body.
    if (/^\s/.test(line) && currentCard) {
      currentCard.body.push(line);
      continue;
    }

    // Sloppily indented card where a new card may start.
    if (!currentCard && (currentList || inArchive)) {
      const ind = CARD_INDENTED_RE.exec(line);
      if (ind) {
        const card = cardFromMatch(ind);
        const items = currentItems();
        if (items) items.push({ kind: "card", card });
        currentCard = card;
        continue;
      }
    }

    // Anything else is preserved raw content.
    if (!currentList && !inArchive) rawRunOpen = true;
    addRaw(line);
    currentCard = null;
  }

  return board;
}

function parseSettingsJson(block: string[]): Record<string, unknown> | null {
  let inFence = false;
  const jsonLines: string[] = [];
  for (const line of block) {
    if (FENCE_RE.test(line)) {
      if (inFence) break;
      inFence = true;
      continue;
    }
    if (inFence) jsonLines.push(line);
  }
  if (!jsonLines.length) return null;
  try {
    const parsed: unknown = JSON.parse(jsonLines.join("\n"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through: the raw block is preserved by the caller.
  }
  return null;
}

function cardLines(card: BoardCard): string[] {
  const head = `- [${card.checked ? "x" : " "}]${card.text ? " " + card.text : ""}`;
  return [head, ...card.body];
}

function itemsLines(items: ListItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind === "card") out.push(...cardLines(item.card));
    else out.push(...item.lines);
  }
  return out;
}

/** Align a list-collapse array with the current lists, as the format expects. */
function alignedSettings(board: Board): Record<string, unknown> | null {
  if (!board.settings) return null;
  const settings = { ...board.settings };
  const collapse = settings["list-collapse"];
  if (Array.isArray(collapse)) {
    settings["list-collapse"] = board.lists.map((_, idx) =>
      typeof collapse[idx] === "boolean" ? (collapse[idx] as boolean) : false,
    );
  }
  return settings;
}

export function serializeBoard(board: Board): string {
  const out: string[] = [];
  if (board.frontmatter) {
    out.push(...board.frontmatter.split("\n"));
    out.push("");
  }
  if (board.preamble.length) {
    out.push(...board.preamble);
    out.push("");
  }
  for (const list of board.lists) {
    out.push(`## ${laneTitle(list)}`);
    if (list.complete) out.push("**Complete**");
    out.push(...itemsLines(list.items));
    out.push("", "");
  }
  if (board.archive) {
    out.push("***");
    out.push("");
    out.push("## Archive");
    out.push(...itemsLines(board.archive));
    out.push("", "");
  }
  const settings = alignedSettings(board);
  if (settings) {
    out.push(SETTINGS_START);
    out.push("```");
    out.push(JSON.stringify(settings));
    out.push("```");
    out.push("%%");
  } else if (board.settingsRaw) {
    out.push(...board.settingsRaw.split("\n"));
  }
  if (board.tail && board.tail.trim()) {
    out.push("");
    out.push(...board.tail.split("\n"));
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

/** The canonical empty-board file a new board starts from. */
export function createBoardContent(
  listNames: string[] = ["Backlog", "In progress", "Done"],
): string {
  const board: Board = {
    frontmatter: "---\n\nkanban-plugin: board\n\n---",
    preamble: [],
    lists: listNames.map((title) => {
      const { name, maxCards } = parseLaneTitle(title);
      return { name, maxCards, complete: false, items: [] };
    }),
    archive: null,
    settings: {
      "kanban-plugin": "board",
      "list-collapse": listNames.map(() => false),
    },
    settingsRaw: null,
    tail: "",
  };
  return serializeBoard(board);
}

// ---------------------------------------------------------------------------
// Edit operations. Indices address items inside a list's items array (or the
// archive array), which is how the view tracks what it rendered.
// ---------------------------------------------------------------------------

export function cardsOf(items: ListItem[]): BoardCard[] {
  const cards: BoardCard[] = [];
  for (const item of items) if (item.kind === "card") cards.push(item.card);
  return cards;
}

function listAt(board: Board, listIndex: number): BoardList {
  const list = board.lists[listIndex];
  if (!list) throw new Error(`No list at index ${listIndex}`);
  return list;
}

export function addCard(
  board: Board,
  listIndex: number,
  text: string,
  opts: { checked?: boolean; body?: string[] } = {},
): BoardCard {
  const card: BoardCard = {
    checked: opts.checked ?? false,
    text,
    body: opts.body ?? [],
  };
  listAt(board, listIndex).items.push({ kind: "card", card });
  return card;
}

export function cardAt(
  board: Board,
  listIndex: number,
  itemIndex: number,
): BoardCard | null {
  const item = listAt(board, listIndex).items[itemIndex];
  return item && item.kind === "card" ? item.card : null;
}

export function editCardText(
  board: Board,
  listIndex: number,
  itemIndex: number,
  text: string,
): boolean {
  const card = cardAt(board, listIndex, itemIndex);
  if (!card) return false;
  card.text = text;
  return true;
}

export function toggleCard(
  board: Board,
  listIndex: number,
  itemIndex: number,
): boolean {
  const card = cardAt(board, listIndex, itemIndex);
  if (!card) return false;
  card.checked = !card.checked;
  return true;
}

export function deleteCard(
  board: Board,
  listIndex: number,
  itemIndex: number,
): BoardCard | null {
  const list = listAt(board, listIndex);
  const item = list.items[itemIndex];
  if (!item || item.kind !== "card") return null;
  list.items.splice(itemIndex, 1);
  return item.card;
}

/**
 * Move a card. targetItemIndex is an index into the target list's items
 * array; the card is inserted before the item currently there, or appended
 * when the index is at or past the end.
 */
export function moveCard(
  board: Board,
  fromList: number,
  fromItem: number,
  toList: number,
  targetItemIndex: number,
): boolean {
  const source = listAt(board, fromList);
  const item = source.items[fromItem];
  if (!item || item.kind !== "card") return false;
  source.items.splice(fromItem, 1);
  const target = listAt(board, toList);
  let idx = Math.max(0, Math.min(targetItemIndex, target.items.length));
  target.items.splice(idx, 0, item);
  return true;
}

export function archiveCard(
  board: Board,
  listIndex: number,
  itemIndex: number,
): boolean {
  const card = deleteCard(board, listIndex, itemIndex);
  if (!card) return false;
  if (!board.archive) board.archive = [];
  board.archive.push({ kind: "card", card });
  return true;
}

export function addList(board: Board, title: string): BoardList {
  const { name, maxCards } = parseLaneTitle(title);
  const list: BoardList = { name, maxCards, complete: false, items: [] };
  board.lists.push(list);
  return list;
}

export function renameList(board: Board, listIndex: number, title: string): void {
  const list = listAt(board, listIndex);
  const { name, maxCards } = parseLaneTitle(title);
  list.name = name;
  list.maxCards = maxCards;
}

export function deleteList(board: Board, listIndex: number): BoardList | null {
  if (!board.lists[listIndex]) return null;
  return board.lists.splice(listIndex, 1)[0];
}

// ---------------------------------------------------------------------------
// Card metadata helpers (display only; the text itself is never rewritten).
// ---------------------------------------------------------------------------

export function cardDate(text: string): string | null {
  const plain = /@\{(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2})?\}/.exec(text);
  if (plain) return plain[1];
  const linked = /@\[\[(\d{4}-\d{2}-\d{2})\]\]/.exec(text);
  return linked ? linked[1] : null;
}

export function cardTags(text: string): string[] {
  const cleaned = text.replace(/\[\[[^\]]*\]\]/g, " ").replace(/`[^`]*`/g, " ");
  const tags: string[] = [];
  const re = /(?:^|\s)#([A-Za-z0-9_/-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) tags.push(m[1]);
  return tags;
}

export function cardLinks(text: string): string[] {
  const links: string[] = [];
  const re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) links.push(m[1]);
  return links;
}

export function cardBlockId(text: string): string | null {
  const m = /\s\^([A-Za-z0-9-]+)\s*$/.exec(text);
  return m ? m[1] : null;
}
