import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

function makeDesk(start = "2026-03-02") {
  const clock = { day: start };
  const desk = createDesk({ today: () => clock.day });
  return { desk, clock };
}

function codeOf(fn) {
  try {
    fn();
  } catch (e) {
    return e instanceof DeskError ? e.code : `not a DeskError: ${e}`;
  }
  return "no error";
}

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana", paused: false }]);
});

// Feature 1: lending and returning

test("R1.1 lend returns the due date and marks the tool out", () => {
  const { desk } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-09");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "out" }]);
});

test("R1.2 giveBack makes the tool available again", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.tools()[0].status, "in");
});

test("R1.3 loans are sorted by due date, then by the order they were made", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  for (const name of ["A", "B", "C"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.addMember({ name: "Cy" });
  desk.lend({ tool: "T2", member: "M2" }); // due 03-09, made first
  desk.lend({ tool: "T1", member: "M1" }); // due 03-09, made second
  clock.day = "2026-03-04";
  desk.lend({ tool: "T3", member: "M3" }); // due 03-11
  assert.deepEqual(desk.loans(), [
    { tool: "T2", member: "M2", due: "2026-03-09" },
    { tool: "T1", member: "M1", due: "2026-03-09" },
    { tool: "T3", member: "M3", due: "2026-03-11" },
  ]);
});

test("R1.4 refused calls throw a DeskError with a code and change nothing", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  assert.equal(codeOf(() => desk.lend({ tool: "T9", member: "M1" })), "not-found");
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M9" })), "not-found");
  assert.equal(codeOf(() => desk.giveBack({ tool: "T1" })), "not-out");
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M2" })), "already-out");
  assert.deepEqual(desk.loans(), [{ tool: "T1", member: "M1", due: "2026-03-09" }]);
  assert.equal(desk.history().length, 4);
});

// Feature 2: history

test("R2.1 history lists every change newest first, including addTool and addMember", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  assert.deepEqual(
    desk.history().map((h) => h.action),
    ["lend", "addMember", "addTool"],
  );
  assert.equal(desk.history()[0].date, "2026-03-02");
});

test("R2.2 refused calls and reads are not in the history", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.giveBack({ tool: "T1" })), "not-out");
  desk.tools();
  desk.members();
  desk.loans();
  desk.history();
  desk.balance({ member: "M1" });
  assert.equal(desk.history().length, 2);
});

// Feature 3: saving and loading

test("R3.1 save returns a string, and a loaded desk matches the saved one", () => {
  const { desk, clock } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  const saved = desk.save();
  assert.equal(typeof saved, "string");
  const copy = createDesk({ today: () => clock.day, saved });
  assert.deepEqual(copy.tools(), desk.tools());
  assert.deepEqual(copy.members(), desk.members());
  assert.deepEqual(copy.loans(), desk.loans());
  assert.deepEqual(copy.history(), desk.history());
});

test("R3.2 a loaded desk behaves like the saved one from then on", () => {
  const { desk, clock } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  const loaded = createDesk({ today: () => clock.day, saved: desk.save() });
  loaded.giveBack({ tool: "T1" });
  assert.equal(loaded.tools()[0].status, "in");
  assert.equal(desk.tools()[0].status, "out");
  assert.equal(loaded.addTool({ name: "Saw" }), "T2");
});

test("R3.3 changing a returned value does not change the desk", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.tools()[0].status = "out";
  desk.tools()[0].name = "Changed";
  desk.history()[0].action = "changed";
  desk.loans().push({ tool: "T9" });
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.equal(desk.history()[0].action, "addTool");
  assert.deepEqual(desk.loans(), []);
});

// Feature 4: renewing

test("R4.1 renew moves the due date seven days on and returns it", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-05";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-16");
  assert.deepEqual(desk.loans(), [{ tool: "T1", member: "M1", due: "2026-03-16" }]);
});

test("R4.1 a tool that is not out cannot be renewed", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  assert.equal(codeOf(() => desk.renew({ tool: "T1" })), "not-out");
});

test("R4.2 a loan can be renewed twice, and the next loan starts from zero", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-05";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-16");
  clock.day = "2026-03-06";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-23");
  clock.day = "2026-03-07";
  assert.equal(codeOf(() => desk.renew({ tool: "T1" })), "renew-limit");
  desk.giveBack({ tool: "T1" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-08";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-21");
});

test("R4.3 an overdue loan cannot be renewed, but one due today can", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-10";
  assert.equal(codeOf(() => desk.renew({ tool: "T1" })), "overdue");
  clock.day = "2026-03-09";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-16");
});

// Feature 5: reservations

test("R5.1 reserve puts members in line, and queue lists them first in line first", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  assert.equal(codeOf(() => desk.reserve({ tool: "T2", member: "M1" })), "available");
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M2", "M3"]);
});

test("R5.2 a member can't wait twice, and can't wait for a tool they have", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(codeOf(() => desk.reserve({ tool: "T1", member: "M1" })), "has-it");
  desk.reserve({ tool: "T1", member: "M2" });
  assert.equal(codeOf(() => desk.reserve({ tool: "T1", member: "M2" })), "already-waiting");
});

test("R5.3 a returned tool is held for the first in line, and others are refused", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.tools()[0].status, "held");
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M3" })), "held");
  assert.equal(desk.lend({ tool: "T1", member: "M2" }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M3"]);
});

test("R5.4 a loan can't be renewed while someone is waiting", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  assert.equal(codeOf(() => desk.renew({ tool: "T1" })), "reserved");
});

test("R5.5 cancelReservation removes a place, and a held tool with nobody left goes back to in", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.addMember({ name: "Cy" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  assert.equal(codeOf(() => desk.cancelReservation({ tool: "T1", member: "M3" })), "not-waiting");
  desk.giveBack({ tool: "T1" });
  desk.cancelReservation({ tool: "T1", member: "M2" });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
});

// Feature 6: late fees

test("R6.1 a late return charges 25 cents a day, and an on-time return adds no line", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.balance({ member: "M1" }), 75);
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 75 },
  ]);

  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ben" });
  clock.day = "2026-03-13";
  desk.lend({ tool: "T2", member: "M2" });
  clock.day = "2026-03-15";
  desk.giveBack({ tool: "T2" });
  assert.equal(desk.balance({ member: "M2" }), 0);
  assert.deepEqual(desk.statement({ member: "M2" }), []);
});

test("R6.2 the fee for one loan is never more than 500 cents", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-04-08"; // 30 days late
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.balance({ member: "M1" }), 500);
});

test("R6.3 pay takes a payment and returns the new balance, with its refusals", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" });
  assert.equal(codeOf(() => desk.pay({ member: "M1", cents: 0 })), "bad-amount");
  assert.equal(codeOf(() => desk.pay({ member: "M1", cents: 1.5 })), "bad-amount");
  assert.equal(codeOf(() => desk.pay({ member: "M1", cents: "5" })), "bad-amount");
  assert.equal(codeOf(() => desk.pay({ member: "M1", cents: 100 })), "too-much");
  assert.equal(desk.pay({ member: "M1", cents: 25 }), 50);
  assert.equal(desk.balance({ member: "M1" }), 50);
});

// Feature 7: undo

test("R7.1 undo reverses the latest change and returns its action", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(desk.undo(), "lend");
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);
});

test("R7.2 undo goes back one change at a time, then refuses", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "addTool");
  assert.equal(codeOf(() => desk.undo()), "nothing-to-undo");
  assert.deepEqual(desk.tools(), []);
});

test("R7.3 an undone change leaves the history, and the undo itself is not added", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.undo();
  assert.deepEqual(desk.history().map((h) => h.action), ["addMember", "addTool"]);
});

test("R7.4 a loaded desk can undo changes made before it was saved", () => {
  const { desk, clock } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  const loaded = createDesk({ today: () => clock.day, saved: desk.save() });
  assert.equal(loaded.undo(), "lend");
  assert.equal(loaded.tools()[0].status, "in");
  assert.equal(desk.tools()[0].status, "out");
});

// Feature 8: borrowing limits

test("R8.1 a member can have three tools at once, and a fourth is refused", () => {
  const { desk } = makeDesk();
  for (const name of ["A", "B", "C", "D"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  for (const tool of ["T1", "T2", "T3"]) desk.lend({ tool, member: "M1" });
  assert.equal(codeOf(() => desk.lend({ tool: "T4", member: "M1" })), "limit");
});

test("R8.2 a member who owes 500 cents or more can't borrow or renew", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addTool({ name: "Tape" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-27";
  desk.lend({ tool: "T2", member: "M1" }); // due 04-03, lent while owing nothing
  clock.day = "2026-03-29"; // T1 is 20 days late = 500 cents
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.balance({ member: "M1" }), 500);
  assert.equal(codeOf(() => desk.lend({ tool: "T3", member: "M1" })), "owes");
  assert.equal(codeOf(() => desk.renew({ tool: "T2" })), "owes");
});

test("R8.3 neither limit stops a member from reserving a tool", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  for (const name of ["Drill", "Saw"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-29";
  desk.giveBack({ tool: "T1" });
  desk.lend({ tool: "T2", member: "M2" });
  desk.reserve({ tool: "T2", member: "M1" });
  assert.deepEqual(desk.queue({ tool: "T2" }), ["M1"]);
});

// Feature 9: closed days

test("R9.1 setClosedDays replaces the list, closedDays sorts it, bad dates are refused", () => {
  const { desk } = makeDesk();
  assert.equal(codeOf(() => desk.setClosedDays({ dates: ["2026-02-30"] })), "bad-date");
  assert.deepEqual(desk.closedDays(), []);
  desk.setClosedDays({ dates: ["2026-03-10", "2026-03-05", "2026-03-10"] });
  assert.deepEqual(desk.closedDays(), ["2026-03-05", "2026-03-10"]);
  desk.setClosedDays({ dates: ["2026-04-01"] });
  assert.deepEqual(desk.closedDays(), ["2026-04-01"]);
});

test("R9.2 a due date that lands on a closed day moves to the next open day", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.setClosedDays({ dates: ["2026-03-09", "2026-03-17"] });
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-10");
  clock.day = "2026-03-05";
  assert.equal(desk.renew({ tool: "T1" }), "2026-03-18"); // 03-17 is closed
});

test("R9.3 closed days are not counted in a late fee", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.setClosedDays({ dates: ["2026-03-10"] });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.balance({ member: "M1" }), 50);
});

test("R9.4 changing the closed days does not move due dates already set", () => {
  const { desk } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.deepEqual(desk.loans(), [{ tool: "T1", member: "M1", due: "2026-03-09" }]);
});

// Feature 10: retiring tools

test("R10.1 a retired tool leaves tools(), is refused everywhere, and its id is not reused", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.retireTool({ tool: "T1" });
  assert.deepEqual(desk.tools(), []);
  desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M1" })), "retired");
  assert.equal(codeOf(() => desk.retireTool({ tool: "T1" })), "retired");
  assert.equal(codeOf(() => desk.renameTool({ tool: "T1", name: "x" })), "retired");
  assert.equal(desk.addTool({ name: "Saw" }), "T2");
});

test("R10.2 an out tool can't be retired, but a held tool can", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  assert.equal(codeOf(() => desk.retireTool({ tool: "T1" })), "already-out");
  desk.lend({ tool: "T2", member: "M1" });
  desk.reserve({ tool: "T2", member: "M2" });
  desk.giveBack({ tool: "T2" });
  assert.equal(desk.tools().find((t) => t.id === "T2").status, "held");
  desk.retireTool({ tool: "T2" });
  assert.deepEqual(desk.tools().map((t) => t.id), ["T1"]);
});

// Feature 11: finding tools

const shelf = () => {
  const { desk } = makeDesk();
  for (const name of ["Cordless Drill", "Drill press", "Hand saw", "Drill bits", "Café table"]) {
    desk.addTool({ name });
  }
  desk.addMember({ name: "Ana" });
  return desk;
};

test("R11.1 findTools ignores capitals, accents and spaces around the text", () => {
  const desk = shelf();
  assert.deepEqual(
    desk.findTools({ text: "  DRILL " }).map((t) => t.id),
    ["T4", "T2", "T1"],
  );
  assert.deepEqual(desk.findTools({ text: "cafe" }), [{ id: "T5", name: "Café table", status: "in" }]);
});

test("R11.2 findTools can filter by status, and either argument can be left out", () => {
  const desk = shelf();
  desk.lend({ tool: "T2", member: "M1" });
  assert.deepEqual(desk.findTools({ text: "drill", status: "out" }), [
    { id: "T2", name: "Drill press", status: "out" },
  ]);
  assert.equal(desk.findTools({ status: "in" }).length, 4);
  assert.equal(desk.findTools({}).length, 5);
});

test("R11.3 names that start with the text come first, each group alphabetical", () => {
  const desk = shelf();
  assert.deepEqual(
    desk.findTools({ text: "drill" }).map((t) => t.name),
    ["Drill bits", "Drill press", "Cordless Drill"],
  );
});

// Feature 12: holds that run out

test("R12.1-12.3 a hold passes on after three days, the tool goes to in, and no history entry is made", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" }); // held for M2 until 03-05
  clock.day = "2026-03-05";
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M2", "M3"]);
  clock.day = "2026-03-06"; // M2 loses the place; M3 holds until 03-09
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M3"]);
  assert.equal(desk.tools()[0].status, "held");
  const before = desk.history().length;
  clock.day = "2026-03-09";
  assert.equal(desk.tools()[0].status, "held");
  clock.day = "2026-03-10"; // M3 loses the place; nobody left
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
  assert.equal(desk.history().length, before);
});

test("R12.1 many days later, the line runs out in one go", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" });
  clock.day = "2026-03-20";
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
});

test("R12.4 when the holder cancels, the tool is held for the next in line for three days from today", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" });
  clock.day = "2026-03-04";
  desk.cancelReservation({ tool: "T1", member: "M2" });
  clock.day = "2026-03-07";
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M3"]);
  clock.day = "2026-03-08";
  assert.equal(desk.tools()[0].status, "in");
});

// Feature 13: pausing members

test("R13.1 a paused member can't borrow, renew or reserve, but can return and pay", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addTool({ name: "Tape" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.lend({ tool: "T2", member: "M2" });
  desk.pauseMember({ member: "M1" });
  assert.deepEqual(desk.members(), [
    { id: "M1", name: "Ana", paused: true },
    { id: "M2", name: "Ben", paused: false },
  ]);
  assert.equal(codeOf(() => desk.lend({ tool: "T3", member: "M1" })), "paused");
  assert.equal(codeOf(() => desk.renew({ tool: "T1" })), "paused");
  assert.equal(codeOf(() => desk.reserve({ tool: "T2", member: "M1" })), "paused");
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" }); // 75 owed, and returning is allowed
  assert.equal(desk.pay({ member: "M1", cents: 25 }), 50); // paying is allowed
});

test("R13.2 pausing twice and resuming a member who isn't paused are refused", () => {
  const { desk } = makeDesk();
  desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.resumeMember({ member: "M1" })), "not-paused");
  desk.pauseMember({ member: "M1" });
  assert.equal(codeOf(() => desk.pauseMember({ member: "M1" })), "already-paused");
  desk.resumeMember({ member: "M1" });
  assert.equal(desk.members()[0].paused, false);
});

test("R13.3 a hold skips paused members, who keep their place", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.pauseMember({ member: "M2" });
  desk.giveBack({ tool: "T1" });
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M2", "M3"]);
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M2" })), "paused");
  assert.equal(desk.lend({ tool: "T1", member: "M3" }), "2026-03-09");
});

test("R13.3 when everyone in line is paused, the tool is in and a free member can borrow it", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.pauseMember({ member: "M2" });
  desk.giveBack({ tool: "T1" });
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool: "T1", member: "M3" }), "2026-03-09");
});

test("R13.3 resuming a member while the tool is in holds it for them", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.pauseMember({ member: "M2" });
  desk.giveBack({ tool: "T1" });
  desk.resumeMember({ member: "M2" });
  assert.equal(desk.tools()[0].status, "held");
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M3" })), "held");
  assert.equal(desk.lend({ tool: "T1", member: "M2" }), "2026-03-09");
});

test("R13.4 pausing the holder passes the hold on for three days from today", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" }); // held for M2 until 03-05
  clock.day = "2026-03-03";
  desk.pauseMember({ member: "M2" }); // held for M3 until 03-06
  clock.day = "2026-03-06";
  assert.equal(desk.tools()[0].status, "held");
  clock.day = "2026-03-07";
  assert.equal(desk.tools()[0].status, "in");
});

test("R13.4 resuming a member never takes a hold away from someone else", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M3" });
  desk.giveBack({ tool: "T1" }); // held for M2
  desk.pauseMember({ member: "M3" });
  desk.resumeMember({ member: "M3" });
  assert.equal(codeOf(() => desk.lend({ tool: "T1", member: "M3" })), "held");
  assert.equal(desk.lend({ tool: "T1", member: "M2" }), "2026-03-09");
});

// Feature 14: renaming

test("R14.1 renames trim the name and refuse an empty one", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.renameTool({ tool: "T1", name: "  Hammer  " });
  desk.renameMember({ member: "M1", name: " Anna " });
  assert.equal(desk.tools()[0].name, "Hammer");
  assert.equal(desk.members()[0].name, "Anna");
  assert.equal(codeOf(() => desk.renameTool({ tool: "T1", name: "   " })), "bad-name");
  assert.equal(codeOf(() => desk.renameMember({ member: "M1", name: "" })), "bad-name");
});

test("R14.2 a lend in the history keeps the names it had at the time", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.renameTool({ tool: "T1", name: "Hammer" });
  desk.renameMember({ member: "M1", name: "Anna" });
  const lend = desk.history().find((h) => h.action === "lend");
  assert.equal(lend.tool, "Drill");
  assert.equal(lend.member, "Ana");
});

// Feature 15: households

test("R15.1 linkMembers joins a household, and whoever is in one joins too", () => {
  const { desk } = makeDesk();
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.linkMembers({ members: ["M1", "M2"] });
  assert.deepEqual(desk.household({ member: "M2" }), ["M1", "M2"]);
  desk.linkMembers({ members: ["M2", "M3"] });
  assert.deepEqual(desk.household({ member: "M1" }), ["M1", "M2", "M3"]);
  assert.deepEqual(desk.household({ member: "M3" }), ["M1", "M2", "M3"]);
});

test("R15.2 the three-tool limit is shared by the household", () => {
  const { desk } = makeDesk();
  for (const name of ["A", "B", "C", "D"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.linkMembers({ members: ["M1", "M2"] });
  desk.lend({ tool: "T1", member: "M1" });
  desk.lend({ tool: "T2", member: "M1" });
  desk.lend({ tool: "T3", member: "M2" });
  assert.equal(codeOf(() => desk.lend({ tool: "T4", member: "M2" })), "limit");
});

test("R15.3 what a household owes is added up for borrowing", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.linkMembers({ members: ["M1", "M2"] });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-29";
  desk.giveBack({ tool: "T1" }); // 500 owed by M1
  assert.equal(codeOf(() => desk.lend({ tool: "T2", member: "M2" })), "owes");
});

// Feature 16: merging duplicate members

test("R16.1 mergeMembers moves loans and what is owed, and removes the member", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ana again" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.lend({ tool: "T2", member: "M2" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.loans().map((l) => l.member), ["M1", "M1"]);
  assert.deepEqual(desk.members().map((m) => m.id), ["M1"]);
  assert.equal(codeOf(() => desk.balance({ member: "M2" })), "not-found");
});

test("R16.2 places in line move: the earlier place is kept, and a hold moves to the merged member", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: "T1", member: "M3" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.reserve({ tool: "T1", member: "M1" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M1"]);

  desk.addMember({ name: "Dee" }); // M4, who is not merged in the first part
  desk.lend({ tool: "T2", member: "M3" });
  desk.reserve({ tool: "T2", member: "M4" });
  desk.giveBack({ tool: "T2" }); // held for M4
  desk.mergeMembers({ from: "M4", into: "M1" });
  assert.equal(desk.tools().find((t) => t.id === "T2").status, "held");
  assert.equal(desk.lend({ tool: "T2", member: "M1" }), "2026-03-09");
});

test("R16.3 a place in line is dropped if its member has the tool on loan", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.reserve({ tool: "T1", member: "M2" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
});

test("R16.4 merging a member into themselves is refused", () => {
  const { desk } = makeDesk();
  desk.addMember({ name: "Ana" });
  assert.equal(codeOf(() => desk.mergeMembers({ from: "M1", into: "M1" })), "same-member");
});

// Feature 17: lending several at once

test("R17.1 lendMany lends all or none", () => {
  const { desk } = makeDesk();
  for (const name of ["A", "B", "C"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T2", member: "M2" });
  assert.equal(codeOf(() => desk.lendMany({ tools: ["T1", "T2"], member: "M1" })), "already-out");
  assert.equal(desk.tools().find((t) => t.id === "T1").status, "in");
  assert.equal(desk.lendMany({ tools: ["T1", "T3"], member: "M1" }), "2026-03-09");
  assert.equal(desk.tools().find((t) => t.id === "T3").status, "out");
});

test("R17.1 lendMany applies the limit to the whole batch", () => {
  const { desk } = makeDesk();
  for (const name of ["A", "B", "C", "D"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  assert.equal(
    codeOf(() => desk.lendMany({ tools: ["T1", "T2", "T3", "T4"], member: "M1" })),
    "limit",
  );
  assert.deepEqual(desk.loans(), []);
});

test("R17.2 lendMany is one history entry, and one undo reverses all of it", () => {
  const { desk } = makeDesk();
  for (const name of ["A", "B", "C"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.lendMany({ tools: ["T1", "T2", "T3"], member: "M1" });
  assert.equal(desk.history().filter((h) => h.action === "lendMany").length, 1);
  assert.equal(desk.undo(), "lendMany");
  assert.ok(desk.tools().every((t) => t.status === "in"));
  assert.deepEqual(desk.loans(), []);
});

// Feature 18: statements

test("R18.1 statement lists fees and payments, oldest first, with the balance after each", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: "T1", member: "M1" });
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" });
  clock.day = "2026-03-13";
  desk.pay({ member: "M1", cents: 25 });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 75 },
    { date: "2026-03-13", kind: "payment", cents: 25, balance: 50 },
  ]);
});

test("R18.2 after a merge the statement has both members' lines in date order", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.lend({ tool: "T2", member: "M2" });
  clock.day = "2026-03-10";
  desk.giveBack({ tool: "T2" }); // 25 for M2
  clock.day = "2026-03-12";
  desk.giveBack({ tool: "T1" }); // 75 for M1
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-10", kind: "fee", cents: 25, balance: 25 },
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 100 },
  ]);
});

// Feature 19: usage report

test("R19.1 usage counts loans started in the range, most used first, unused tools left out", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  for (const name of ["Drill", "Saw", "Tape"]) desk.addTool({ name });
  for (const name of ["Ana", "Ben"]) desk.addMember({ name });
  desk.addMember({ name: "Cy" });
  desk.lend({ tool: "T1", member: "M1" });
  desk.giveBack({ tool: "T1" });
  desk.lend({ tool: "T3", member: "M3" });
  desk.undo(); // the loan of T3 is undone, so it is not counted
  clock.day = "2026-03-03";
  desk.lend({ tool: "T2", member: "M2" });
  clock.day = "2026-03-04";
  desk.giveBack({ tool: "T2" });
  desk.retireTool({ tool: "T2" }); // retired tools still count
  desk.lend({ tool: "T1", member: "M1" });
  desk.giveBack({ tool: "T1" });
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [
    { tool: "T1", loans: 2 },
    { tool: "T2", loans: 1 },
  ]);
  assert.deepEqual(desk.usage({ from: "2026-03-03", to: "2026-03-03" }), [{ tool: "T2", loans: 1 }]);
});

test("R19.1 a from date after the to date is refused", () => {
  const { desk } = makeDesk();
  assert.equal(codeOf(() => desk.usage({ from: "2026-03-31", to: "2026-03-01" })), "bad-date");
});

test("R19.2 each tool in a lendMany counts once, and a renewal counts for nothing", () => {
  const { desk, clock } = makeDesk("2026-03-02");
  for (const name of ["A", "B"]) desk.addTool({ name });
  desk.addMember({ name: "Ana" });
  desk.lendMany({ tools: ["T1", "T2"], member: "M1" });
  clock.day = "2026-03-04";
  desk.renew({ tool: "T1" });
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [
    { tool: "T1", loans: 1 },
    { tool: "T2", loans: 1 },
  ]);
});

// Feature 20: importing tools

test("R20.1 importTools adds the first column of each line, with quoted names and empty lines skipped", () => {
  const { desk } = makeDesk();
  const ids = desk.importTools({
    csv: 'Drill\n"Saw, hand"\n\n"Tape ""Yellow"""\r\nLamp,25W\n',
  });
  assert.deepEqual(ids, ["T1", "T2", "T3", "T4"]);
  assert.deepEqual(
    desk.tools().map((t) => t.name),
    ["Drill", "Saw, hand", 'Tape "Yellow"', "Lamp"],
  );
});

test("R20.2 names already in the library or earlier in the file are skipped, ignoring case and spaces; retired ones don't count", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.retireTool({ tool: "T2" });
  const ids = desk.importTools({ csv: "  drill \nSAW\nLamp\nlamp\nSaw" });
  assert.deepEqual(ids, ["T3", "T4"]);
  assert.deepEqual(desk.tools().map((t) => t.name), ["Drill", "SAW", "Lamp"]);
});

test("R20.3 an unclosed quote is refused with nothing added", () => {
  const { desk } = makeDesk();
  desk.addTool({ name: "Drill" });
  assert.equal(codeOf(() => desk.importTools({ csv: 'Saw\n"Lamp' })), "bad-csv");
  assert.deepEqual(desk.tools().map((t) => t.name), ["Drill"]);
  assert.equal(desk.history().length, 1);
});

test("R20.3 an import is one change, and one undo reverses it", () => {
  const { desk } = makeDesk();
  desk.importTools({ csv: "Drill\nSaw\nLamp" });
  assert.equal(desk.history().filter((h) => h.action === "importTools").length, 1);
  assert.equal(desk.undo(), "importTools");
  assert.deepEqual(desk.tools(), []);
});
