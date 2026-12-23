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

test("R6.1: a late return costs 25 cents a day after the due date", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-09";
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 0);
  desk.lend({ tool, member }); // due 03-16
  clock.now = "2026-03-19";
  desk.giveBack({ tool }); // 3 days late
  assert.equal(desk.balance({ member }), 75);
  refusal(() => desk.balance({ member: "M9" }), "not-found");
});

test("R6.2: one loan's fee is never more than 500 cents", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-06-01";
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 500);
});

test("R6.3: pay takes part or all of a balance and refuses bad amounts", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-19";
  desk.giveBack({ tool }); // 10 days late: 250
  for (const cents of [0, -5, 2.5, "100", NaN]) {
    refusal(() => desk.pay({ member, cents }), "bad-amount");
  }
  refusal(() => desk.pay({ member, cents: 251 }), "too-much");
  assert.equal(desk.balance({ member }), 250);
  assert.equal(desk.pay({ member, cents: 100 }), 150);
  assert.equal(desk.balance({ member }), 150);
  assert.equal(desk.pay({ member, cents: 150 }), 0);
  refusal(() => desk.pay({ member, cents: 1 }), "too-much");
  refusal(() => desk.pay({ member: "M9", cents: 1 }), "not-found");
});

test("R7.1: undo reverses each kind of change completely", () => {
  const { desk } = setup("2026-03-02");
  const member = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const tool = desk.addTool({ name: "Drill" });
  desk.lend({ tool, member });
  const cases = [
    ["renew", () => desk.renew({ tool })],
    ["reserve", () => desk.reserve({ tool, member: ben })],
    ["giveBack", () => desk.giveBack({ tool })],
    ["setClosedDays", () => desk.setClosedDays({ dates: ["2026-03-05"] })],
    ["addTool", () => desk.addTool({ name: "Saw" })],
    ["addMember", () => desk.addMember({ name: "Cy" })],
  ];
  for (const [action, run] of cases) {
    const before = desk.save();
    run();
    assert.equal(desk.undo(), action);
    assert.equal(desk.save(), before);
  }
});

test("R7.1: undo also reverses cancelling, lending from a queue, payments and retirements", () => {
  const { desk, clock } = setup("2026-03-02");
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const tool = desk.addTool({ name: "Drill" });
  desk.lend({ tool, member: ana }); // due 03-09
  desk.reserve({ tool, member: ben });
  let before = desk.save();
  desk.cancelReservation({ tool, member: ben });
  assert.equal(desk.undo(), "cancelReservation");
  assert.equal(desk.save(), before);

  desk.giveBack({ tool }); // held for ben (the cancelled reservation was restored by undo)
  before = desk.save();
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-09");
  assert.equal(desk.undo(), "lend");
  assert.equal(desk.save(), before);
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-09");

  clock.now = "2026-03-19";
  desk.giveBack({ tool }); // 10 days late: ben owes 250
  before = desk.save();
  desk.pay({ member: ben, cents: 100 });
  assert.equal(desk.undo(), "pay");
  assert.equal(desk.save(), before);

  before = desk.save(); // tool is in now, so it can be retired
  desk.retireTool({ tool });
  assert.equal(desk.undo(), "retireTool");
  assert.equal(desk.save(), before);
});

test("R7.2: undo goes back one change at a time, then says nothing-to-undo", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  refusal(() => desk.lend({ tool, member: "M9" }), "not-found"); // refused: no undo entry
  assert.equal(desk.undo(), "lend");
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "addTool");
  refusal(() => desk.undo(), "nothing-to-undo");
  assert.deepEqual(desk.tools(), []);
  assert.deepEqual(desk.members(), []);
});

test("R7.3: an undone change leaves the history, and the undo isn't recorded", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.undo();
  assert.deepEqual(desk.history().map((h) => h.action), ["addMember", "addTool"]);
  desk.undo();
  assert.deepEqual(desk.history(), [{ action: "addTool", date: "2026-03-02" }]);
  assert.equal(desk.undo(), "addTool");
  assert.deepEqual(desk.history(), []);
});

test("R7.4: a loaded desk can undo changes made before it was saved", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  const copy = createDesk({ today: () => clock.now, saved: desk.save() });
  assert.equal(copy.undo(), "lend");
  assert.deepEqual(copy.loans(), []);
  assert.equal(copy.tools()[0].status, "in");
  assert.equal(copy.undo(), "addMember");
  assert.equal(copy.undo(), "addTool");
  refusal(() => copy.undo(), "nothing-to-undo");
});

test("R8.1: a member can have three tools, a fourth is refused with limit", () => {
  const { desk } = setup();
  const member = desk.addMember({ name: "Ana" });
  const [t1, t2, t3, t4] = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  desk.lend({ tool: t1, member });
  desk.lend({ tool: t2, member });
  desk.lend({ tool: t3, member });
  refusal(() => desk.lend({ tool: t4, member }), "limit");
  assert.equal(desk.tools().find((t) => t.id === t4).status, "in");
  desk.giveBack({ tool: t1 });
  assert.equal(desk.lend({ tool: t4, member }), "2026-03-09");
});

test("R8.2: a member owing 500 cents or more can't borrow or renew", () => {
  const { desk, clock } = setup("2026-03-02");
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const t3 = desk.addTool({ name: "C" });
  desk.lend({ tool: t1, member: ana }); // due 03-09
  clock.now = "2026-03-29";
  desk.lend({ tool: t2, member: ana }); // due 04-05
  desk.giveBack({ tool: t1 }); // 20 days late: 500
  assert.equal(desk.balance({ member: ana }), 500);
  refusal(() => desk.lend({ tool: t3, member: ana }), "owes");
  clock.now = "2026-03-30";
  refusal(() => desk.renew({ tool: t2 }), "owes");
  desk.reserve({ tool: t2, member: ben }); // reserving still works (R8.3)
  assert.deepEqual(desk.queue({ tool: t2 }), [ben]);
  desk.pay({ member: ana, cents: 100 }); // owes 400 now
  assert.equal(desk.lend({ tool: t3, member: ana }), "2026-04-06");
});

test("R8.3: the limit of three tools doesn't stop a reservation", () => {
  const { desk } = setup();
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const [t1, t2, t3, t4] = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  desk.lend({ tool: t1, member: ana });
  desk.lend({ tool: t2, member: ana });
  desk.lend({ tool: t3, member: ana });
  desk.lend({ tool: t4, member: ben });
  desk.reserve({ tool: t4, member: ana });
  assert.deepEqual(desk.queue({ tool: t4 }), [ana]);
});

test("R9.1: setClosedDays replaces the closed days, sorted and without repeats", () => {
  const { desk } = setup();
  desk.setClosedDays({ dates: ["2026-12-25", "2026-01-01", "2026-12-25"] });
  assert.deepEqual(desk.closedDays(), ["2026-01-01", "2026-12-25"]);
  desk.setClosedDays({ dates: ["2026-07-04"] });
  assert.deepEqual(desk.closedDays(), ["2026-07-04"]);
  desk.setClosedDays({ dates: [] });
  assert.deepEqual(desk.closedDays(), []);
  for (const dates of [["2026-02-30"], ["nope"], ["2026-3-2"], "2026-03-02", [null]]) {
    refusal(() => desk.setClosedDays({ dates }), "bad-date");
  }
  assert.deepEqual(desk.closedDays(), []);
});

test("R9.2: a due date on a closed day moves to the next open day", () => {
  const { desk, clock } = setup("2026-03-02");
  desk.setClosedDays({ dates: ["2026-03-09", "2026-03-10"] });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool, member }), "2026-03-11");
  desk.setClosedDays({ dates: ["2026-03-18"] });
  clock.now = "2026-03-11";
  assert.equal(desk.renew({ tool }), "2026-03-19");
});

test("R9.3: closed days aren't counted in a late fee", () => {
  const { desk, clock } = setup("2026-03-02");
  desk.setClosedDays({ dates: ["2026-03-12", "2026-03-13"] });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  clock.now = "2026-03-16";
  desk.giveBack({ tool }); // 10, 11, 14, 15, 16: five open days
  assert.equal(desk.balance({ member }), 125);
});

test("R9.4: changing closed days doesn't move due dates already set", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 03-09
  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-09" }]);
});

test("R10.1: a retired tool leaves tools(), is refused everywhere, and its id isn't reused", () => {
  const { desk } = setup();
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const member = desk.addMember({ name: "Ana" });
  desk.retireTool({ tool: t1 });
  assert.deepEqual(desk.tools(), [{ id: t2, name: "Saw", status: "in" }]);
  refusal(() => desk.lend({ tool: t1, member }), "retired");
  refusal(() => desk.giveBack({ tool: t1 }), "retired");
  refusal(() => desk.renew({ tool: t1 }), "retired");
  refusal(() => desk.reserve({ tool: t1, member }), "retired");
  refusal(() => desk.cancelReservation({ tool: t1, member }), "retired");
  refusal(() => desk.queue({ tool: t1 }), "retired");
  refusal(() => desk.retireTool({ tool: t1 }), "retired");
  assert.equal(desk.addTool({ name: "Ladder" }), "T3");
});

test("R10.2: an out tool can't be retired, a held tool can, and undo brings it back", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: m1 });
  refusal(() => desk.retireTool({ tool }), "already-out");
  desk.reserve({ tool, member: m2 });
  desk.giveBack({ tool }); // now held for Ben
  assert.equal(desk.tools()[0].status, "held");
  desk.retireTool({ tool });
  assert.deepEqual(desk.tools(), []);
  assert.equal(desk.undo(), "retireTool");
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool }), [m2]);
});
