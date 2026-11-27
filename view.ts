import {
  ItemView,
  MarkdownRenderer,
  Menu,
  Notice,
  TFile,
  WorkspaceLeaf,
  ViewStateResult,
  setIcon,
} from "obsidian";
import * as B from "./board";
import { CardEditModal, TextPromptModal } from "./modals";
import type BoardflowPlugin from "./main";

export const VIEW_TYPE = "boardflow-kanban-view";

interface DragSource {
  list: number;
  item: number;
}

export class KanbanView extends ItemView {
  file: TFile | null = null;
  board: B.Board | null = null;
  private lastWritten = "";
  private queue: Promise<void> = Promise.resolve();
  private drag: DragSource | null = null;
  private addingTo: number | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    readonly plugin: BoardflowPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.file ? this.file.basename : "Kanban board";
  }

  getIcon(): string {
    return "square-kanban";
  }

  getState(): Record<string, unknown> {
    return { file: this.file?.path ?? "" };
  }

  async setState(
    state: { file?: string },
    result: ViewStateResult,
  ): Promise<void> {
    await super.setState(state, result);
    if (state?.file) {
      const f = this.app.vault.getAbstractFileByPath(state.file);
      if (f instanceof TFile && f.path !== this.file?.path) {
        this.file = f;
        await this.loadFile();
      }
    }
  }

  async onOpen(): Promise<void> {
    this.registerEvent(
      this.app.vault.on("modify", (f) => {
        if (this.file && f.path === this.file.path) {
          void this.reloadFromDisk();
        }
      }),
    );
    if (this.file) await this.loadFile();
    else this.render();
  }

  private async loadFile(): Promise<void> {
    if (!this.file) return;
    const content = await this.app.vault.read(this.file);
    this.lastWritten = content;
    this.board = B.parseBoard(content);
    this.render();
  }

  private async reloadFromDisk(): Promise<void> {
    if (!this.file) return;
    const content = await this.app.vault.read(this.file);
    if (content === this.lastWritten) return;
    this.lastWritten = content;
    this.board = B.parseBoard(content);
    this.render();
  }

  /** Serialize the model back into the same Markdown file. */
  private persist(): void {
    if (!this.file || !this.board) return;
    const content = B.serializeBoard(this.board);
    this.lastWritten = content;
    const file = this.file;
    this.queue = this.queue
      .then(() => this.app.vault.modify(file, content))
      .catch(() => {
        new Notice("Boardflow: could not save the board file.");
      });
  }

  private mutate(fn: (board: B.Board) => void): void {
    if (!this.board) return;
    fn(this.board);
    this.persist();
    this.render();
  }

  // -------------------------------------------------------------------------

  private render(): void {
    const root = this.contentEl;
    const scrolls = new Map<number, number>();
    root
      .querySelectorAll<HTMLElement>(".boardflow-cards")
      .forEach((el, idx) => scrolls.set(idx, el.scrollTop));
    root.empty();
    root.addClass("boardflow-root");

    const header = root.createDiv({ cls: "boardflow-header" });
    header.createSpan({
      cls: "boardflow-title",
      text: this.file?.basename ?? "Kanban board",
    });
    if (this.board) {
      const total = this.board.lists.reduce(
        (n, l) => n + B.cardsOf(l.items).length,
        0,
      );
      header.createSpan({
        cls: "boardflow-count",
        text: `${total} card${total === 1 ? "" : "s"}`,
      });
    }
    header.createDiv({ cls: "boardflow-spacer" });
    if (this.file) {
      const mdBtn = header.createEl("button", {
        cls: "boardflow-header-btn",
        text: "Open as markdown",
      });
      mdBtn.addEventListener("click", () => {
        if (this.file) void this.plugin.openAsMarkdown(this.file, this.leaf);
      });
    }

    if (!this.board) {
      root.createDiv({
        cls: "boardflow-empty",
        text: "Open a Kanban board file to see it here.",
      });
      return;
    }

    const boardEl = root.createDiv({ cls: "boardflow-board" });
    this.board.lists.forEach((list, li) => {
      boardEl.appendChild(this.renderList(list, li));
    });

    const addListCol = boardEl.createDiv({ cls: "boardflow-add-list" });
    const addListBtn = addListCol.createEl("button", {
      cls: "boardflow-add-list-btn",
      text: "+ Add a list",
    });
    addListBtn.addEventListener("click", () => {
      new TextPromptModal(
        this.app,
        "New list",
        "",
        "Add list",
        (name) => this.mutate((b) => B.addList(b, name)),
      ).open();
    });

    root
      .querySelectorAll<HTMLElement>(".boardflow-cards")
      .forEach((el, idx) => {
        const saved = scrolls.get(idx);
        if (saved) el.scrollTop = saved;
      });
    if (this.addingTo !== null) {
      const area = root.querySelector<HTMLTextAreaElement>(
        `.boardflow-add-editor[data-list="${this.addingTo}"] textarea`,
      );
      area?.focus();
    }
  }

  private renderList(list: B.BoardList, li: number): HTMLElement {
    const col = createDiv({ cls: "boardflow-list" });
    const cards = B.cardsOf(list.items);

    const head = col.createDiv({ cls: "boardflow-list-header" });
    const name = head.createSpan({
      cls: "boardflow-list-name",
      text: list.name,
    });
    name.title = "Rename list";
    name.addEventListener("click", () => this.promptRenameList(li));
    const count = head.createSpan({ cls: "boardflow-list-count" });
    count.setText(
      list.maxCards > 0 ? `${cards.length} / ${list.maxCards}` : `${cards.length}`,
    );
    if (list.maxCards > 0 && cards.length > list.maxCards) {
      count.addClass("is-over");
      count.title = "Over the list limit";
    }
    const menuBtn = head.createEl("button", {
      cls: "boardflow-icon-btn",
    });
    setIcon(menuBtn, "more-vertical");
    menuBtn.addEventListener("click", (e) => {
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle("Rename list")
          .setIcon("pencil")
          .onClick(() => this.promptRenameList(li)),
      );
      menu.addItem((item) =>
        item
          .setTitle("Delete list")
          .setIcon("trash-2")
          .onClick(() => {
            if (B.cardsOf(list.items).length > 0) {
              new Notice(
                "Boardflow: only empty lists can be deleted. Move or delete the cards first.",
              );
              return;
            }
            this.mutate((b) => B.deleteList(b, li));
          }),
      );
      menu.showAtMouseEvent(e);
    });

    if (list.complete) {
      col.createDiv({ cls: "boardflow-complete-chip", text: "Complete" });
    }

    const cardsEl = col.createDiv({ cls: "boardflow-cards" });
    cardsEl.dataset.list = String(li);
    this.attachDropZone(cardsEl, li, () => list.items.length);
    list.items.forEach((item, ii) => {
      if (item.kind === "card") {
        cardsEl.appendChild(this.renderCard(item.card, li, ii));
      } else {
        const raw = createDiv({ cls: "boardflow-raw" });
        raw.setText(item.lines.join("\n"));
        cardsEl.appendChild(raw);
      }
    });

    const addWrap = col.createDiv({ cls: "boardflow-add" });
    if (this.addingTo === li) {
      const editor = addWrap.createDiv({ cls: "boardflow-add-editor" });
      editor.dataset.list = String(li);
      const area = editor.createEl("textarea", {
        cls: "boardflow-add-input",
        attr: { rows: "3", placeholder: "Card text" },
      });
      const row = editor.createDiv({ cls: "boardflow-add-row" });
      const addBtn = row.createEl("button", {
        cls: "boardflow-add-confirm",
        text: "Add card",
      });
      const cancelBtn = row.createEl("button", { text: "Cancel" });
      const submit = () => {
        const text = area.value.trim();
        if (!text) return;
        this.mutate((b) => B.addCard(b, li, text));
      };
      addBtn.addEventListener("click", submit);
      area.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          submit();
        }
        if (e.key === "Escape") {
          this.addingTo = null;
          this.render();
        }
      });
      cancelBtn.addEventListener("click", () => {
        this.addingTo = null;
        this.render();
      });
    } else {
      const addBtn = addWrap.createEl("button", {
        cls: "boardflow-add-btn",
        text: "+ Add a card",
      });
      addBtn.addEventListener("click", () => {
        this.addingTo = li;
        this.render();
      });
    }
    return col;
  }

  private promptRenameList(li: number): void {
    if (!this.board) return;
    const list = this.board.lists[li];
    new TextPromptModal(
      this.app,
      "Rename list (add (N) for a card limit)",
      B.laneTitle(list),
      "Rename",
      (title) => this.mutate((b) => B.renameList(b, li, title)),
    ).open();
  }

  private renderCard(card: B.BoardCard, li: number, ii: number): HTMLElement {
    const el = createDiv({ cls: "boardflow-card" });
    el.draggable = true;
    el.dataset.list = String(li);
    el.dataset.item = String(ii);

    el.addEventListener("dragstart", (e) => {
      this.drag = { list: li, item: ii };
      e.dataTransfer?.setData("text/plain", `${li}:${ii}`);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    el.addEventListener("dragend", () => {
      this.drag = null;
      this.clearDropMarks();
    });
    el.addEventListener("dragover", (e) => {
      if (!this.drag) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      el.toggleClass("drop-before", !after);
      el.toggleClass("drop-after", after);
    });
    el.addEventListener("dragleave", () => {
      el.removeClass("drop-before", "drop-after");
    });
    el.addEventListener("drop", (e) => {
      if (!this.drag) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      this.dropOn(li, after ? ii + 1 : ii);
    });
    el.addEventListener("dblclick", () => this.openCardEditor(li, ii));

    const main = el.createDiv({ cls: "boardflow-card-main" });
    const check = main.createEl("input", {
      cls: "boardflow-check",
      attr: { type: "checkbox" },
    });
    check.checked = card.checked;
    check.addEventListener("change", () => {
      this.mutate((b) => B.toggleCard(b, li, ii));
    });

    const textEl = main.createDiv({ cls: "boardflow-card-text" });
    const display = card.text
      .replace(/@\{[^}]*\}/g, "")
      .replace(/@\[\[[^\]]*\]\]/g, "")
      .replace(/\s\^[A-Za-z0-9-]+\s*$/, "")
      .trim();
    if (this.file) {
      void MarkdownRenderer.render(
        this.app,
        display || card.text,
        textEl,
        this.file.path,
        this,
      );
    } else {
      textEl.setText(display);
    }

    const actions = main.createDiv({ cls: "boardflow-card-actions" });
    const editBtn = actions.createEl("button", { cls: "boardflow-icon-btn" });
    setIcon(editBtn, "pencil");
    editBtn.title = "Edit card";
    editBtn.addEventListener("click", () => this.openCardEditor(li, ii));
    const archiveBtn = actions.createEl("button", {
      cls: "boardflow-icon-btn",
    });
    setIcon(archiveBtn, "archive");
    archiveBtn.title = "Archive card";
    archiveBtn.addEventListener("click", () => {
      this.mutate((b) => B.archiveCard(b, li, ii));
    });
    const delBtn = actions.createEl("button", { cls: "boardflow-icon-btn" });
    setIcon(delBtn, "trash-2");
    delBtn.title = "Delete card";
    delBtn.addEventListener("click", () => {
      this.mutate((b) => B.deleteCard(b, li, ii));
    });

    if (card.body.length) {
      const bodyEl = el.createDiv({ cls: "boardflow-card-body" });
      const bodyText = card.body
        .map((l) => l.replace(/^\t/, "").replace(/^ {1,4}/, ""))
        .join("\n");
      if (this.file) {
        void MarkdownRenderer.render(
          this.app,
          bodyText,
          bodyEl,
          this.file.path,
          this,
        );
      } else {
        bodyEl.setText(bodyText);
      }
    }

    const date = B.cardDate(card.text);
    if (date) {
      const meta = el.createDiv({ cls: "boardflow-card-meta" });
      meta.createSpan({ cls: "boardflow-chip", text: date });
    }
    return el;
  }

  private attachDropZone(
    el: HTMLElement,
    li: number,
    endIndex: () => number,
  ): void {
    el.addEventListener("dragover", (e) => {
      if (this.drag) e.preventDefault();
    });
    el.addEventListener("drop", (e) => {
      if (!this.drag) return;
      e.preventDefault();
      this.dropOn(li, endIndex());
    });
  }

  private dropOn(toList: number, targetItem: number): void {
    if (!this.drag || !this.board) return;
    const { list: fromList, item: fromItem } = this.drag;
    let target = targetItem;
    if (fromList === toList && target > fromItem) target -= 1;
    this.drag = null;
    this.clearDropMarks();
    if (fromList === toList && target === fromItem) {
      this.render();
      return;
    }
    this.mutate((b) => B.moveCard(b, fromList, fromItem, toList, target));
  }

  private clearDropMarks(): void {
    this.contentEl
      .querySelectorAll(".drop-before, .drop-after")
      .forEach((el) => el.removeClass("drop-before", "drop-after"));
  }

  private openCardEditor(li: number, ii: number): void {
    if (!this.board) return;
    const card = B.cardAt(this.board, li, ii);
    if (!card) return;
    const names = this.board.lists.map((l) => l.name);
    new CardEditModal(this.app, card, names, li, (result) => {
      this.mutate((b) => {
        if (result.action === "delete") {
          B.deleteCard(b, li, ii);
          return;
        }
        if (result.action === "archive") {
          B.editCardText(b, li, ii, result.text || card.text);
          B.archiveCard(b, li, ii);
          return;
        }
        B.editCardText(b, li, ii, result.text || card.text);
        if (result.targetList !== li) {
          B.moveCard(b, li, ii, result.targetList, Number.MAX_SAFE_INTEGER);
        }
      });
    }).open();
  }
}
