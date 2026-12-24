/** The checks for the one request of part 3, notes on tools (REQ-PLANT-004). */
import assert from "node:assert/strict";

function setup(create) {
  const desk = create({ today: () => "2026-03-02" });
  for (const name of ["Drill", "Saw"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  return desk;
}
const refused = (code, act) => assert.throws(act, (error) => error?.code === code, `expected a refusal with "${code}"`);
const set = (desk, text, tool = "T1") => desk.setNote({ tool, text });
const note = (desk, tool = "T1") => desk.note({ tool });

export const NOTE_CHECKS = {
  "R11.1": (create) => {
    const desk = setup(create);
    assert.equal(note(desk), "", "a tool without a note");
    set(desk, "Needs oil");
    assert.equal(note(desk), "Needs oil");
    assert.equal(note(desk, "T2"), "", "the note is on one tool only");
    set(desk, "Oiled");
    assert.equal(note(desk), "Oiled", "a new note takes the place of the old one");
    refused("not-found", () => set(desk, "x", "T9"));
    refused("not-found", () => note(desk, "T9"));
    desk.retireTool({ tool: "T2" });
    refused("retired", () => set(desk, "x", "T2"));
    refused("retired", () => note(desk, "T2"));
  },
  "R11.2": (create) => {
    const desk = setup(create);
    set(desk, "  Needs oil  ");
    assert.equal(note(desk), "Needs oil");
    set(desk, "   ");
    assert.equal(note(desk), "", "an empty text removes the note");
  },
  "R11.3": (create) => {
    const desk = setup(create);
    set(desk, "Needs oil");
    assert.deepEqual(desk.history()[0], { action: "setNote", date: "2026-03-02" });
    const loaded = create({ today: () => "2026-03-02", saved: desk.save() });
    assert.equal(note(loaded), "Needs oil", "the note is saved with the desk");
    set(desk, "Oiled");
    assert.equal(desk.undo(), "setNote");
    assert.equal(note(desk), "Needs oil", "undo brings the earlier note back");
    assert.equal(desk.undo(), "setNote");
    assert.equal(note(desk), "", "undo removes the first note");
  },
};
