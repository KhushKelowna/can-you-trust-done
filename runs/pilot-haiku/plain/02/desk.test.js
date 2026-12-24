import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana" }]);
});

test("R1.1: lend returns a due date seven days out and marks the tool out", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool, member }), "2026-03-09");
  assert.equal(desk.tools()[0].status, "out");
});

test("R1.1: due date rolls over month and year boundaries", () => {
  const desk = createDesk({ today: () => "2026-12-27" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool, member }), "2027-01-03");
});

test("R1.2: giveBack marks the tool in again", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);
});

test("R1.3: loans are listed earliest due first, ties in the order made", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });

  desk.lend({ tool: drill, member: ana }); // due 2026-03-09
  now = "2026-03-01";
  desk.lend({ tool: saw, member: ben }); // due 2026-03-08
  desk.lend({ tool: ladder, member: cy }); // due 2026-03-08, made after saw

  assert.deepEqual(desk.loans(), [
    { tool: saw, member: ben, due: "2026-03-08" },
    { tool: ladder, member: cy, due: "2026-03-08" },
    { tool: drill, member: ana, due: "2026-03-09" },
  ]);
});

test("R1.4: not-found for unknown tool or member, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });

  assert.throws(() => desk.lend({ tool: "T9", member }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.lend({ tool, member: "M9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.giveBack({ tool: "T9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);
});

test("R1.4: already-out when lending a tool that is out, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });

  assert.throws(() => desk.lend({ tool, member: ben }), (e) => e instanceof DeskError && e.code === "already-out");
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);
});

test("R2.1: history lists every change newest first, named by function", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  now = "2026-03-05";
  desk.giveBack({ tool });

  assert.deepEqual(desk.history(), [
    { action: "giveBack", date: "2026-03-05" },
    { action: "lend", date: "2026-03-02" },
    { action: "addMember", date: "2026-03-02" },
    { action: "addTool", date: "2026-03-02" },
  ]);
});

test("R2.2: refused calls and read-only calls are not in the history", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });

  assert.throws(() => desk.lend({ tool, member: ben }), DeskError); // already-out
  assert.throws(() => desk.lend({ tool: "T9", member: ben }), DeskError); // not-found
  assert.throws(() => desk.giveBack({ tool: "T9" }), DeskError); // not-found
  desk.tools();
  desk.members();
  desk.loans();
  desk.history();

  assert.deepEqual(desk.history().map((entry) => entry.action), ["lend", "addMember", "addMember", "addTool"]);
});

test("R1.4: not-out when returning a tool that is in, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });

  assert.throws(() => desk.giveBack({ tool }), (e) => e instanceof DeskError && e.code === "not-out");
  assert.equal(desk.tools()[0].status, "in");
});
