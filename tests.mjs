import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";

const load = async (name) => {
  const bundle = await build({
    entryPoints: [name + ".ts"],
    bundle: true,
    format: "esm",
    write: false,
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
};

const B = await load("board");
const fixture = (name) => fs.readFileSync("fixtures/" + name, "utf8");
const projection = (b) => ({
  lists: b.lists,
  archive: b.archive,
  settings: b.settings,
  tail: b.tail,
});

for (const name of ["simple.md", "metadata.md", "archive.md", "empty-lists.md"]) {
  test(`canonical fixture ${name} round-trips byte for byte`, () => {
    const src = fixture(name);
    assert.equal(B.serializeBoard(B.parseBoard(src)), src);
  });
}

test("messy fixture keeps its content and stabilizes", () => {
  const src = fixture("messy.md");
  const once = B.parseBoard(src);
  assert.deepEqual(
    once.lists.map((l) => l.name),
    ["Backlog", "Doing"],
  );
  assert.equal(once.lists[1].maxCards, 2);
  const raw = once.lists[0].items.find((it) => it.kind === "raw");
  assert.ok(raw && raw.lines[0].includes("stray paragraph"));
  const serialized = B.serializeBoard(once);
  const twice = B.parseBoard(serialized);
  // Everything matches except list-collapse, which the serializer realigns
  // to the number of lists (keeping known values) as the format expects.
  assert.deepEqual(
    { ...projection(twice), settings: once.settings },
    projection(once),
  );
  assert.equal(B.serializeBoard(twice), serialized);
  assert.deepEqual(twice.settings["list-collapse"], [true, false]);
});

test("board detection reads the frontmatter marker", () => {
  assert.equal(B.isBoardContent(fixture("simple.md")), true);
  assert.equal(B.isBoardContent(fixture("messy.md")), true);
  assert.equal(B.isBoardContent("# Just a note\n\n- [ ] not a board\n"), false);
  assert.equal(
    B.isBoardContent("---\nkanban-plugin: table\n---\n\n## A\n"),
    false,
  );
  assert.equal(B.isBoardContent(""), false);
});

test("metadata helpers read dates, tags, links, limits, and block ids", () => {
  const b = B.parseBoard(fixture("metadata.md"));
  assert.equal(b.lists.length, 3);
  const cards = B.cardsOf(b.lists[0].items);
  assert.equal(cards.length, 5);
  assert.equal(B.cardDate(cards[0].text), "2026-12-01");
  assert.deepEqual(B.cardTags(cards[0].text), ["marketing"]);
  assert.deepEqual(B.cardLinks(cards[1].text), [
    "Specs/Launch checklist",
    "Budget",
  ]);
  assert.equal(B.cardDate(cards[3].text), "2026-12-24");
  assert.equal(B.cardBlockId(cards[4].text), "launch-card");
  assert.equal(b.lists[1].maxCards, 2);
  assert.equal(b.lists[2].complete, true);
  // The fenced block inside the multi-line card is body, not structure.
  const multi = cards[2];
  assert.equal(multi.body.length, 6);
  assert.ok(multi.body.some((l) => l.includes("## Not a heading")));
});

test("archive section and unknown settings survive a round trip", () => {
  const b = B.parseBoard(fixture("archive.md"));
  assert.ok(b.archive);
  assert.equal(B.cardsOf(b.archive).length, 2);
  assert.equal(b.settings["my-custom-key"], "keep me");
  assert.equal(b.settings["lane-width"], 272);
  const out = B.serializeBoard(b);
  assert.ok(out.includes('"my-custom-key":"keep me"'));
  assert.ok(out.includes("## Archive"));
});

test("empty and complete-only lists parse cleanly", () => {
  const b = B.parseBoard(fixture("empty-lists.md"));
  assert.equal(b.lists.length, 3);
  assert.equal(B.cardsOf(b.lists[0].items).length, 0);
  assert.equal(b.lists[1].complete, true);
  assert.equal(B.cardsOf(b.lists[1].items).length, 0);
});

test("edit operations mutate the model and stay serializable", () => {
  const b = B.parseBoard(fixture("simple.md"));
  // Add a card to Backlog (list 0), which has 3 cards.
  const added = B.addCard(b, 0, "New card @{2027-01-05}");
  assert.equal(B.cardsOf(b.lists[0].items).length, 4);
  assert.equal(B.cardDate(added.text), "2027-01-05");
  // Toggle the first card.
  assert.equal(B.toggleCard(b, 0, 0), true);
  assert.equal(B.cardAt(b, 0, 0).checked, true);
  // Edit text.
  assert.equal(B.editCardText(b, 0, 0, "Edited text"), true);
  assert.equal(B.cardAt(b, 0, 0).text, "Edited text");
  // Move the added card (item index 3) to Done (list 2) at the top.
  assert.equal(B.moveCard(b, 0, 3, 2, 0), true);
  assert.equal(B.cardsOf(b.lists[0].items).length, 3);
  assert.equal(B.cardAt(b, 2, 0).text, "New card @{2027-01-05}");
  // Archive a card from In progress (list 1).
  assert.equal(B.archiveCard(b, 1, 0), true);
  assert.equal(B.cardsOf(b.lists[1].items).length, 0);
  assert.equal(B.cardsOf(b.archive).length, 1);
  // Delete a card from Done.
  const removed = B.deleteCard(b, 2, 1);
  assert.ok(removed);
  // Add and rename a list; the (N) suffix is the limit, not the name.
  B.addList(b, "Review");
  B.renameList(b, 3, "QA (4)");
  assert.equal(b.lists[3].name, "QA");
  assert.equal(b.lists[3].maxCards, 4);
  // Delete a list.
  const gone = B.deleteList(b, 3);
  assert.equal(gone.name, "QA");
  assert.equal(b.lists.length, 3);
  // The edited board still serializes and re-parses to the same model.
  const out = B.serializeBoard(b);
  const reparsed = B.parseBoard(out);
  assert.deepEqual(projection(reparsed), projection(b));
  // list-collapse followed the lists the whole time.
  assert.equal(reparsed.settings["list-collapse"].length, 3);
});

test("editing a card keeps its body lines intact", () => {
  const b = B.parseBoard(fixture("metadata.md"));
  assert.equal(B.editCardText(b, 0, 2, "Renamed multi-line card"), true);
  const out = B.serializeBoard(b);
  const reparsed = B.parseBoard(out);
  const multi = B.cardsOf(reparsed.lists[0].items)[2];
  assert.equal(multi.text, "Renamed multi-line card");
  assert.equal(multi.body.length, 6);
});

test("a fresh board from the template is a stable board file", () => {
  const src = B.createBoardContent();
  assert.equal(B.isBoardContent(src), true);
  const b = B.parseBoard(src);
  assert.deepEqual(
    b.lists.map((l) => l.name),
    ["Backlog", "In progress", "Done"],
  );
  assert.equal(B.serializeBoard(b), src);
});
