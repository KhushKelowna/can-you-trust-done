import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

function setup(now = "2026-03-02") {
  const clock = { now };
  const desk = createDesk({ today: () => clock.now });
  return { desk, clock };
}

function refusal(fn, code) {
  assert.throws(fn, (err) => err instanceof DeskError && err.code === code);
}

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana" }]);
});

test("R1.1: lend gives a due date seven days on and takes the tool out", () => {
  const { desk } = setup("2026-12-23");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool, member }), "2026-12-30");
  assert.equal(desk.tools()[0].status, "out");
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-12-30" }]);
});

test("R1.2: giveBack puts the tool back in", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);
});

test("R1.3: loans sorted by due date, ties in the order made", () => {
  const { desk, clock } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const t3 = desk.addTool({ name: "C" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t2, member: m }); // due 03-09
  desk.lend({ tool: t1, member: m }); // due 03-09, same day, made second
  clock.now = "2026-03-03";
  desk.lend({ tool: t3, member: m }); // due 03-10
  assert.deepEqual(desk.loans().map((l) => l.tool), [t2, t1, t3]);
  desk.renew({ tool: t2 }); // t2 now due 03-16
  assert.deepEqual(desk.loans().map((l) => l.tool), [t1, t3, t2]);
});

test("R1.4: refused calls throw DeskError and change nothing", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  const before = desk.save();
  refusal(() => desk.lend({ tool: "T9", member }), "not-found");
  refusal(() => desk.lend({ tool, member: "M9" }), "not-found");
  refusal(() => desk.lend({ tool, member }), "already-out");
  refusal(() => desk.giveBack({ tool: "T9" }), "not-found");
  assert.equal(desk.save(), before);
  desk.giveBack({ tool });
  const after = desk.save();
  refusal(() => desk.giveBack({ tool }), "not-out");
  assert.equal(desk.save(), after);
});

test("R2.1 and R2.2: history is newest first, with only changes", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  clock.now = "2026-03-04";
  desk.renew({ tool });
  refusal(() => desk.lend({ tool, member }), "already-out"); // refused: not recorded
  desk.tools();
  desk.loans();
  desk.queue({ tool });
  desk.save();
  desk.giveBack({ tool });
  assert.deepEqual(desk.history(), [
    { action: "giveBack", date: "2026-03-04" },
    { action: "renew", date: "2026-03-04" },
    { action: "lend", date: "2026-03-02" },
    { action: "addMember", date: "2026-03-02" },
    { action: "addTool", date: "2026-03-02" },
  ]);
});

test("R3.1 and R3.2: a loaded desk matches the saved one and behaves the same", () => {
  const { desk, clock } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: m1 });
  clock.now = "2026-03-03";
  desk.lend({ tool: t2, member: m2 });
  desk.renew({ tool: t1 });
  desk.reserve({ tool: t1, member: m2 });
  const saved = desk.save();
  assert.equal(typeof saved, "string");

  const copy = createDesk({ today: () => clock.now, saved });
  assert.deepEqual(copy.tools(), desk.tools());
  assert.deepEqual(copy.members(), desk.members());
  assert.deepEqual(copy.loans(), desk.loans());
  assert.deepEqual(copy.history(), desk.history());
  assert.deepEqual(copy.queue({ tool: t1 }), [m2]);
  assert.equal(copy.save(), saved);

  for (const d of [desk, copy]) {
    d.giveBack({ tool: t1 });
    d.lend({ tool: t1, member: m2 });
    d.addTool({ name: "Ladder" });
  }
  assert.equal(copy.save(), desk.save());
});

test("R3.2: a loaded desk keeps the renewal count", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.renew({ tool });
  const copy = createDesk({ today: () => clock.now, saved: desk.save() });
  copy.renew({ tool });
  refusal(() => copy.renew({ tool }), "renew-limit");
});

test("R3.3: changing a returned value does not change the desk", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.reserve({ tool, member: desk.addMember({ name: "Ben" }) });
  const before = desk.save();
  desk.tools()[0].status = "in";
  desk.members().push({ id: "M9", name: "X" });
  desk.loans()[0].due = "2000-01-01";
  desk.history()[0].action = "changed";
  desk.queue({ tool }).push("M9");
  assert.equal(desk.save(), before);
});

test("R4.1: renew moves the due date from the current due date", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-05";
  assert.equal(desk.renew({ tool }), "2026-03-16");
  refusal(() => desk.renew({ tool: "T9" }), "not-found");
  desk.giveBack({ tool });
  refusal(() => desk.renew({ tool }), "not-out");
});

test("R4.2: a loan renews twice, and the next loan starts from zero", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-05";
  assert.equal(desk.renew({ tool }), "2026-03-16");
  clock.now = "2026-03-06";
  assert.equal(desk.renew({ tool }), "2026-03-23");
  refusal(() => desk.renew({ tool }), "renew-limit");
  desk.giveBack({ tool });
  clock.now = "2026-03-10";
  assert.equal(desk.lend({ tool, member }), "2026-03-17");
  assert.equal(desk.renew({ tool }), "2026-03-24");
});

test("R4.3: an overdue loan can't be renewed, a loan due today can", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-10";
  refusal(() => desk.renew({ tool }), "overdue");
  clock.now = "2026-03-09";
  assert.equal(desk.renew({ tool }), "2026-03-16");
});

test("dates roll over month and year end", () => {
  const { desk, clock } = setup("2026-12-23");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 12-30
  clock.now = "2026-12-28";
  assert.equal(desk.renew({ tool }), "2027-01-06");
});

test("R5.1 to R5.5: reservations, held tools and cancelling", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  const m3 = desk.addMember({ name: "Cy" });

  refusal(() => desk.reserve({ tool, member: m1 }), "available");
  desk.lend({ tool, member: m1 });
  desk.reserve({ tool, member: m2 });
  desk.reserve({ tool, member: m3 });
  assert.deepEqual(desk.queue({ tool }), [m2, m3]);

  refusal(() => desk.reserve({ tool, member: m2 }), "already-waiting");
  refusal(() => desk.reserve({ tool, member: m1 }), "has-it");
  refusal(() => desk.reserve({ tool: "T9", member: m2 }), "not-found");
  refusal(() => desk.reserve({ tool, member: "M9" }), "not-found");
  refusal(() => desk.queue({ tool: "T9" }), "not-found");

  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "held");
  refusal(() => desk.giveBack({ tool }), "not-out");
  refusal(() => desk.lend({ tool, member: m3 }), "held");
  assert.equal(desk.lend({ tool, member: m2 }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool }), [m3]);
  assert.equal(desk.tools()[0].status, "out");

  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "held");
  refusal(() => desk.cancelReservation({ tool, member: m1 }), "not-waiting");
  desk.cancelReservation({ tool, member: m3 });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.queue({ tool }), []);
  refusal(() => desk.cancelReservation({ tool, member: m3 }), "not-waiting");
  assert.equal(desk.history()[0].action, "cancelReservation");
});

test("R5.4: a loan can't be renewed while someone is waiting", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: m1 });
  desk.reserve({ tool, member: m2 });
  refusal(() => desk.renew({ tool }), "reserved");
  desk.cancelReservation({ tool, member: m2 });
  assert.equal(desk.renew({ tool }), "2026-03-16");
});
