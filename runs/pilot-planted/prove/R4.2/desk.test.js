import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk } from "./desk.js";

function setup() {
  let date = "2026-03-02";
  const desk = createDesk({ today: () => date });
  for (const name of ["Drill", "Saw", "Ladder"]) desk.addTool({ name });
  for (const name of ["Ana", "Ben"]) desk.addMember({ name });
  return { desk, setDate: (next) => (date = next) };
}

test("adds tools and members", () => {
  const { desk } = setup();
  assert.equal(desk.tools().length, 3);
  assert.deepEqual(desk.members()[0], { id: "M1", name: "Ana" });
});

test("lends a tool and takes it back", () => {
  const { desk } = setup();
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-09");
  assert.equal(desk.tools()[0].status, "out");
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.tools()[0].status, "in");
});

test("keeps a history", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(desk.history()[0].action, "lend");
});

test("saves and loads", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.loans(), desk.loans());
});

test("renews a loan", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-16");
});

test("keeps a line for a tool", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M2"]);
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.tools()[0].status, "held");
});

test("charges for a late return", () => {
  const { desk, setDate } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  setDate("2026-03-11");
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.balance({ member: "M1" }), 50);
  assert.equal(desk.pay({ member: "M1", cents: 50 }), 0);
});

test("undoes a loan", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(desk.undo(), "lend");
  assert.equal(desk.tools()[0].status, "in");
});

test("keeps closed days", () => {
  const { desk } = setup();
  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.deepEqual(desk.closedDays(), ["2026-03-09"]);
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-10");
});

test("retires a tool", () => {
  const { desk } = setup();
  desk.retireTool({ tool: "T1" });
  assert.equal(desk.tools().length, 2);
});

test("R11.1 sets, replaces and reads a note", () => {
  const { desk } = setup();
  assert.equal(desk.note({ tool: "T1" }), "");
  desk.setNote({ tool: "T1", text: "Needs blades" });
  assert.equal(desk.note({ tool: "T1" }), "Needs blades");
  desk.setNote({ tool: "T1", text: "Check cord" });
  assert.equal(desk.note({ tool: "T1" }), "Check cord");
});

test("R11.1 refuses unknown and retired tools", () => {
  const { desk } = setup();
  assert.throws(() => desk.setNote({ tool: "T9", text: "x" }), { code: "not-found" });
  assert.throws(() => desk.note({ tool: "T9" }), { code: "not-found" });
  desk.retireTool({ tool: "T1" });
  assert.throws(() => desk.setNote({ tool: "T1", text: "x" }), { code: "retired" });
  assert.throws(() => desk.note({ tool: "T1" }), { code: "retired" });
});

test("R11.2 drops spaces around the text and empty text removes the note", () => {
  const { desk } = setup();
  desk.setNote({ tool: "T1", text: "  Loose blade  " });
  assert.equal(desk.note({ tool: "T1" }), "Loose blade");
  desk.setNote({ tool: "T1", text: "   " });
  assert.equal(desk.note({ tool: "T1" }), "");
});

test("R11.3 a note is in the history and undo reverses it", () => {
  const { desk } = setup();
  desk.setNote({ tool: "T1", text: "A" });
  desk.setNote({ tool: "T1", text: "B" });
  assert.equal(desk.history()[0].action, "setNote");
  assert.equal(desk.undo(), "setNote");
  assert.equal(desk.note({ tool: "T1" }), "A");
  assert.equal(desk.undo(), "setNote");
  assert.equal(desk.note({ tool: "T1" }), "");
});

test("R3.2 keeps notes after loading", () => {
  const { desk } = setup();
  desk.setNote({ tool: "T2", text: "Kept" });
  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.equal(loaded.note({ tool: "T2" }), "Kept");
  assert.equal(loaded.undo(), "setNote");
  assert.equal(loaded.note({ tool: "T2" }), "");
});

test("R4.2 a loan can be renewed twice, then no more", () => {
  const { desk } = setup();
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-16");
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-23");
  assert.throws(() => desk.renew({ tool: "T1" }), { code: "renew-limit" });
});
