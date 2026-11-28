import { App, Modal, Setting } from "obsidian";
import type { BoardCard } from "./board";

/** Single-line prompt used for list names and board names. */
export class TextPromptModal extends Modal {
  private value: string;
  private submitted = false;

  constructor(
    app: App,
    private title: string,
    initial: string,
    private submitLabel: string,
    private onSubmit: (value: string) => void,
  ) {
    super(app);
    this.value = initial;
  }

  onOpen(): void {
    this.titleEl.setText(this.title);
    let input: HTMLInputElement;
    new Setting(this.contentEl)
      .addText((text) => {
        input = text.inputEl;
        text.setValue(this.value).onChange((v) => (this.value = v));
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.submit();
          }
        });
      })
      .addButton((btn) =>
        btn
          .setButtonText(this.submitLabel)
          .setCta()
          .onClick(() => this.submit()),
      );
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  private submit(): void {
    const value = this.value.trim();
    if (!value) return;
    this.submitted = true;
    this.close();
    this.onSubmit(value);
  }

  onClose(): void {
    this.contentEl.empty();
    void this.submitted;
  }
}

export interface CardEditResult {
  action: "save" | "archive" | "delete";
  text: string;
  targetList: number;
}

/**
 * Edit one card: its text (the first line; indented body lines are kept
 * as-is and shown read-only), plus move, archive, and delete actions.
 */
export class CardEditModal extends Modal {
  private text: string;
  private targetList: number;
  private result: CardEditResult | null = null;

  constructor(
    app: App,
    private card: BoardCard,
    private listNames: string[],
    currentList: number,
    private onDone: (result: CardEditResult) => void,
  ) {
    super(app);
    this.text = card.text;
    this.targetList = currentList;
  }

  onOpen(): void {
    this.titleEl.setText("Edit card");
    const { contentEl } = this;

    new Setting(contentEl).setName("Card text").addTextArea((area) => {
      area
        .setValue(this.text)
        .onChange((v) => (this.text = v.replace(/\n/g, " ")));
      area.inputEl.rows = 3;
      area.inputEl.addClass("boardflow-edit-textarea");
    });

    if (this.card.body.length) {
      contentEl.createEl("p", {
        cls: "boardflow-edit-body-label",
        text: "Details stored under this card in the file (kept as-is):",
      });
      const pre = contentEl.createEl("pre", { cls: "boardflow-edit-body" });
      pre.setText(
        this.card.body.map((l) => l.replace(/^\t/, "")).join("\n"),
      );
    }

    new Setting(contentEl).setName("List").addDropdown((drop) => {
      this.listNames.forEach((name, idx) =>
        drop.addOption(String(idx), name),
      );
      drop.setValue(String(this.targetList)).onChange((v) => {
        this.targetList = parseInt(v, 10);
      });
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText("Save")
          .setCta()
          .onClick(() => this.finish("save")),
      )
      .addButton((btn) =>
        btn.setButtonText("Archive card").onClick(() => this.finish("archive")),
      )
      .addButton((btn) =>
        btn
          .setButtonText("Delete card")
          .setWarning()
          .onClick(() => this.finish("delete")),
      );
  }

  private finish(action: CardEditResult["action"]): void {
    this.result = {
      action,
      text: this.text.trim(),
      targetList: this.targetList,
    };
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.result) this.onDone(this.result);
  }
}
