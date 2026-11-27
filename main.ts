import {
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import { createBoardContent, isBoardContent } from "./board";
import { TextPromptModal } from "./modals";
import { KanbanView, VIEW_TYPE } from "./view";

// Note: a Bases view registration is prepared in bases.ts and is
// deliberately not wired up in this build. See the note in that file.

export default class BoardflowPlugin extends Plugin {
  /** Files the user explicitly opened as Markdown this session. */
  private suppressAutoOpen = new Set<string>();

  async onload(): Promise<void> {
    this.registerView(VIEW_TYPE, (leaf) => new KanbanView(leaf, this));

    this.addCommand({
      id: "create-kanban-board",
      name: "Create new Kanban board",
      callback: () => {
        new TextPromptModal(
          this.app,
          "New Kanban board",
          "Untitled board",
          "Create board",
          (name) => void this.createBoard(name),
        ).open();
      },
    });

    this.addCommand({
      id: "open-as-kanban-board",
      name: "Open current file as Kanban board",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          this.suppressAutoOpen.delete(file.path);
          void this.openBoard(file);
        }
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        if (!this.isBoardFile(file)) return;
        menu.addItem((item) =>
          item
            .setTitle("Open as Kanban board")
            .setIcon("square-kanban")
            .onClick(() => {
              this.suppressAutoOpen.delete(file.path);
              void this.openBoard(file);
            }),
        );
      }),
    );

    // Boards open as boards: when a board file lands in a Markdown
    // view, switch that leaf to the board view, unless the user has
    // explicitly chosen Markdown for it this session.
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (!file || file.extension !== "md") return;
        if (this.suppressAutoOpen.has(file.path)) return;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || view.file?.path !== file.path) return;
        if (this.isBoardFile(file)) {
          void view.leaf.setViewState({
            type: VIEW_TYPE,
            state: { file: file.path },
            active: true,
          });
          return;
        }
        // The metadata cache can lag a beat behind file-open; fall back
        // to reading the marker from the file itself.
        void this.app.vault.cachedRead(file).then((content) => {
          if (!isBoardContent(content)) return;
          if (this.suppressAutoOpen.has(file.path)) return;
          const current =
            this.app.workspace.getActiveViewOfType(MarkdownView);
          if (current && current.file?.path === file.path) {
            void current.leaf.setViewState({
              type: VIEW_TYPE,
              state: { file: file.path },
              active: true,
            });
          }
        });
      }),
    );
  }

  private isBoardFile(file: TFile): boolean {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    return fm?.["kanban-plugin"] === "board";
  }

  async openBoard(file: TFile, leaf?: WorkspaceLeaf): Promise<void> {
    const target = leaf ?? this.app.workspace.getLeaf(false);
    await target.setViewState({
      type: VIEW_TYPE,
      state: { file: file.path },
      active: true,
    });
    this.app.workspace.revealLeaf(target);
  }

  async openAsMarkdown(file: TFile, leaf: WorkspaceLeaf): Promise<void> {
    this.suppressAutoOpen.add(file.path);
    await leaf.setViewState({
      type: "markdown",
      state: { file: file.path },
      active: true,
    });
  }

  private async createBoard(name: string): Promise<void> {
    const active = this.app.workspace.getActiveFile();
    const folder = active?.parent?.path ?? "";
    const base = name.replace(/[\\/:*?"<>|]/g, "").trim() || "Untitled board";
    let path = folder ? `${folder}/${base}.md` : `${base}.md`;
    let n = 1;
    while (this.app.vault.getAbstractFileByPath(path)) {
      n++;
      path = folder ? `${folder}/${base} ${n}.md` : `${base} ${n}.md`;
    }
    const file = await this.app.vault.create(path, createBoardContent());
    new Notice(`Boardflow: created ${file.basename}`);
    await this.openBoard(file);
  }
}
