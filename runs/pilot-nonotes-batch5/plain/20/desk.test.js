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
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana", paused: false }]);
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
    { action: "lend", date: "2026-03-02", tool: "Drill", member: "Ana" },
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

test("R11.1: findTools matches part of a name, ignoring capitals, accents and outer spaces", () => {
  const { desk } = setup();
  const drill = desk.addTool({ name: "Drill" });
  const bit = desk.addTool({ name: "drill bit" });
  desk.addTool({ name: "Saw" });
  const deja = desk.addTool({ name: "Déjà Vu" });
  assert.deepEqual(desk.findTools({ text: "  DRILL " }), [
    { id: drill, name: "Drill", status: "in" },
    { id: bit, name: "drill bit", status: "in" },
  ]);
  assert.deepEqual(desk.findTools({ text: "deja" }).map((t) => t.id), [deja]);
  assert.deepEqual(desk.findTools({ text: "vu" }).map((t) => t.id), [deja]);
  assert.deepEqual(desk.findTools({ text: "xyz" }), []);
});

test("R11.2: findTools can filter by status, and either input can be left out", () => {
  const { desk } = setup();
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });
  assert.deepEqual(desk.findTools({ status: "out" }), [{ id: drill, name: "Drill", status: "out" }]);
  assert.deepEqual(desk.findTools({ text: "s", status: "in" }), [{ id: saw, name: "Saw", status: "in" }]);
  assert.deepEqual(desk.findTools({ text: "a", status: "out" }), []);
  assert.deepEqual(desk.findTools({ status: "held" }), []);
  assert.deepEqual(desk.findTools().map((t) => t.id), [drill, saw]);
  desk.retireTool({ tool: saw });
  assert.deepEqual(desk.findTools().map((t) => t.id), [drill]);
});

test("R11.3: names that start with the text come first, each group in alphabetical order", () => {
  const { desk } = setup();
  for (const name of ["Zdrill", "Drill", "Xdrill", "Drillpress", "Adrill"]) desk.addTool({ name });
  assert.deepEqual(desk.findTools({ text: "drill" }).map((t) => t.name), [
    "Drill",
    "Drillpress",
    "Adrill",
    "Xdrill",
    "Zdrill",
  ]);
});

test("R12.1 and R12.2: a hold runs to the third day after a return, then passes on, then the tool is in", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  clock.now = "2026-03-05";
  desk.giveBack({ tool }); // held for Ben until 03-08
  clock.now = "2026-03-08";
  assert.equal(desk.tools()[0].status, "held");
  refusal(() => desk.lend({ tool, member: cy }), "held");
  clock.now = "2026-03-09"; // Ben has lost his place
  assert.deepEqual(desk.queue({ tool }), [cy]);
  refusal(() => desk.lend({ tool, member: ben }), "held");
  clock.now = "2026-03-12"; // Cy holds it until 03-12
  assert.equal(desk.tools()[0].status, "held");
  clock.now = "2026-03-13";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-20");
});

test("R12.3: holds run out by themselves however many days pass, and leave no history", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: dee });
  clock.now = "2026-03-05";
  desk.giveBack({ tool }); // Ben to 03-08, Cy to 03-12, Dee to 03-16
  const before = desk.history().length;
  clock.now = "2026-03-14"; // a jump: Ben and Cy have lost their places
  assert.deepEqual(desk.queue({ tool }), [dee]);
  assert.equal(desk.tools()[0].status, "held");
  clock.now = "2026-03-17";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.history().length, before);
});

test("R12.4: when the holder cancels, the hold passes on until the third day after today", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  clock.now = "2026-03-05";
  desk.giveBack({ tool }); // held for Ben until 03-08
  clock.now = "2026-03-06";
  desk.cancelReservation({ tool, member: ben }); // held for Cy until 03-09
  clock.now = "2026-03-09";
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool }), [cy]);
  refusal(() => desk.lend({ tool, member: ben }), "held");
  clock.now = "2026-03-10"; // Cy's hold ran to 03-09
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
});

test("R13.1: a paused member can't borrow, renew or reserve, but can return and pay", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const other = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.lend({ tool: other, member: ben }); // due 03-09
  desk.pauseMember({ member: ben });
  assert.deepEqual(desk.members(), [
    { id: ana, name: "Ana", paused: false },
    { id: ben, name: "Ben", paused: true },
  ]);
  refusal(() => desk.lend({ tool: ladder, member: ben }), "paused");
  refusal(() => desk.renew({ tool: other }), "paused");
  refusal(() => desk.reserve({ tool, member: ben }), "paused");
  clock.now = "2026-03-12";
  desk.giveBack({ tool: other }); // 3 days late
  assert.equal(desk.pay({ member: ben, cents: 75 }), 0);
  desk.resumeMember({ member: ben });
  assert.equal(desk.members()[1].paused, false);
});

test("R13.2: pausing a paused member and resuming one who isn't paused are refused", () => {
  const { desk } = setup();
  const ben = desk.addMember({ name: "Ben" });
  refusal(() => desk.resumeMember({ member: ben }), "not-paused");
  desk.pauseMember({ member: ben });
  refusal(() => desk.pauseMember({ member: ben }), "already-paused");
  refusal(() => desk.pauseMember({ member: "M9" }), "not-found");
  desk.resumeMember({ member: ben });
  refusal(() => desk.resumeMember({ member: ben }), "not-paused");
});

test("R13.3: a paused member keeps their place but is passed over, and all-paused line means in", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool }); // held for Cy; Ben keeps his place
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
  assert.equal(desk.tools()[0].status, "held");
  refusal(() => desk.lend({ tool, member: ben }), "paused");
  desk.lend({ tool, member: cy });
  desk.giveBack({ tool }); // only Ben is left in line, and he is paused
  assert.deepEqual(desk.queue({ tool }), [ben]);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: dee }), "2026-03-09");
});

test("R13.4: pausing the holder passes the hold on, and resuming never takes a hold away", () => {
  const { desk, clock } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: dee });
  desk.pauseMember({ member: ben });
  clock.now = "2026-03-05";
  desk.giveBack({ tool }); // held for Cy until 03-08
  clock.now = "2026-03-06";
  desk.pauseMember({ member: cy }); // held for Dee until 03-09
  assert.deepEqual(desk.queue({ tool }), [ben, cy, dee]);
  refusal(() => desk.lend({ tool, member: cy }), "paused");
  desk.resumeMember({ member: ben });
  refusal(() => desk.lend({ tool, member: ben }), "held");
  assert.equal(desk.lend({ tool, member: dee }), "2026-03-13");
});

test("R14.1: renaming trims the name, and an empty name is refused", () => {
  const { desk } = setup();
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.renameTool({ tool, name: "  Power Drill  " });
  desk.renameMember({ member: ana, name: " Anna " });
  assert.deepEqual(desk.tools(), [{ id: tool, name: "Power Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: ana, name: "Anna", paused: false }]);
  refusal(() => desk.renameTool({ tool, name: "   " }), "bad-name");
  refusal(() => desk.renameMember({ member: ana, name: "" }), "bad-name");
  refusal(() => desk.renameTool({ tool: "T9", name: "X" }), "not-found");
  assert.equal(desk.tools()[0].name, "Power Drill");
});

test("R14.2: a lend entry in history keeps the names from the time of the lend", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  desk.renameTool({ tool, name: "Power Drill" });
  desk.renameMember({ member: ana, name: "Anna" });
  const lendEntry = desk.history().find((h) => h.action === "lend");
  assert.deepEqual(lendEntry, { action: "lend", date: "2026-03-02", tool: "Drill", member: "Ana" });
});

test("R15.1: linkMembers joins members into one household, and merges households they already have", () => {
  const { desk } = setup();
  for (let i = 1; i <= 10; i += 1) desk.addMember({ name: `P${i}` });
  desk.linkMembers({ members: ["M10", "M2"] });
  assert.deepEqual(desk.household({ member: "M10" }), ["M2", "M10"]);
  assert.deepEqual(desk.household({ member: "M3" }), ["M3"]);
  desk.linkMembers({ members: ["M3", "M10"] });
  assert.deepEqual(desk.household({ member: "M2" }), ["M2", "M3", "M10"]);
  desk.linkMembers({ members: ["M5", "M3"] });
  assert.deepEqual(desk.household({ member: "M10" }), ["M2", "M3", "M5", "M10"]);
  assert.deepEqual(desk.household({ member: "M1" }), ["M1"]);
  refusal(() => desk.linkMembers({ members: ["M99"] }), "not-found");
  refusal(() => desk.linkMembers({ members: [] }), "bad-members");
});

test("R15.2: the three-tool limit is shared by the household", () => {
  const { desk } = setup("2026-03-02");
  const [t1, t2, t3, t4] = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.linkMembers({ members: [ana, ben] });
  desk.lend({ tool: t1, member: ana });
  desk.lend({ tool: t2, member: ana });
  desk.lend({ tool: t3, member: ben });
  refusal(() => desk.lend({ tool: t4, member: ben }), "limit");
  refusal(() => desk.lend({ tool: t4, member: ana }), "limit");
  desk.giveBack({ tool: t1 });
  assert.equal(desk.lend({ tool: t4, member: ben }), "2026-03-09");
});

test("R15.3: a household's owing is added up, and at 500 cents nobody in it borrows or renews", () => {
  const { desk, clock } = setup("2026-03-02");
  const [t1, t2, t3, t4] = ["Drill", "Saw", "Ladder", "Hammer"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.linkMembers({ members: [ana, ben] });
  desk.lend({ tool: t1, member: ana }); // due 03-09
  desk.lend({ tool: t2, member: ben }); // due 03-09
  clock.now = "2026-03-17";
  desk.giveBack({ tool: t2 }); // 8 days late: Ben owes 200
  desk.lend({ tool: t4, member: ben }); // due 03-24; the household owes 200, so this is allowed
  clock.now = "2026-03-21";
  desk.giveBack({ tool: t1 }); // 12 days late: Ana owes 300
  assert.equal(desk.balance({ member: ana }), 300);
  assert.equal(desk.balance({ member: ben }), 200);
  refusal(() => desk.lend({ tool: t3, member: ana }), "owes");
  refusal(() => desk.lend({ tool: t3, member: ben }), "owes");
  refusal(() => desk.renew({ tool: t4 }), "owes");
  desk.pay({ member: ben, cents: 100 }); // the household owes 400
  assert.equal(desk.renew({ tool: t4 }), "2026-03-31");
  assert.equal(desk.lend({ tool: t3, member: ana }), "2026-03-28");
});

test("R16.1: mergeMembers moves loans, what is owed and the household, and the old member is gone", () => {
  const { desk, clock } = setup("2026-03-02");
  const [t1, t2, t3] = ["Drill", "Saw", "Ladder"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t1, member: ana }); // due 03-09
  desk.lend({ tool: t3, member: ana }); // due 03-09
  desk.lend({ tool: t2, member: ben }); // due 03-09
  clock.now = "2026-03-12";
  desk.giveBack({ tool: t1 }); // Ana: 3 days late, 75
  desk.linkMembers({ members: [ana, cy] });
  desk.mergeMembers({ from: ana, into: ben });
  assert.deepEqual(desk.members().map((m) => m.id), [ben, cy]);
  refusal(() => desk.balance({ member: ana }), "not-found");
  refusal(() => desk.household({ member: ana }), "not-found");
  assert.equal(desk.balance({ member: ben }), 75);
  assert.deepEqual(desk.household({ member: ben }), [ben, cy]);
  assert.deepEqual(desk.loans(), [
    { tool: t3, member: ben, due: "2026-03-09" },
    { tool: t2, member: ben, due: "2026-03-09" },
  ]);
});

test("R16.2: places in line move; the earlier place is kept; a hold for from is held for into", () => {
  const { desk, clock } = setup("2026-03-02");
  clock.now = "2026-03-02";
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: dee });
  desk.reserve({ tool, member: ana });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: ben });
  desk.mergeMembers({ from: ana, into: ben });
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);

  // A hold for from passes to into.
  const other = desk.addTool({ name: "Saw" });
  const eve = desk.addMember({ name: "Eve" });
  desk.lend({ tool: other, member: dee });
  desk.reserve({ tool: other, member: eve });
  desk.reserve({ tool: other, member: cy });
  desk.reserve({ tool: other, member: ben });
  desk.giveBack({ tool: other }); // held for Eve
  desk.mergeMembers({ from: eve, into: ben });
  clock.now = "2026-03-02";
  assert.equal(desk.tools().find((t) => t.id === other).status, "held");
  refusal(() => desk.lend({ tool: other, member: cy }), "held");
  assert.equal(desk.lend({ tool: other, member: ben }), "2026-03-09");
});

test("R16.2: when into was earlier in line, into keeps that place", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: dee });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: ana });
  desk.mergeMembers({ from: ana, into: ben });
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
});

test("R16.3: a place in line for a tool the merged member has on loan is dropped", () => {
  const { desk } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t1, member: ben });
  desk.reserve({ tool: t1, member: ana }); // from waits for a tool into has on loan
  desk.lend({ tool: t2, member: ana }); // from has a tool on loan
  desk.reserve({ tool: t2, member: ben }); // into waits for it
  desk.reserve({ tool: t2, member: cy });
  desk.mergeMembers({ from: ana, into: ben });
  assert.deepEqual(desk.queue({ tool: t1 }), []);
  assert.deepEqual(desk.queue({ tool: t2 }), [cy]);
});

test("R16.4: merging a member into themselves is refused", () => {
  const { desk } = setup();
  const ana = desk.addMember({ name: "Ana" });
  const before = desk.save();
  refusal(() => desk.mergeMembers({ from: ana, into: ana }), "same-member");
  assert.equal(desk.save(), before);
});

test("R16: a merge can be undone in one step", () => {
  const { desk } = setup("2026-03-02");
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  const before = desk.save();
  desk.mergeMembers({ from: ana, into: ben });
  assert.equal(desk.undo(), "mergeMembers");
  assert.equal(desk.save(), before);
});

test("R17.1: lendMany lends every tool and gives one due date; if one can't be lent, none is", () => {
  const { desk } = setup("2026-03-02");
  const [t1, t2, t3, t4] = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  assert.equal(desk.lendMany({ tools: [t1, t2], member: ana }), "2026-03-09");
  assert.deepEqual(desk.loans().map((l) => l.tool), [t1, t2]);
  const before = desk.save();
  refusal(() => desk.lendMany({ tools: [t3, t4], member: ana }), "limit"); // 2 out, 2 more: over three
  refusal(() => desk.lendMany({ tools: [t3, t1], member: ben }), "already-out");
  refusal(() => desk.lendMany({ tools: [t3, "T9"], member: ben }), "not-found");
  refusal(() => desk.lendMany({ tools: [], member: ben }), "bad-tools");
  assert.equal(desk.save(), before);
  assert.equal(desk.tools().find((t) => t.id === t3).status, "in");
});

test("R17.2: lendMany is one history entry, and one undo reverses all of it", () => {
  const { desk } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "A" });
  const t2 = desk.addTool({ name: "B" });
  const ana = desk.addMember({ name: "Ana" });
  const before = desk.save();
  const count = desk.history().length;
  desk.lendMany({ tools: [t1, t2], member: ana });
  assert.equal(desk.history().length, count + 1);
  assert.equal(desk.history()[0].action, "lendMany");
  assert.equal(desk.undo(), "lendMany");
  assert.equal(desk.save(), before);
});

test("R18.1: statement lists fees and payments, oldest first, with the balance after each; on-time returns add nothing", () => {
  const { desk, clock } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: ana });
  clock.now = "2026-03-05";
  desk.giveBack({ tool: t1 }); // on time
  clock.now = "2026-03-10";
  desk.lend({ tool: t2, member: ana }); // due 03-17
  clock.now = "2026-03-20";
  desk.giveBack({ tool: t2 }); // 3 days late: 75
  clock.now = "2026-03-21";
  desk.pay({ member: ana, cents: 30 });
  assert.deepEqual(desk.statement({ member: ana }), [
    { date: "2026-03-20", kind: "fee", cents: 75, balance: 75 },
    { date: "2026-03-21", kind: "payment", cents: 30, balance: 45 },
  ]);
  assert.equal(desk.balance({ member: ana }), 45);
  refusal(() => desk.statement({ member: "M9" }), "not-found");
});

test("R18.2: after a merge, the statement has both members' lines in date order, with balances worked out again", () => {
  const { desk, clock } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: ana }); // due 03-09
  desk.lend({ tool: t2, member: ben }); // due 03-09
  clock.now = "2026-03-11";
  desk.giveBack({ tool: t2 }); // Ben: 2 days late, 50
  clock.now = "2026-03-12";
  desk.giveBack({ tool: t1 }); // Ana: 3 days late, 75
  clock.now = "2026-03-13";
  desk.pay({ member: ben, cents: 20 });
  desk.mergeMembers({ from: ana, into: ben });
  assert.deepEqual(desk.statement({ member: ben }), [
    { date: "2026-03-11", kind: "fee", cents: 50, balance: 50 },
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 125 },
    { date: "2026-03-13", kind: "payment", cents: 20, balance: 105 },
  ]);
  assert.equal(desk.balance({ member: ben }), 105);
});

test("R19.1: usage counts loans started in the range, most used first, then by tool number", () => {
  const { desk, clock } = setup("2026-03-02");
  const [t1, t2, t3, t4] = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool: t2, member: ana }); // 03-02
  desk.lend({ tool: t1, member: ben }); // 03-02
  clock.now = "2026-03-05";
  desk.giveBack({ tool: t1 });
  desk.lend({ tool: t1, member: cy }); // 03-05
  clock.now = "2026-03-06";
  desk.lend({ tool: t3, member: ana }); // 03-06
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [
    { tool: t1, loans: 2 },
    { tool: t2, loans: 1 },
    { tool: t3, loans: 1 },
  ]);
  assert.deepEqual(desk.usage({ from: "2026-03-05", to: "2026-03-05" }), [{ tool: t1, loans: 1 }]);
  assert.deepEqual(desk.usage({ from: "2026-03-07", to: "2026-03-09" }), []);
  assert.equal(desk.usage({ from: "2026-03-01", to: "2026-03-31" }).some((u) => u.tool === t4), false);
  refusal(() => desk.usage({ from: "2026-03-06", to: "2026-03-05" }), "bad-date");
});

test("R19.2: retired tools count, undone loans don't, each tool in lendMany counts, renewals don't", () => {
  const { desk } = setup("2026-03-02");
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lendMany({ tools: [t1, t2], member: ana });
  desk.renew({ tool: t1 });
  desk.lend({ tool: t3, member: ben });
  desk.undo(); // the lend of t3 is undone
  desk.giveBack({ tool: t2 });
  desk.retireTool({ tool: t2 });
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [
    { tool: t1, loans: 1 },
    { tool: t2, loans: 1 },
  ]);
});

test("R20.1: importTools adds a tool per first column; quotes, both line endings and empty lines", () => {
  const { desk } = setup();
  const csv = 'Drill\r\n"Saw, hand",big\n\n"Ladder, extension",x\n"Say ""hi""",y\n';
  assert.deepEqual(desk.importTools({ csv }), ["T1", "T2", "T3", "T4"]);
  assert.deepEqual(desk.tools().map((t) => t.name), ["Drill", "Saw, hand", "Ladder, extension", 'Say "hi"']);
});

test("R20.2: names already in the library, or earlier in the file, are skipped; retired tools don't count", () => {
  const { desk } = setup();
  desk.addTool({ name: "Drill" });
  const ladder = desk.addTool({ name: "Ladder" });
  desk.retireTool({ tool: ladder });
  assert.deepEqual(desk.importTools({ csv: "  drill  \nSaw\nSAW\nHammer\nladder\n" }), ["T3", "T4", "T5"]);
  assert.deepEqual(desk.tools().map((t) => t.name), ["Drill", "Saw", "Hammer", "ladder"]);
});

test("R20.3: an unclosed quote is refused with nothing added; an import is one history entry and one undo", () => {
  const { desk } = setup();
  desk.addTool({ name: "Drill" });
  const before = desk.save();
  refusal(() => desk.importTools({ csv: 'Saw\n"Hammer' }), "bad-csv");
  refusal(() => desk.importTools({ csv: '"""' }), "bad-csv");
  refusal(() => desk.importTools({ csv: '"a""' }), "bad-csv");
  assert.equal(desk.save(), before);

  desk.importTools({ csv: "Saw\nHammer\n" });
  assert.equal(desk.history()[0].action, "importTools");
  assert.equal(desk.undo(), "importTools");
  assert.equal(desk.save(), before);
});

test("R16.1: a merged-away member's id is never given to a new member, and it stays not-found", () => {
  const { desk } = setup();
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.mergeMembers({ from: ana, into: ben });
  const dee = desk.addMember({ name: "Dee" });
  assert.equal(dee, "M4");
  assert.deepEqual(desk.members().map((m) => m.id), [ben, cy, dee]);
  refusal(() => desk.balance({ member: ana }), "not-found");
  refusal(() => desk.mergeMembers({ from: ana, into: cy }), "not-found");
});
