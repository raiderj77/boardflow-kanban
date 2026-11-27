// Bases integration point. NOT wired up: main.ts does not call
// registerBasesBoardView yet. This file exists so the integration is a
// small, typed step when the product is ready for it, and so the finding
// below is recorded in code rather than in someone's memory.
//
// Finding (checked against the Obsidian API types in this project's
// dependency set, obsidian 1.14.4): the API is sufficient to register a
// custom Bases view. Plugin.registerBasesView(viewId, registration)
// exists (since API 1.10.0), BasesView is a Component subclass with a
// single abstract onDataUpdated(), and BasesViewRegistration takes a
// name, an icon, a factory, and optional configuration options. The
// class below compiles against those types today.
//
// The caveat is data shape, not API surface. A Bases view renders
// BasesEntry rows, and every entry is a note file in the vault. A
// Boardflow board's cards are lines inside one Markdown file, so an
// existing board file cannot be a Bases dataset as-is. The Bases
// product, when it comes, is the mirror image: notes carrying a status
// property, grouped into columns by that property, with drag between
// columns writing the property back to each note's frontmatter. That
// is also the shape the archived plugin never shipped, and the shape
// several newer board tools are racing on, so it is a deliberate
// follow-up rather than part of this first build.

import { BasesView, Plugin, QueryController } from "obsidian";

export const BASES_BOARD_VIEW_ID = "boardflow-kanban-bases";

class BoardflowBasesView extends BasesView {
  type = BASES_BOARD_VIEW_ID;

  constructor(
    controller: QueryController,
    private containerEl: HTMLElement,
  ) {
    super(controller);
  }

  onDataUpdated(): void {
    const { containerEl } = this;
    containerEl.empty();
    const wrap = containerEl.createDiv({ cls: "boardflow-bases" });
    // Read-only grouped columns: one column per group key, one row per
    // note. This proves the seam end to end; drag-and-drop editing of
    // the grouping property is the follow-up build.
    for (const group of this.data.groupedData) {
      const column = wrap.createDiv({ cls: "boardflow-bases-column" });
      column.createEl("h4", {
        text: group.hasKey() ? String(group.key) : "No value",
      });
      for (const entry of group.entries) {
        column.createDiv({
          cls: "boardflow-bases-card",
          text: entry.file.basename,
        });
      }
    }
  }
}

/**
 * Register the Bases board view. Deliberately not called from main.ts
 * in this build; see the note at the top of this file.
 */
export function registerBasesBoardView(plugin: Plugin): boolean {
  return plugin.registerBasesView(BASES_BOARD_VIEW_ID, {
    name: "Kanban board",
    icon: "square-kanban",
    factory: (controller, containerEl) =>
      new BoardflowBasesView(controller, containerEl),
  });
}
