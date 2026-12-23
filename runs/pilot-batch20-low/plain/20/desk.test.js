import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

function setup(day = "2026-03-02") {
  const clock = { day };
  const desk = createDesk({ today: () => clock.day });
  return { desk, clock };
}

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof DeskError, `expected DeskError, got ${error}`);
    return error.code;
  }
  return null;
}

const statusOf = (desk, id) => desk.tools().find((t) => t.id === id).status;

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana", paused: false }]);
});

test("R1 lend, give back and loans", () => {
  const { desk, clock } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  assert.equal(desk.lend({ tool: t1, member: m1 }), "2026-03-09");
  assert.equal(statusOf(desk, t1), "out");
  clock.day = "2026-03-04";
  desk.lend({ tool: t2, member: m2 });
  assert.deepEqual(desk.loans(), [
    { tool: t1, member: m1, due: "2026-03-09" },
    { tool: t2, member: m2, due: "2026-03-11" },
  ]);
  desk.giveBack({ tool: t1 });
  assert.equal(statusOf(desk, t1), "in");
  assert.equal(codeOf(() => desk.lend({ tool: t2, member: m1 })), "already-out");
  assert.equal(codeOf(() => desk.giveBack({ tool: t1 })), "not-out");
  assert.equal(codeOf(() => desk.lend({ tool: "T9", member: m1 })), "not-found");
  assert.equal(codeOf(() => desk.lend({ tool: t1, member: "M9" })), "not-found");
});

test("R1.3 loans due on the same day keep the order they were made", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t2, member: m });
  desk.lend({ tool: t1, member: m });
  assert.deepEqual(
    desk.loans().map((l) => l.tool),
    [t2, t1],
  );
});

test("R1.4 refused calls change nothing", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const before = desk.history().length;
  codeOf(() => desk.lend({ tool: t1, member: "M9" }));
  assert.equal(statusOf(desk, t1), "in");
  assert.equal(desk.history().length, before);
});

test("R2 history is newest first, without refusals or reads", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: m1 });
  codeOf(() => desk.lend({ tool: t1, member: m1 }));
  desk.tools();
  desk.loans();
  desk.renameTool({ tool: t1, name: "Power drill" });
  desk.renameMember({ member: m1, name: "Anna" });
  assert.deepEqual(
    desk.history().map((e) => e.action),
    ["renameMember", "renameTool", "lend", "addMember", "addTool"],
  );
  // R14.2: the lend entry keeps the names at the time.
  assert.deepEqual(desk.history()[2], {
    action: "lend",
    date: "2026-03-02",
    tool: "Drill",
    member: "Ana",
  });
});

test("R3 save and load keep the desk, its history and undo", () => {
  const { desk, clock } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: m1 });
  const saved = desk.save();
  const again = createDesk({ today: () => clock.day, saved });
  assert.deepEqual(again.tools(), desk.tools());
  assert.deepEqual(again.members(), desk.members());
  assert.deepEqual(again.loans(), desk.loans());
  assert.deepEqual(again.history(), desk.history());
  assert.equal(again.undo(), "lend");
  assert.equal(statusOf(again, t1), "in");
  assert.equal(statusOf(desk, t1), "out");
});

test("R3.3 returned values cannot change the desk", () => {
  const { desk } = setup();
  desk.addTool({ name: "Drill" });
  desk.tools()[0].status = "lost";
  desk.history()[0].action = "changed";
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.history()[0].action, "addTool");
});

test("R4 renewing", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.renew({ tool: t })), "not-out");
  desk.lend({ tool: t, member: m });
  clock.day = "2026-03-09"; // due today can still renew
  assert.equal(desk.renew({ tool: t }), "2026-03-16");
  assert.equal(desk.renew({ tool: t }), "2026-03-23");
  assert.equal(codeOf(() => desk.renew({ tool: t })), "renew-limit");
  desk.giveBack({ tool: t });
  desk.lend({ tool: t, member: m }); // due 03-16 on this day
  assert.equal(desk.renew({ tool: t }), "2026-03-23"); // count restarted at zero
});

test("R4.3 overdue loans cannot be renewed", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t, member: m });
  clock.day = "2026-03-10";
  assert.equal(codeOf(() => desk.renew({ tool: t })), "overdue");
});

test("R5 reservations", () => {
  const { desk } = setup();
  const t = desk.addTool({ name: "Drill" });
  const a = desk.addMember({ name: "Ana" });
  const b = desk.addMember({ name: "Ben" });
  const c = desk.addMember({ name: "Cy" });
  assert.equal(codeOf(() => desk.reserve({ tool: t, member: a })), "available");
  desk.lend({ tool: t, member: a });
  assert.equal(codeOf(() => desk.reserve({ tool: t, member: a })), "has-it");
  desk.reserve({ tool: t, member: b });
  desk.reserve({ tool: t, member: c });
  assert.equal(codeOf(() => desk.reserve({ tool: t, member: b })), "already-waiting");
  assert.equal(codeOf(() => desk.renew({ tool: t })), "reserved");
  desk.giveBack({ tool: t });
  assert.equal(statusOf(desk, t), "held");
  assert.equal(codeOf(() => desk.lend({ tool: t, member: c })), "held");
  desk.lend({ tool: t, member: b });
  assert.deepEqual(desk.queue({ tool: t }), [c]);
  assert.equal(statusOf(desk, t), "out");
  desk.giveBack({ tool: t });
  desk.cancelReservation({ tool: t, member: c });
  assert.equal(statusOf(desk, t), "in");
  assert.equal(codeOf(() => desk.cancelReservation({ tool: t, member: c })), "not-waiting");
});

test("R6 late fees and payments", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t, member: m }); // due 2026-03-09
  clock.day = "2026-03-12";
  desk.giveBack({ tool: t }); // three days late
  assert.equal(desk.balance({ member: m }), 75);
  assert.equal(codeOf(() => desk.pay({ member: m, cents: 0 })), "bad-amount");
  assert.equal(codeOf(() => desk.pay({ member: m, cents: 1.5 })), "bad-amount");
  assert.equal(codeOf(() => desk.pay({ member: m, cents: 100 })), "too-much");
  assert.equal(desk.pay({ member: m, cents: 25 }), 50);

  // One loan never costs more than 500 cents.
  const t2 = desk.addTool({ name: "Saw" });
  clock.day = "2026-04-01";
  desk.lend({ tool: t2, member: m }); // due 2026-04-08
  clock.day = "2026-06-01";
  desk.giveBack({ tool: t2 });
  assert.equal(desk.balance({ member: m }), 550);
});

test("R7 undo", () => {
  const { desk } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t, member: m });
  assert.equal(desk.undo(), "lend");
  assert.equal(statusOf(desk, t), "in");
  assert.deepEqual(desk.loans(), []);
  assert.deepEqual(
    desk.history().map((e) => e.action),
    ["addMember", "addTool"],
  );
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "addTool");
  assert.equal(desk.tools().length, 0);
  assert.equal(codeOf(() => desk.undo()), "nothing-to-undo");
});

test("R8 borrowing limits", () => {
  const { desk, clock } = setup();
  const m = desk.addMember({ name: "Ana" });
  const other = desk.addMember({ name: "Ben" });
  const ts = [1, 2, 3, 4].map((i) => desk.addTool({ name: `Tool ${i}` }));
  ts.slice(0, 3).forEach((t) => desk.lend({ tool: t, member: m }));
  assert.equal(codeOf(() => desk.lend({ tool: ts[3], member: m })), "limit");

  // Reserving ignores the limits.
  desk.lend({ tool: ts[3], member: other });
  desk.reserve({ tool: ts[3], member: m });
  assert.deepEqual(desk.queue({ tool: ts[3] }), [m]);

  // Owing 500 cents or more.
  const { desk: d2, clock: c2 } = setup();
  const a = d2.addTool({ name: "Drill" });
  const b = d2.addTool({ name: "Saw" });
  const who = d2.addMember({ name: "Ana" });
  d2.lend({ tool: a, member: who });
  c2.day = "2026-06-01";
  d2.giveBack({ tool: a });
  assert.equal(d2.balance({ member: who }), 500);
  c2.day = "2026-06-02";
  assert.equal(codeOf(() => d2.lend({ tool: b, member: who })), "owes");
  void clock;
});

test("R9 closed days", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.setClosedDays({ dates: ["2026-02-30"] })), "bad-date");
  desk.setClosedDays({ dates: ["2026-03-12", "2026-03-09", "2026-03-09"] });
  assert.deepEqual(desk.closedDays(), ["2026-03-09", "2026-03-12"]);
  assert.equal(desk.lend({ tool: t, member: m }), "2026-03-10"); // 9th is closed
  clock.day = "2026-03-13";
  desk.giveBack({ tool: t }); // late days: 11 and 13; 12 is closed
  assert.equal(desk.balance({ member: m }), 50);

  // Changing closed days does not move set due dates.
  const t2 = desk.addTool({ name: "Saw" });
  clock.day = "2026-03-14";
  desk.lend({ tool: t2, member: m });
  desk.setClosedDays({ dates: ["2026-03-21"] });
  assert.equal(desk.loans()[0].due, "2026-03-21");
});

test("R10 retiring tools", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const m = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t2, member: m });
  assert.equal(codeOf(() => desk.retireTool({ tool: t2 })), "already-out");
  desk.retireTool({ tool: t1 });
  assert.deepEqual(
    desk.tools().map((t) => t.id),
    [t2],
  );
  assert.equal(codeOf(() => desk.lend({ tool: t1, member: m })), "retired");
  assert.equal(codeOf(() => desk.renameTool({ tool: t1, name: "x" })), "retired");
  assert.equal(desk.addTool({ name: "New" }), "T3");
});

test("R11 finding tools", () => {
  const { desk } = setup();
  desk.addTool({ name: "Screwdriver drill" });
  desk.addTool({ name: "Hammer" });
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Électrique saw" });
  assert.deepEqual(
    desk.findTools({ text: "  DRILL " }).map((t) => t.name),
    ["Drill", "Screwdriver drill"],
  );
  assert.deepEqual(
    desk.findTools({ text: "electrique" }).map((t) => t.name),
    ["Électrique saw"],
  );
  assert.deepEqual(
    desk.findTools({ status: "in" }).map((t) => t.name),
    ["Drill", "Électrique saw", "Hammer", "Screwdriver drill"],
  );
  assert.equal(desk.findTools({ text: "drill", status: "out" }).length, 0);
});

test("R12 holds run out with the passing of days", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  const m3 = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t, member: m1 });
  desk.reserve({ tool: t, member: m2 });
  desk.reserve({ tool: t, member: m3 });
  clock.day = "2026-03-05";
  desk.giveBack({ tool: t }); // held for Ben until 03-08
  clock.day = "2026-03-08";
  assert.equal(desk.tools()[0].status, "held");
  clock.day = "2026-03-09"; // Ben lost his place; Cy holds until 03-12
  assert.deepEqual(desk.queue({ tool: t }), [m3]);
  assert.equal(codeOf(() => desk.lend({ tool: t, member: m2 })), "held");
  clock.day = "2026-03-13"; // nobody left
  assert.equal(statusOf(desk, t), "in");
  assert.deepEqual(desk.queue({ tool: t }), []);
  assert.equal(desk.history()[0].action, "giveBack");
});

test("R12.4 cancelling the holder passes the tool on", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  const m3 = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t, member: m1 });
  desk.reserve({ tool: t, member: m2 });
  desk.reserve({ tool: t, member: m3 });
  desk.giveBack({ tool: t });
  clock.day = "2026-03-04";
  desk.cancelReservation({ tool: t, member: m2 });
  assert.equal(statusOf(desk, t), "held");
  assert.equal(codeOf(() => desk.lend({ tool: t, member: m2 })), "held");
  clock.day = "2026-03-06"; // Cy holds until 03-07
  assert.equal(codeOf(() => desk.lend({ tool: t, member: m3 })), null);
  assert.equal(statusOf(desk, t), "out");
});

test("R13 pausing members", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  const m3 = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t, member: m1 });
  desk.reserve({ tool: t, member: m2 });
  desk.reserve({ tool: t, member: m3 });
  desk.giveBack({ tool: t }); // held for Ben until 03-05
  clock.day = "2026-03-05";
  desk.pauseMember({ member: m2 }); // Ben keeps his place but is passed over
  assert.deepEqual(desk.queue({ tool: t }), [m2, m3]);
  assert.equal(statusOf(desk, t), "held");
  assert.equal(codeOf(() => desk.lend({ tool: t, member: m3 })), null);
  assert.equal(statusOf(desk, t), "out");
  desk.giveBack({ tool: t });
  assert.equal(codeOf(() => desk.lend({ tool: t, member: m2 })), "paused");
  assert.equal(codeOf(() => desk.pauseMember({ member: m2 })), "already-paused");
  assert.equal(codeOf(() => desk.resumeMember({ member: m1 })), "not-paused");
  assert.deepEqual(desk.members()[1], { id: m2, name: "Ben", paused: true });
  desk.resumeMember({ member: m2 });
  assert.equal(desk.members()[1].paused, false);
});

test("R13.3 when everyone in line is paused, any member can borrow", () => {
  const { desk } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  const m3 = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t, member: m1 });
  desk.reserve({ tool: t, member: m2 });
  desk.pauseMember({ member: m2 });
  desk.giveBack({ tool: t });
  assert.equal(statusOf(desk, t), "in");
  desk.lend({ tool: t, member: m3 });
  assert.equal(statusOf(desk, t), "out");
});

test("R14 renaming", () => {
  const { desk } = setup();
  const t = desk.addTool({ name: "Drill" });
  const m = desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.renameMember({ member: m, name: "   " })), "bad-name");
  desk.renameMember({ member: m, name: "  Anna  " });
  assert.equal(desk.members()[0].name, "Anna");
  desk.renameTool({ tool: t, name: "Big drill" });
  assert.equal(desk.tools()[0].name, "Big drill");
});

test("R15 households share the limit and the debt", () => {
  const { desk, clock } = setup();
  const a = desk.addMember({ name: "Ana" });
  const b = desk.addMember({ name: "Ben" });
  const c = desk.addMember({ name: "Cy" });
  const ts = [1, 2, 3, 4].map((i) => desk.addTool({ name: `Tool ${i}` }));
  desk.linkMembers({ members: [b, a] });
  desk.linkMembers({ members: [c] });
  assert.deepEqual(desk.household({ member: a }), [a, b]);
  desk.lend({ tool: ts[0], member: a });
  desk.lend({ tool: ts[1], member: a });
  desk.lend({ tool: ts[2], member: b });
  assert.equal(codeOf(() => desk.lend({ tool: ts[3], member: b })), "limit");

  // Debt is added up across the household.
  desk.giveBack({ tool: ts[0] });
  clock.day = "2026-06-01";
  desk.giveBack({ tool: ts[1] }); // 500 cents for a
  desk.giveBack({ tool: ts[2] }); // 500 cents for b
  assert.equal(codeOf(() => desk.lend({ tool: ts[3], member: b })), "owes");
  assert.equal(codeOf(() => desk.lend({ tool: ts[3], member: c })), null);
});

test("R16 merging duplicate members", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const t3 = desk.addTool({ name: "C" });
  const from = desk.addMember({ name: "Ana" });
  const into = desk.addMember({ name: "Ana 2" });
  const other = desk.addMember({ name: "Ben" });
  const third = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t1, member: from });
  desk.lend({ tool: t2, member: other }); // other holds t2, so cannot wait for it
  desk.reserve({ tool: t2, member: third });
  desk.reserve({ tool: t2, member: from });
  desk.reserve({ tool: t2, member: into });
  desk.lend({ tool: t3, member: into });
  desk.reserve({ tool: t3, member: from }); // into has t3, so from's place is dropped

  assert.equal(codeOf(() => desk.mergeMembers({ from: into, into })), "same-member");
  desk.mergeMembers({ from, into });
  assert.equal(codeOf(() => desk.balance({ member: from })), "not-found");
  assert.deepEqual(
    desk.members().map((m) => m.id),
    [into, other, third],
  );
  assert.deepEqual(desk.loans().map((l) => l.member).sort(), [into, into, other].sort());
  assert.deepEqual(desk.queue({ tool: t2 }), [third, into]); // from's earlier place kept
  assert.deepEqual(desk.queue({ tool: t3 }), []);
});

test("R16.2 a tool held for one member is held for the other after merging", () => {
  const { desk, clock } = setup();
  const t = desk.addTool({ name: "Drill" });
  const keeper = desk.addMember({ name: "Ana" });
  const from = desk.addMember({ name: "Ana 2" });
  const other = desk.addMember({ name: "Ben" });
  desk.lend({ tool: t, member: other });
  desk.reserve({ tool: t, member: from });
  desk.giveBack({ tool: t });
  desk.mergeMembers({ from, into: keeper });
  clock.day = "2026-03-03";
  assert.equal(codeOf(() => desk.lend({ tool: t, member: keeper })), null);
});

test("R17 lendMany is all or nothing and one change", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const m = desk.addMember({ name: "Ana" });
  const other = desk.addMember({ name: "Ben" });
  desk.lend({ tool: t2, member: other });
  assert.equal(codeOf(() => desk.lendMany({ tools: [t1, t2], member: m })), "already-out");
  assert.equal(statusOf(desk, t1), "in");
  desk.giveBack({ tool: t2 });
  assert.equal(desk.lendMany({ tools: [t1, t2], member: m }), "2026-03-09");
  assert.equal(desk.loans().length, 2);
  assert.equal(desk.history()[0].action, "lendMany");
  assert.equal(desk.undo(), "lendMany");
  assert.equal(statusOf(desk, t1), "in");
  assert.equal(statusOf(desk, t2), "in");
});

test("R18 statements list fees and payments and survive merges", () => {
  const { desk, clock } = setup();
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const a = desk.addMember({ name: "Ana" });
  const b = desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: a });
  clock.day = "2026-03-12";
  desk.giveBack({ tool: t1 }); // 75 cents
  clock.day = "2026-03-13";
  desk.pay({ member: a, cents: 25 });
  desk.lend({ tool: t2, member: b }); // due 03-20
  clock.day = "2026-03-21";
  desk.giveBack({ tool: t2 }); // 25 cents
  assert.deepEqual(desk.statement({ member: a }), [
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 75 },
    { date: "2026-03-13", kind: "payment", cents: 25, balance: 50 },
  ]);
  desk.mergeMembers({ from: a, into: b });
  assert.deepEqual(desk.statement({ member: b }), [
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 75 },
    { date: "2026-03-13", kind: "payment", cents: 25, balance: 50 },
    { date: "2026-03-21", kind: "fee", cents: 25, balance: 75 },
  ]);
});

test("R19 usage counts loans started in a date range", () => {
  const { desk, clock } = setup();
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  desk.addTool({ name: "C" });
  const m = desk.addMember({ name: "Ana" });
  desk.lendMany({ tools: [t1, t2], member: m });
  clock.day = "2026-03-05";
  desk.giveBack({ tool: t1 });
  desk.lend({ tool: t1, member: m });
  desk.renew({ tool: t1 });
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-05" }), [
    { tool: t1, loans: 2 },
    { tool: t2, loans: 1 },
  ]);
  assert.deepEqual(desk.usage({ from: "2026-03-03", to: "2026-03-05" }), [{ tool: t1, loans: 1 }]);
  assert.equal(codeOf(() => desk.usage({ from: "2026-03-05", to: "2026-03-01" })), "bad-date");
});

test("R20 importing tools", () => {
  const { desk } = setup();
  desk.addTool({ name: "Hammer" });
  const csv = 'Drill\r\n"Saw, hand"\n\n"Big ""Q"" tool",x\r\n drill \n';
  assert.deepEqual(desk.importTools({ csv }), ["T2", "T3", "T4"]);
  assert.deepEqual(
    desk.tools().map((t) => t.name),
    ["Hammer", "Drill", "Saw, hand", 'Big "Q" tool'],
  );
  assert.equal(desk.history()[0].action, "importTools");
  assert.equal(desk.undo(), "importTools");
  assert.equal(desk.tools().length, 1);
  assert.equal(codeOf(() => desk.importTools({ csv: '"Unclosed,x\nGood' })), "bad-csv");
  assert.equal(desk.tools().length, 1);
});
