import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

test("R20.1: importTools adds the first column of each line and returns the new ids", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const csv = 'Drill,extra,stuff\r\n"Saw, hand",x\n\n"Tape ""Blue""",y\nLadder\r\n';
  assert.deepEqual(desk.importTools({ csv }), ["T1", "T2", "T3", "T4"]);
  assert.deepEqual(desk.tools(), [
    { id: "T1", name: "Drill", status: "in" },
    { id: "T2", name: "Saw, hand", status: "in" },
    { id: "T3", name: 'Tape "Blue"', status: "in" },
    { id: "T4", name: "Ladder", status: "in" },
  ]);
});

test("R20.2: a name the library or an earlier line has is skipped; capitals and outer spaces do not matter; retired tools do not count", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.retireTool({ tool: "T2" });
  const ids = desk.importTools({ csv: '  drill ,\n"SAW"\nLadder\n" ladder "\nHammer\nhammer\n' });
  assert.deepEqual(ids, ["T3", "T4", "T5"]);
  assert.deepEqual(desk.tools().map((tool) => tool.name), ["Drill", "SAW", "Ladder", "Hammer"]);
});

test("R20.3: an unclosed quote is refused with bad-csv and adds nothing; an import is one history entry and one undo", () => {
  const now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addTool({ name: "Drill" });
  const before = desk.save();
  assert.throws(() => desk.importTools({ csv: 'Saw\n"Ladder\nHammer' }), { code: "bad-csv" });
  assert.equal(desk.save(), before);
  assert.equal(desk.history().length, 1);

  assert.deepEqual(desk.importTools({ csv: 'Saw\nLadder\n"Hammer, large"\n' }), ["T2", "T3", "T4"]);
  assert.deepEqual(desk.history()[0], { action: "importTools", date: now });
  assert.equal(desk.history().length, 2);
  assert.equal(desk.undo(), "importTools");
  assert.deepEqual(desk.tools().map((tool) => tool.name), ["Drill"]);
  assert.equal(desk.history().length, 1);
});

test("R19.1: usage counts loans started between two dates, both included, most used first then by tool number", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  desk.addTool({ name: "Unused" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: t2, member: "M1" });
  desk.giveBack({ tool: t2 });
  now = "2026-03-03";
  desk.lend({ tool: t1, member: "M1" });
  desk.giveBack({ tool: t1 });
  now = "2026-03-04";
  desk.lend({ tool: t2, member: "M2" });
  desk.giveBack({ tool: t2 });
  now = "2026-03-05";
  desk.lend({ tool: t3, member: "M1" });
  desk.giveBack({ tool: t3 });

  assert.deepEqual(desk.usage({ from: "2026-03-02", to: "2026-03-04" }), [
    { tool: "T2", loans: 2 },
    { tool: "T1", loans: 1 },
  ]);
  assert.deepEqual(desk.usage({ from: "2026-03-03", to: "2026-03-05" }), [
    { tool: "T1", loans: 1 },
    { tool: "T2", loans: 1 },
    { tool: "T3", loans: 1 },
  ]);
  assert.deepEqual(desk.usage({ from: "2026-03-02", to: "2026-03-02" }), [{ tool: "T2", loans: 1 }]);
  assert.deepEqual(desk.usage({ from: "2026-04-01", to: "2026-04-30" }), []);

  // The count survives a save and a load.
  const copy = createDesk({ today: () => now, saved: desk.save() });
  assert.deepEqual(copy.usage({ from: "2026-03-02", to: "2026-03-04" }), [
    { tool: "T2", loans: 2 },
    { tool: "T1", loans: 1 },
  ]);
});

test("R19.1: usage refuses a from date after the to date with bad-date", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.throws(() => desk.usage({ from: "2026-03-05", to: "2026-03-02" }), { code: "bad-date" });
  assert.throws(() => desk.usage({ from: "2026-02-30", to: "2026-03-02" }), { code: "bad-date" });
});

test("R19.2: retired tools are counted, undone loans are not, a renewal counts as none", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  desk.addMember({ name: "Ana" });
  // Two tools in one lendMany: two loans.
  desk.lendMany({ tools: [t1, t2], member: "M1" });
  now = "2026-03-03";
  desk.renew({ tool: t1 });
  now = "2026-03-04";
  desk.giveBack({ tool: t1 });
  desk.giveBack({ tool: t2 });
  now = "2026-03-05";
  desk.lend({ tool: t3, member: "M1" });
  assert.equal(desk.undo(), "lend");
  now = "2026-03-06";
  desk.lend({ tool: t1, member: "M1" });
  desk.giveBack({ tool: t1 });
  // Retired after its second loan; it is still counted.
  desk.retireTool({ tool: t1 });

  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [
    { tool: "T1", loans: 2 },
    { tool: "T2", loans: 1 },
  ]);
});

test("R19.2: a refused lendMany counts nothing, and an undone lendMany counts nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: "M1" });
  assert.throws(() => desk.lendMany({ tools: [t2, t1], member: "M2" }), { code: "already-out" });
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [{ tool: "T1", loans: 1 }]);
  desk.lendMany({ tools: [t2, t3], member: "M2" });
  assert.equal(desk.undo(), "lendMany");
  assert.deepEqual(desk.usage({ from: "2026-03-01", to: "2026-03-31" }), [{ tool: "T1", loans: 1 }]);
});

test("R18.1: statement lists fees and payments oldest first with the balance after each; an on-time return adds no line", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: "M1" });
  now = "2026-03-09";
  desk.giveBack({ tool: t1 });
  assert.deepEqual(desk.statement({ member: "M1" }), []);
  desk.lend({ tool: t2, member: "M1" });
  now = "2026-03-19";
  desk.giveBack({ tool: t2 });
  now = "2026-03-20";
  desk.pay({ member: "M1", cents: 30 });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-19", kind: "fee", cents: 75, balance: 75 },
    { date: "2026-03-20", kind: "payment", cents: 30, balance: 45 },
  ]);
  assert.equal(desk.balance({ member: "M1" }), 45);
});

test("R18.1: refused calls add no line, and undo takes a line back", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: "M1" });
  now = "2026-03-12";
  desk.giveBack({ tool: t1 });
  const before = desk.statement({ member: "M1" });
  assert.deepEqual(before, [{ date: "2026-03-12", kind: "fee", cents: 75, balance: 75 }]);
  assert.throws(() => desk.pay({ member: "M1", cents: 100 }), { code: "too-much" });
  assert.throws(() => desk.pay({ member: "M1", cents: 0 }), { code: "bad-amount" });
  assert.throws(() => desk.statement({ member: "M9" }), { code: "not-found" });
  assert.deepEqual(desk.statement({ member: "M1" }), before);
  desk.pay({ member: "M1", cents: 75 });
  assert.equal(desk.statement({ member: "M1" }).length, 2);
  assert.equal(desk.undo(), "pay");
  assert.deepEqual(desk.statement({ member: "M1" }), before);
  assert.equal(desk.undo(), "giveBack");
  assert.deepEqual(desk.statement({ member: "M1" }), []);
});

test("R18.1: a statement survives save and load, and changing what it returned changes nothing", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.lend({ tool: t1, member: "M1" });
  now = "2026-03-12";
  desk.giveBack({ tool: t1 });
  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.deepEqual(loaded.statement({ member: "M1" }), desk.statement({ member: "M1" }));
  const copy = desk.statement({ member: "M1" });
  copy[0].cents = 1;
  copy.push({ date: "2026-03-13", kind: "payment", cents: 5, balance: 0 });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 75 },
  ]);
});

test("R18.2: after a merge the statement has both members' lines in date order, with the balance worked out again", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: "M1" });
  desk.lend({ tool: t2, member: "M2" });
  now = "2026-03-11";
  desk.giveBack({ tool: t2 });
  now = "2026-03-12";
  desk.giveBack({ tool: t1 });
  now = "2026-03-13";
  desk.pay({ member: "M2", cents: 50 });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-11", kind: "fee", cents: 50, balance: 50 },
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 125 },
    { date: "2026-03-13", kind: "payment", cents: 50, balance: 75 },
  ]);
  assert.equal(desk.balance({ member: "M1" }), 75);
  assert.throws(() => desk.statement({ member: "M2" }), { code: "not-found" });
  desk.undo();
  assert.deepEqual(desk.statement({ member: "M2" }), [
    { date: "2026-03-11", kind: "fee", cents: 50, balance: 50 },
    { date: "2026-03-13", kind: "payment", cents: 50, balance: 0 },
  ]);
});

test("R17.1: lendMany lends every tool to the member and returns the due date seven days out", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  assert.equal(desk.lendMany({ tools: [t1, t2], member: "M1" }), "2026-03-09");
  assert.deepEqual(desk.tools().map((tool) => tool.status), ["out", "out"]);
  assert.deepEqual(desk.loans(), [
    { tool: t1, member: "M1", due: "2026-03-09" },
    { tool: t2, member: "M1", due: "2026-03-09" },
  ]);
});

test("R17.1: if any tool cannot be lent, none is, and the desk is unchanged", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: t2, member: "M2" });
  const toolsBefore = desk.tools();
  const loansBefore = desk.loans();
  const historyBefore = desk.history();
  assert.throws(() => desk.lendMany({ tools: [t1, t2, t3], member: "M1" }), { code: "already-out" });
  assert.throws(() => desk.lendMany({ tools: [t1, "T9"], member: "M1" }), { code: "not-found" });
  assert.throws(() => desk.lendMany({ tools: [t1, t1], member: "M1" }), { code: "already-out" });
  assert.throws(() => desk.lendMany({ tools: [t1], member: "M9" }), { code: "not-found" });
  assert.throws(() => desk.lendMany({ tools: [], member: "M1" }), { code: "bad-tools" });
  assert.deepEqual(desk.tools(), toolsBefore);
  assert.deepEqual(desk.loans(), loansBefore);
  assert.deepEqual(desk.history(), historyBefore);
});

test("R17.1: the limit of three counts the whole batch: a fourth is refused with limit and none is lent", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tools = [1, 2, 3, 4].map((i) => desk.addTool({ name: `Tool ${i}` }));
  desk.addMember({ name: "Ana" });
  assert.throws(() => desk.lendMany({ tools, member: "M1" }), { code: "limit" });
  assert.deepEqual(desk.loans(), []);
  assert.ok(desk.tools().every((tool) => tool.status === "in"));
  assert.equal(desk.lendMany({ tools: tools.slice(0, 3), member: "M1" }), "2026-03-09");
  assert.throws(() => desk.lendMany({ tools: [tools[3]], member: "M1" }), { code: "limit" });
});

test("R17.2: lendMany is one history entry, and one undo reverses all of it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  desk.lendMany({ tools: [t1, t2], member: "M1" });
  const actions = desk.history().map((entry) => entry.action);
  assert.deepEqual(actions, ["lendMany", "addMember", "addTool", "addTool"]);
  assert.equal(desk.undo(), "lendMany");
  assert.ok(desk.tools().every((tool) => tool.status === "in"));
  assert.deepEqual(desk.loans(), []);
  assert.equal(desk.history()[0].action, "addMember");
});

test("R16.1: mergeMembers moves loans and what is owed to the other member, and the merged member is gone", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.addMember({ name: "Cy" });
  desk.lend({ tool: t1, member: "M1" });
  desk.lend({ tool: t2, member: "M2" });
  now = "2026-03-12";
  desk.giveBack({ tool: t2 }); // three days late: 75 cents owed by M2
  desk.lend({ tool: t3, member: "M2" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.members().map((member) => member.id), ["M1", "M3"]);
  assert.throws(() => desk.balance({ member: "M2" }), { code: "not-found" });
  assert.throws(() => desk.lend({ tool: t2, member: "M2" }), { code: "not-found" });
  assert.equal(desk.balance({ member: "M1" }), 75);
  assert.deepEqual(desk.loans(), [
    { tool: t1, member: "M1", due: "2026-03-09" },
    { tool: t3, member: "M1", due: "2026-03-19" },
  ]);
});

test("R16.1: the household of the merged member joins the other member, without the merged one", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (let i = 1; i <= 4; i++) desk.addMember({ name: `P${i}` });
  desk.linkMembers({ members: ["M2", "M3"] });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.household({ member: "M1" }), ["M1", "M3"]);
  assert.deepEqual(desk.household({ member: "M3" }), ["M1", "M3"]);
  assert.throws(() => desk.household({ member: "M2" }), { code: "not-found" });
});

test("R16.2: where both were waiting for a tool the earlier place is kept, whichever of them it was", () => {
  const line = (from, into) => {
    const desk = createDesk({ today: () => "2026-03-02" });
    const t1 = desk.addTool({ name: "Drill" });
    for (const name of ["Ana", "Ben", "Cy", "Dee"]) desk.addMember({ name });
    desk.lend({ tool: t1, member: "M4" });
    desk.reserve({ tool: t1, member: "M2" });
    desk.reserve({ tool: t1, member: "M1" });
    desk.reserve({ tool: t1, member: "M3" });
    desk.mergeMembers({ from, into });
    return desk.queue({ tool: t1 });
  };
  // Line is M2, M1, M3. M1 is the later of the two, so M3 keeps the place M1 had.
  assert.deepEqual(line("M1", "M3"), ["M2", "M3"]);
  // M2 is the earlier, so M3 keeps M2's place and M1 is still behind.
  assert.deepEqual(line("M2", "M3"), ["M3", "M1"]);
});

test("R16.2: a tool held for from is held for into", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: t1, member: "M3" });
  desk.reserve({ tool: t1, member: "M1" });
  desk.reserve({ tool: t1, member: "M2" });
  desk.giveBack({ tool: t1 }); // held for M1
  desk.mergeMembers({ from: "M1", into: "M2" });
  assert.equal(desk.tools().find((tool) => tool.id === t1).status, "held");
  assert.throws(() => desk.lend({ tool: t1, member: "M3" }), { code: "held" });
  assert.equal(desk.lend({ tool: t1, member: "M2" }), "2026-03-09");
});

test("R16.3: a place in line for a tool the other member has on loan is dropped", () => {
  // The one with the loan is merged into the one waiting.
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  desk.lend({ tool: t1, member: "M1" });
  desk.reserve({ tool: t1, member: "M2" });
  desk.mergeMembers({ from: "M1", into: "M2" });
  assert.deepEqual(desk.queue({ tool: t1 }), []);
  assert.deepEqual(desk.loans(), [{ tool: t1, member: "M2", due: "2026-03-09" }]);

  // The one waiting is merged into the one with the loan.
  const other = createDesk({ today: () => "2026-03-02" });
  const t2 = other.addTool({ name: "Saw" });
  other.addMember({ name: "Ana" });
  other.addMember({ name: "Ben" });
  other.lend({ tool: t2, member: "M2" });
  other.reserve({ tool: t2, member: "M1" });
  other.mergeMembers({ from: "M1", into: "M2" });
  assert.deepEqual(other.queue({ tool: t2 }), []);
});

test("R16.4: merging a member into themselves is refused with same-member, and changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" });
  assert.throws(() => desk.mergeMembers({ from: "M1", into: "M1" }), { code: "same-member" });
  assert.deepEqual(desk.members().map((member) => member.id), ["M1"]);
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addMember"]);
});

test("R16: unknown members are not-found; a merge is in the history; undo brings the member back; new ids are never reused", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: t1, member: "M2" });
  assert.throws(() => desk.mergeMembers({ from: "M9", into: "M1" }), { code: "not-found" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.equal(desk.history()[0].action, "mergeMembers");
  assert.equal(desk.addMember({ name: "Dee" }), "M4");
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "mergeMembers");
  assert.deepEqual(desk.members().map((member) => member.id), ["M1", "M2", "M3"]);
  assert.deepEqual(desk.loans(), [{ tool: t1, member: "M2", due: "2026-03-09" }]);
});

test("R16: a merged desk saves and loads the same way", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const t1 = desk.addTool({ name: "Drill" });
  for (const name of ["Ana", "Ben", "Cy"]) desk.addMember({ name });
  desk.lend({ tool: t1, member: "M2" });
  desk.mergeMembers({ from: "M2", into: "M1" });
  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.members(), desk.members());
  assert.deepEqual(loaded.loans(), desk.loans());
  assert.equal(loaded.addMember({ name: "Dee" }), "M4");
});

test("R15.1: linkMembers puts members in one household, listed in number order, and joins whole households", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (let i = 1; i <= 10; i++) desk.addMember({ name: `P${i}` });
  assert.deepEqual(desk.household({ member: "M1" }), ["M1"]);
  desk.linkMembers({ members: ["M10", "M2"] });
  assert.deepEqual(desk.household({ member: "M10" }), ["M2", "M10"]);
  desk.linkMembers({ members: ["M5", "M1"] });
  assert.deepEqual(desk.household({ member: "M5" }), ["M1", "M5"]);
  // M2's household (with M10) joins the one that already has M1 and M5, whole.
  desk.linkMembers({ members: ["M5", "M2"] });
  for (const id of ["M1", "M2", "M5", "M10"]) {
    assert.deepEqual(desk.household({ member: id }), ["M1", "M2", "M5", "M10"]);
  }
  assert.deepEqual(desk.household({ member: "M3" }), ["M3"]);
});

test("R15.1: unknown member is not-found, empty list is bad-members; refusals change nothing; undo takes the link back", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" });
  desk.addMember({ name: "Ben" });
  assert.throws(() => desk.linkMembers({ members: ["M1", "M9"] }), { code: "not-found" });
  assert.throws(() => desk.linkMembers({ members: [] }), { code: "bad-members" });
  assert.throws(() => desk.household({ member: "M9" }), { code: "not-found" });
  assert.deepEqual(desk.household({ member: "M1" }), ["M1"]);
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addMember", "addMember"]);
  desk.linkMembers({ members: ["M1", "M2"] });
  assert.deepEqual(desk.household({ member: "M2" }), ["M1", "M2"]);
  assert.equal(desk.undo(), "linkMembers");
  assert.deepEqual(desk.household({ member: "M2" }), ["M2"]);
  assert.deepEqual(desk.household({ member: "M1" }), ["M1"]);
  desk.linkMembers({ members: ["M1", "M2"] });
  const again = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(again.household({ member: "M2" }), ["M1", "M2"]);
});

test("R15.2: a household shares the limit of three tools out at once", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tools = ["A", "B", "C", "D"].map((name) => desk.addTool({ name }));
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  desk.addMember({ name: "Cy" }); // M3
  desk.linkMembers({ members: ["M1", "M2"] });
  desk.lend({ tool: tools[0], member: "M1" });
  desk.lend({ tool: tools[1], member: "M2" });
  desk.lend({ tool: tools[2], member: "M1" });
  assert.throws(() => desk.lend({ tool: tools[3], member: "M2" }), { code: "limit" });
  // Cy is not in the household, so has a limit of their own.
  desk.lend({ tool: tools[3], member: "M3" });
  desk.giveBack({ tool: tools[1] });
  desk.lend({ tool: tools[1], member: "M2" });
  assert.equal(desk.loans().length, 4);
});

test("R15.3: what a household owes is added up; at 500 cents nobody in it can borrow or renew", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  desk.addMember({ name: "Cy" }); // M3
  desk.linkMembers({ members: ["M1", "M2"] });
  desk.lend({ tool: drill, member: "M1" }); // due 2026-03-09
  now = "2026-03-27";
  desk.lend({ tool: saw, member: "M2" }); // due 2026-04-03
  now = "2026-03-29";
  desk.giveBack({ tool: drill }); // 20 days late: 500 cents on Ana
  assert.equal(desk.balance({ member: "M1" }), 500);
  assert.equal(desk.balance({ member: "M2" }), 0);
  now = "2026-03-30";
  assert.throws(() => desk.lend({ tool: ladder, member: "M2" }), { code: "owes" });
  assert.throws(() => desk.renew({ tool: saw }), { code: "owes" });
  // Cy is not in the household and can still borrow.
  desk.lend({ tool: ladder, member: "M3" });
  // Paying part brings the household under 500 again.
  desk.pay({ member: "M1", cents: 25 });
  assert.equal(desk.renew({ tool: saw }), "2026-04-10");
});

test("R14.1: renameTool and renameMember change names, drop spaces around them, refuse empty names with bad-name", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.renameTool({ tool: drill, name: "  Big Drill  " });
  desk.renameMember({ member: ana, name: "\tAna Lopez " });
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Big Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana Lopez", paused: false }]);
  assert.throws(() => desk.renameTool({ tool: drill, name: "   " }), { code: "bad-name" });
  assert.throws(() => desk.renameMember({ member: ana, name: "" }), { code: "bad-name" });
  assert.throws(() => desk.renameTool({ tool: "T9", name: "X" }), { code: "not-found" });
  assert.equal(desk.tools()[0].name, "Big Drill");
  assert.equal(desk.members()[0].name, "Ana Lopez");
  assert.deepEqual(desk.history().map((entry) => entry.action), ["renameMember", "renameTool", "addMember", "addTool"]);
  desk.undo();
  assert.equal(desk.tools()[0].name, "Big Drill");
  assert.equal(desk.members()[0].name, "Ana");
});

test("R14.2: a lend entry keeps the tool and member names from the time, even after renaming", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });
  desk.renameTool({ tool: drill, name: "Hammer" });
  desk.renameMember({ member: ana, name: "Anna" });
  const lend = desk.history().find((entry) => entry.action === "lend");
  assert.deepEqual(lend, { action: "lend", date: "2026-03-02", tool: "Drill", member: "Ana" });
  const saved = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(saved.history().find((entry) => entry.action === "lend"), lend);
});

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana", paused: false }]);
});

test("R13.1: a paused member cannot borrow, renew or reserve, but can return and pay; members shows paused", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool: saw, member: ana }); // due 2026-03-09
  desk.lend({ tool: drill, member: ben });
  desk.pauseMember({ member: ana });
  assert.deepEqual(desk.members(), [
    { id: "M1", name: "Ana", paused: true },
    { id: "M2", name: "Ben", paused: false },
  ]);
  assert.throws(() => desk.renew({ tool: saw }), { code: "paused" });
  assert.throws(() => desk.reserve({ tool: drill, member: ana }), { code: "paused" });
  const ladder = desk.addTool({ name: "Ladder" });
  assert.throws(() => desk.lend({ tool: ladder, member: ana }), { code: "paused" });
  // Returning is allowed, and a late return can be paid while paused.
  now = "2026-03-12"; // three days late: 75 cents
  desk.giveBack({ tool: saw });
  assert.equal(desk.balance({ member: ana }), 75);
  assert.equal(desk.pay({ member: ana, cents: 75 }), 0);
  assert.equal(desk.balance({ member: ana }), 0);
  desk.resumeMember({ member: ana });
  assert.equal(desk.members()[0].paused, false);
  assert.equal(desk.lend({ tool: ladder, member: ana }), "2026-03-19");
});

test("R13.2: pausing a paused member is already-paused; resuming one who is not is not-paused", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const ana = desk.addMember({ name: "Ana" });
  assert.throws(() => desk.resumeMember({ member: ana }), { code: "not-paused" });
  desk.pauseMember({ member: ana });
  assert.throws(() => desk.pauseMember({ member: ana }), { code: "already-paused" });
  assert.throws(() => desk.pauseMember({ member: "M9" }), { code: "not-found" });
  assert.deepEqual(desk.history().map((h) => h.action), ["pauseMember", "addMember"]);
  desk.resumeMember({ member: ana });
  assert.throws(() => desk.resumeMember({ member: ana }), { code: "not-paused" });
});

test("R13.3: a paused member keeps their place but is passed over; if all in line are paused the tool is in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool: drill, member: ana });
  desk.reserve({ tool: drill, member: ben });
  desk.reserve({ tool: drill, member: cy });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool: drill });
  assert.equal(desk.tools()[0].status, "held");
  assert.throws(() => desk.lend({ tool: drill, member: ben }), { code: "paused" });
  assert.throws(() => desk.lend({ tool: drill, member: dee }), { code: "held" });
  assert.deepEqual(desk.queue({ tool: drill }), ["M2", "M3"]);
  assert.equal(desk.lend({ tool: drill, member: cy }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool: drill }), ["M2"]);

  // Everyone in line paused: the tool is in, and any member who is not paused can borrow it.
  const saw = desk.addTool({ name: "Saw" });
  const eve = desk.addMember({ name: "Eve" });
  const fay = desk.addMember({ name: "Fay" });
  desk.lend({ tool: saw, member: eve });
  desk.reserve({ tool: saw, member: fay });
  desk.pauseMember({ member: fay });
  desk.giveBack({ tool: saw });
  assert.equal(desk.tools().find((t) => t.id === saw).status, "in");
  assert.equal(desk.lend({ tool: saw, member: dee }), "2026-03-09");
});

test("R13.4: pausing the holder passes the hold to the next unpaused in line for three days; resuming takes no hold away", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool: drill, member: ana });
  desk.reserve({ tool: drill, member: ben });
  desk.reserve({ tool: drill, member: cy });
  desk.giveBack({ tool: drill }); // held for Ben until 2026-03-05
  desk.pauseMember({ member: ben }); // now held for Cy until 2026-03-05
  assert.equal(desk.tools()[0].status, "held");
  assert.throws(() => desk.lend({ tool: drill, member: ben }), { code: "paused" });
  assert.equal(desk.lend({ tool: drill, member: cy }), "2026-03-09");
});

test("R13.4: resuming a member who is ahead in line does not take the hold from the one holding it", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool: drill, member: ana });
  desk.reserve({ tool: drill, member: ben });
  desk.reserve({ tool: drill, member: cy });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool: drill }); // held for Cy until 2026-03-05
  desk.resumeMember({ member: ben });
  assert.throws(() => desk.lend({ tool: drill, member: ben }), { code: "held" });
  assert.equal(desk.lend({ tool: drill, member: cy }), "2026-03-09");
});

test("R13: pauses survive save and load, and undo reverses a pause", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const ana = desk.addMember({ name: "Ana" });
  desk.pauseMember({ member: ana });
  const copy = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.equal(copy.members()[0].paused, true);
  assert.equal(desk.undo(), "pauseMember");
  assert.equal(desk.members()[0].paused, false);
  assert.throws(() => desk.resumeMember({ member: ana }), { code: "not-paused" });
});

test("R13.1: pause and resume of the member are kept out of the history when refused", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const ana = desk.addMember({ name: "Ana" });
  assert.throws(() => desk.resumeMember({ member: ana }), { code: "not-paused" });
  assert.deepEqual(desk.history().map((h) => h.action), ["addMember"]);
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
    { action: "lend", date: "2026-03-02", tool: "Drill", member: "Ana" },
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

test("R3.1: save returns a string, and loading gives the same tools, members, loans and history", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool: drill, member: ana });
  now = "2026-03-03";
  desk.lend({ tool: saw, member: ben });

  const text = desk.save();
  assert.equal(typeof text, "string");

  const loaded = createDesk({ today: () => now, saved: text });
  assert.deepEqual(loaded.tools(), desk.tools());
  assert.deepEqual(loaded.members(), desk.members());
  assert.deepEqual(loaded.loans(), desk.loans());
  assert.deepEqual(loaded.history(), desk.history());
});

test("R3.1: saving an empty desk and loading it gives an empty desk", () => {
  const loaded = createDesk({ today: () => "2026-03-02", saved: createDesk({ today: () => "2026-03-02" }).save() });
  assert.deepEqual(loaded.tools(), []);
  assert.deepEqual(loaded.members(), []);
  assert.deepEqual(loaded.loans(), []);
  assert.deepEqual(loaded.history(), []);
});

test("R3.2: a loaded desk carries on as the saved one would, including ids, loans and history", () => {
  let now = "2026-03-02";
  const original = createDesk({ today: () => now });
  const drill = original.addTool({ name: "Drill" });
  const ana = original.addMember({ name: "Ana" });
  original.lend({ tool: drill, member: ana });

  const loaded = createDesk({ today: () => now, saved: original.save() });

  // Same ids continue from where they left off.
  assert.equal(loaded.addTool({ name: "Saw" }), "T2");
  assert.equal(loaded.addMember({ name: "Ben" }), "M2");
  // Existing loan blocks a second lend, and giveBack works on the loaded loan.
  const saw = "T2";
  const ben = "M2";
  assert.throws(() => loaded.lend({ tool: drill, member: ben }), (e) => e instanceof DeskError && e.code === "already-out");
  now = "2026-03-04";
  assert.equal(loaded.lend({ tool: saw, member: ben }), "2026-03-11");
  loaded.giveBack({ tool: drill });
  assert.deepEqual(loaded.loans(), [{ tool: saw, member: ben, due: "2026-03-11" }]);
  assert.deepEqual(
    loaded.history().map((entry) => entry.action),
    ["giveBack", "lend", "addMember", "addTool", "lend", "addMember", "addTool"],
  );
  // The original desk is unaffected by changes to the loaded one.
  assert.deepEqual(original.loans(), [{ tool: drill, member: ana, due: "2026-03-09" }]);
  assert.equal(original.history().length, 3);
});

test("R3.2: refused calls on a loaded desk still change nothing", () => {
  const original = createDesk({ today: () => "2026-03-02" });
  const drill = original.addTool({ name: "Drill" });
  const ana = original.addMember({ name: "Ana" });
  original.lend({ tool: drill, member: ana });

  const loaded = createDesk({ today: () => "2026-03-02", saved: original.save() });
  assert.throws(() => loaded.giveBack({ tool: "T9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.deepEqual(loaded.history(), original.history());
  assert.deepEqual(loaded.loans(), original.loans());
});

test("R3.3: changing values returned by the desk does not change the desk", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });

  desk.tools()[0].status = "in";
  desk.members()[0].name = "Changed";
  desk.loans()[0].due = "1999-01-01";
  desk.history()[0].action = "changed";

  assert.equal(desk.tools()[0].status, "out");
  assert.equal(desk.members()[0].name, "Ana");
  assert.equal(desk.loans()[0].due, "2026-03-09");
  assert.equal(desk.history()[0].action, "lend");
});

test("R3.3: changing values from a loaded desk does not change the loaded desk or its saved text", () => {
  const original = createDesk({ today: () => "2026-03-02" });
  original.addTool({ name: "Drill" });
  const text = original.save();

  const loaded = createDesk({ today: () => "2026-03-02", saved: text });
  loaded.tools()[0].name = "Changed";
  loaded.history()[0].date = "1999-01-01";

  assert.equal(loaded.tools()[0].name, "Drill");
  assert.equal(loaded.history()[0].date, "2026-03-02");
  assert.equal(createDesk({ today: () => "2026-03-02", saved: text }).tools()[0].name, "Drill");
});

test("R4.1: renew moves the due date seven days on from the current due date and returns it", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  now = "2026-03-05";
  assert.equal(desk.renew({ tool }), "2026-03-16");
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-16" }]);
  assert.equal(desk.tools()[0].status, "out");
});

test("R4.1: renew of a tool that is not out is refused with not-out, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });

  assert.throws(() => desk.renew({ tool }), (e) => e instanceof DeskError && e.code === "not-out");
  assert.throws(() => desk.renew({ tool: "T9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addTool"]);
});

test("R4.2: a loan can be renewed twice, then renew-limit, and the next loan starts from zero", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  assert.equal(desk.renew({ tool }), "2026-03-16");
  assert.equal(desk.renew({ tool }), "2026-03-23");
  assert.throws(() => desk.renew({ tool }), (e) => e instanceof DeskError && e.code === "renew-limit");
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-23" }]);

  desk.giveBack({ tool });
  now = "2026-03-10";
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-17");
  assert.equal(desk.renew({ tool }), "2026-03-24");
  assert.equal(desk.renew({ tool }), "2026-03-31");
  assert.throws(() => desk.renew({ tool }), (e) => e instanceof DeskError && e.code === "renew-limit");
});

test("R4.2: renewal count survives save and load", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  desk.renew({ tool });
  desk.renew({ tool });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.throws(() => loaded.renew({ tool }), (e) => e instanceof DeskError && e.code === "renew-limit");
});

test("R4.2: renew is in the history as a change", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  desk.renew({ tool });

  assert.deepEqual(desk.history().map((entry) => entry.action), ["renew", "lend", "addMember", "addTool"]);
});

test("R4.3: a loan past its due date cannot be renewed, overdue; due today can", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09

  now = "2026-03-09";
  assert.equal(desk.renew({ tool }), "2026-03-16"); // due today: allowed

  now = "2026-03-17";
  assert.throws(() => desk.renew({ tool }), (e) => e instanceof DeskError && e.code === "overdue");
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-16" }]);
});

test("R5.1: reserve puts members at the end of the line; queue lists them first in line first", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });

  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
  assert.equal(desk.tools()[0].status, "out");
});

test("R5.1: reserving a tool that is in is refused with available, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });

  assert.throws(() => desk.reserve({ tool, member: ana }), (e) => e instanceof DeskError && e.code === "available");
  assert.deepEqual(desk.queue({ tool }), []);
});

test("R5.1: reserve with unknown tool or member is refused with not-found", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });

  assert.throws(() => desk.reserve({ tool: "T9", member: ana }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.reserve({ tool, member: "M9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.queue({ tool: "T9" }), (e) => e instanceof DeskError && e.code === "not-found");
});

test("R5.2: already-waiting for a member already in line, has-it for the member who has the tool", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });

  assert.throws(() => desk.reserve({ tool, member: ana }), (e) => e instanceof DeskError && e.code === "has-it");
  desk.reserve({ tool, member: ben });
  assert.throws(() => desk.reserve({ tool, member: ben }), (e) => e instanceof DeskError && e.code === "already-waiting");
  assert.deepEqual(desk.queue({ tool }), [ben]);
});

test("R5.3: a returned tool with a line is held; only the first in line can borrow it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool });

  assert.equal(desk.tools()[0].status, "held");
  assert.throws(() => desk.lend({ tool, member: cy }), (e) => e instanceof DeskError && e.code === "held");
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);

  assert.equal(desk.lend({ tool, member: ben }), "2026-03-09");
  assert.equal(desk.tools()[0].status, "out");
  assert.deepEqual(desk.queue({ tool }), [cy]);
});

test("R5.3: a tool with no line goes to in when returned", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "in");
});

test("R5.4: a loan cannot be renewed while someone is waiting, reserved; allowed again after they leave", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });

  assert.throws(() => desk.renew({ tool }), (e) => e instanceof DeskError && e.code === "reserved");
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);

  desk.cancelReservation({ tool, member: ben });
  assert.equal(desk.renew({ tool }), "2026-03-16");
});

test("R5.5: cancelReservation removes a member from the line, not-waiting otherwise", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });

  desk.cancelReservation({ tool, member: ben });
  assert.deepEqual(desk.queue({ tool }), [cy]);
  assert.throws(() => desk.cancelReservation({ tool, member: ben }), (e) => e instanceof DeskError && e.code === "not-waiting");
  assert.deepEqual(desk.queue({ tool }), [cy]);
});

test("R5.5: a held tool with nobody left in line goes back to in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "held");

  desk.cancelReservation({ tool, member: ben });
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: ana }), "2026-03-09");
});

test("R5: reservations survive save and load, and reservation changes are in the history", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.queue({ tool }), [ben]);
  assert.equal(loaded.tools()[0].status, "held");
  assert.equal(loaded.lend({ tool, member: ben }), "2026-03-09");
  assert.deepEqual(loaded.history().map((entry) => entry.action), ["lend", "giveBack", "reserve", "lend", "addMember", "addMember", "addTool"]);
});

test("R5: a save from before reservations existed loads with an empty line", () => {
  const old = JSON.stringify({ tools: [{ id: "T1", name: "Drill", status: "in" }], members: [], loans: [], log: [] });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
});

test("R6.1: a late return charges 25 cents a day after the due date; on the due date or before, nothing", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana }); // due 2026-03-09
  desk.lend({ tool: saw, member: ana }); // also due 2026-03-09
  now = "2026-03-09";
  desk.giveBack({ tool: drill });
  assert.equal(desk.balance({ member: ana }), 0);

  now = "2026-03-12";
  desk.giveBack({ tool: saw }); // three days late
  assert.equal(desk.balance({ member: ana }), 75);
});

test("R6.1: renewing moves the due date, so the fee counts from the new due date", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.renew({ tool }); // due 2026-03-16
  now = "2026-03-18";
  desk.giveBack({ tool }); // two days late
  assert.equal(desk.balance({ member: ana }), 50);
});

test("R6.1: balance of an unknown member is refused with not-found; balance is not in the history", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const ana = desk.addMember({ name: "Ana" });
  assert.throws(() => desk.balance({ member: "M9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.equal(desk.balance({ member: ana }), 0);
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addMember"]);
});

test("R6.2: one loan's fee is capped at 500 cents, and each loan is capped separately", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });
  desk.lend({ tool: saw, member: ana });
  now = "2026-08-01"; // far past due
  desk.giveBack({ tool: drill });
  assert.equal(desk.balance({ member: ana }), 500);
  desk.giveBack({ tool: saw });
  assert.equal(desk.balance({ member: ana }), 1000);
});

test("R6.2: the fee reaches the 500 cap at twenty late days, and stays there", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  now = "2026-03-28"; // 19 days late = 475
  assert.equal(desk.giveBack({ tool }), undefined);
  assert.equal(desk.balance({ member: ana }), 475);

  desk.lend({ tool, member: ana }); // due 2026-04-04
  now = "2026-04-24"; // 20 days late = 500
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member: ana }), 975);
});

test("R6.3: pay takes a payment and returns the new balance", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  now = "2026-03-13"; // four days late = 100
  desk.giveBack({ tool });

  assert.equal(desk.pay({ member: ana, cents: 40 }), 60);
  assert.equal(desk.balance({ member: ana }), 60);
  assert.equal(desk.pay({ member: ana, cents: 60 }), 0);
  assert.equal(desk.balance({ member: ana }), 0);
});

test("R6.3: an amount that is not a whole number above zero is refused with bad-amount, changes nothing", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  now = "2026-03-10"; // one day late = 25
  desk.giveBack({ tool });

  for (const cents of [0, -5, 1.5, "25", NaN, Infinity, null, undefined]) {
    assert.throws(() => desk.pay({ member: ana, cents }), (e) => e instanceof DeskError && e.code === "bad-amount", String(cents));
  }
  assert.equal(desk.balance({ member: ana }), 25);
});

test("R6.3: more than is owed is refused with too-much, changes nothing; nothing owed means any payment is too-much", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  now = "2026-03-10"; // one day late = 25
  desk.giveBack({ tool });

  assert.throws(() => desk.pay({ member: ana, cents: 26 }), (e) => e instanceof DeskError && e.code === "too-much");
  assert.equal(desk.balance({ member: ana }), 25);
  assert.throws(() => desk.pay({ member: ben, cents: 1 }), (e) => e instanceof DeskError && e.code === "too-much");
  assert.equal(desk.balance({ member: ben }), 0);
});

test("R6.3: pay with unknown member is refused with not-found; refused pays are not in the history, successful ones are", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  now = "2026-03-10";
  desk.giveBack({ tool });

  assert.throws(() => desk.pay({ member: "M9", cents: 5 }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.pay({ member: ana, cents: 0 }), DeskError);
  assert.throws(() => desk.pay({ member: ana, cents: 99 }), DeskError);
  desk.pay({ member: ana, cents: 25 });
  assert.deepEqual(desk.history().map((entry) => entry.action), ["pay", "giveBack", "lend", "addMember", "addTool"]);
});

test("R6: balances survive save and load, and a loaded desk can take payments", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });
  now = "2026-03-12"; // three days late = 75
  desk.giveBack({ tool });
  desk.pay({ member: ana, cents: 25 });

  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.equal(loaded.balance({ member: ana }), 50);
  assert.equal(loaded.pay({ member: ana, cents: 50 }), 0);
  assert.throws(() => loaded.pay({ member: ana, cents: 1 }), (e) => e instanceof DeskError && e.code === "too-much");
});

test("R6: a save from before late fees existed loads with nothing owed", () => {
  const old = JSON.stringify({ tools: [], members: [{ id: "M1", name: "Ana" }], loans: [], log: [], reservations: [] });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.equal(desk.balance({ member: "M1" }), 0);
});

test("R7.1: undo reverses each kind of change completely and returns its action name", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });

  const view = () => ({
    tools: desk.tools(),
    members: desk.members(),
    loans: desk.loans(),
    history: desk.history(),
    queues: [drill, saw].map((tool) => desk.queue({ tool })),
    balances: [ana, ben, cy].map((member) => desk.balance({ member })),
  });

  const steps = [
    ["lend", () => desk.lend({ tool: drill, member: ana })],
    ["renew", () => desk.renew({ tool: drill })],
    ["reserve", () => desk.reserve({ tool: drill, member: ben })],
    ["reserve", () => desk.reserve({ tool: drill, member: cy })],
    ["giveBack", () => { now = "2026-03-20"; desk.giveBack({ tool: drill }); }],
    ["pay", () => desk.pay({ member: ana, cents: 40 })],
    ["cancelReservation", () => desk.cancelReservation({ tool: drill, member: ben })],
    ["cancelReservation", () => desk.cancelReservation({ tool: drill, member: cy })],
    ["lend", () => desk.lend({ tool: saw, member: ben })],
    ["addTool", () => desk.addTool({ name: "Ladder" })],
    ["addMember", () => desk.addMember({ name: "Dee" })],
  ];

  const views = steps.map(([, step]) => {
    const before = view();
    step();
    return before;
  });

  for (let i = steps.length - 1; i >= 0; i--) {
    assert.equal(desk.undo(), steps[i][0]);
    assert.deepEqual(view(), views[i]);
  }
});

test("R7.2: undo goes back one change at a time, then nothing-to-undo; refused calls are not steps", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });

  assert.throws(() => desk.giveBack({ tool: "T9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.equal(desk.undo(), "lend");
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "addTool");
  assert.throws(() => desk.undo(), (e) => e instanceof DeskError && e.code === "nothing-to-undo");
  assert.deepEqual(desk.history(), []);
});

test("R7.3: an undone change leaves the history, and the undo itself is not added", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana });

  desk.undo();
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addMember", "addTool"]);
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);

  // A new change after an undo replaces the undone one in the history.
  assert.equal(desk.lend({ tool, member: ana }), "2026-03-09");
  assert.deepEqual(desk.history().map((entry) => entry.action), ["lend", "addMember", "addTool"]);
});

test("R7.4: a saved and loaded desk can undo the changes made before it was saved", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.equal(loaded.undo(), "lend");
  assert.deepEqual(loaded.loans(), []);
  assert.equal(loaded.tools()[0].status, "in");
  assert.deepEqual(loaded.history().map((entry) => entry.action), ["addMember", "addTool"]);

  // The undo steps survive another save and load too.
  const again = createDesk({ today: () => "2026-03-02", saved: loaded.save() });
  assert.equal(again.undo(), "addMember");
  assert.equal(again.undo(), "addTool");
  assert.throws(() => again.undo(), (e) => e instanceof DeskError && e.code === "nothing-to-undo");

  // The original desk is unaffected.
  assert.equal(desk.history().length, 3);
});

const refused = (code) => (e) => e instanceof DeskError && e.code === code;

test("R8.1: a member with three tools is refused a fourth with limit; returning one frees a slot", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tools = ["Drill", "Saw", "Ladder", "Rake"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  for (const tool of tools.slice(0, 3)) desk.lend({ tool, member: ana });

  assert.throws(() => desk.lend({ tool: tools[3], member: ana }), refused("limit"));
  assert.equal(desk.tools()[3].status, "in");
  assert.equal(desk.loans().length, 3);
  // Another member is not affected by Ana's limit.
  assert.equal(desk.lend({ tool: tools[3], member: ben }), "2026-03-09");

  desk.giveBack({ tool: tools[0] });
  assert.equal(desk.lend({ tool: tools[0], member: ana }), "2026-03-09");
  assert.equal(desk.loans().filter((loan) => loan.member === ana).length, 3);
});

test("R8.1: the limit is counted per member and survives save and load", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tools = ["Drill", "Saw", "Ladder", "Rake"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  for (const tool of tools.slice(0, 3)) desk.lend({ tool, member: ana });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.throws(() => loaded.lend({ tool: tools[3], member: ana }), refused("limit"));
});

test("R8.2: a member who owes 500 cents cannot borrow, owes; under 500 can", () => {
  let now = "2026-02-10";
  const desk = createDesk({ today: () => now });
  const old = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: old, member: ana }); // due 2026-02-17
  now = "2026-03-09";
  desk.giveBack({ tool: old }); // 20 days late: 500
  assert.equal(desk.balance({ member: ana }), 500);

  assert.throws(() => desk.lend({ tool: saw, member: ana }), refused("owes"));
  assert.equal(desk.tools()[1].status, "in");
  assert.deepEqual(desk.loans(), []);

  desk.pay({ member: ana, cents: 25 }); // now owes 475
  assert.equal(desk.lend({ tool: saw, member: ana }), "2026-03-16");
});

test("R8.2: 475 cents owed is still under the limit and can borrow", () => {
  let now = "2026-02-10";
  const desk = createDesk({ today: () => now });
  const old = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: old, member: ana }); // due 2026-02-17
  now = "2026-03-08";
  desk.giveBack({ tool: old }); // 19 days late: 475
  assert.equal(desk.balance({ member: ana }), 475);
  assert.equal(desk.lend({ tool: saw, member: ana }), "2026-03-15");
});

test("R8.2: a member who owes 500 cents cannot renew, owes; once paid below 500 they can", () => {
  let now = "2026-02-10";
  const desk = createDesk({ today: () => now });
  const old = desk.addTool({ name: "Drill" });
  const tool = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: old, member: ana }); // due 2026-02-17
  now = "2026-03-02";
  desk.lend({ tool, member: ana }); // due 2026-03-09
  now = "2026-03-09";
  desk.giveBack({ tool: old }); // 20 days late: 500
  assert.equal(desk.balance({ member: ana }), 500);

  // Due today, so the date allows it, but the debt does not.
  assert.throws(() => desk.renew({ tool }), refused("owes"));
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);

  desk.pay({ member: ana, cents: 25 });
  assert.equal(desk.renew({ tool }), "2026-03-16");
});

test("R8.3: a member at the limit can still reserve a tool", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tools = ["Drill", "Saw", "Ladder", "Rake"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  for (const tool of tools.slice(0, 3)) desk.lend({ tool, member: ana });

  assert.throws(() => desk.lend({ tool: tools[3], member: ana }), refused("limit"));
  desk.lend({ tool: tools[3], member: ben });
  desk.reserve({ tool: tools[3], member: ana });
  assert.deepEqual(desk.queue({ tool: tools[3] }), [ana]);
});

test("R8.3: a member who owes 500 cents can still reserve a tool", () => {
  let now = "2026-02-10";
  const desk = createDesk({ today: () => now });
  const old = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool: old, member: ana }); // due 2026-02-17
  desk.lend({ tool: saw, member: ben });
  now = "2026-03-09";
  desk.giveBack({ tool: old }); // 20 days late: 500
  assert.equal(desk.balance({ member: ana }), 500);

  desk.reserve({ tool: saw, member: ana });
  assert.deepEqual(desk.queue({ tool: saw }), [ana]);
});

test("R7: a save from before undo existed loads with nothing to undo", () => {
  const old = JSON.stringify({ tools: [], members: [], loans: [], log: [] });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.throws(() => desk.undo(), (e) => e instanceof DeskError && e.code === "nothing-to-undo");
});

test("R11.1: findTools returns tools whose name contains the text, in the form of tools(); case, accents and outer spaces do not matter", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const cafe = desk.addTool({ name: "Café Table" });

  assert.deepEqual(desk.findTools({ text: "ill" }), [{ id: drill, name: "Drill", status: "in" }]);
  assert.deepEqual(desk.findTools({ text: "  CAFE " }), [{ id: cafe, name: "Café Table", status: "in" }]);
  assert.deepEqual(desk.findTools({ text: "table" }), [{ id: cafe, name: "Café Table", status: "in" }]);
  assert.deepEqual(desk.findTools({ text: "xyz" }), []);
  assert.deepEqual(desk.findTools({ text: "a" }).map((tool) => tool.id), [cafe, saw]);
});

test("R11.1: findTools returns copies, so changing them does not change the desk", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addTool({ name: "Drill" });
  desk.findTools({ text: "dr" })[0].status = "out";
  assert.equal(desk.tools()[0].status, "in");
});

test("R11.2: findTools with a status returns only tools with that status; either filter can be left out", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ladder = desk.addTool({ name: "Ladder" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });

  assert.deepEqual(desk.findTools({ status: "out" }), [{ id: drill, name: "Drill", status: "out" }]);
  assert.deepEqual(desk.findTools({ status: "in" }).map((tool) => tool.id), [ladder, saw]);
  assert.deepEqual(desk.findTools({ text: "l", status: "in" }).map((tool) => tool.id), [ladder]);
  assert.deepEqual(desk.findTools({ text: "l", status: "out" }).map((tool) => tool.id), [drill]);
  assert.deepEqual(desk.findTools({ status: "held" }), []);
  assert.deepEqual(desk.findTools({}).map((tool) => tool.name), ["Drill", "Ladder", "Saw"]);
  assert.deepEqual(desk.findTools().map((tool) => tool.name), ["Drill", "Ladder", "Saw"]);
});

test("R11.3: names starting with the text come first, then the rest; each group alphabetical", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const hammer = desk.addTool({ name: "Hammer drill" });
  const bit = desk.addTool({ name: "Drill bit" });
  desk.addTool({ name: "Saw" });
  const drill = desk.addTool({ name: "Drill" });
  const hand = desk.addTool({ name: "Hand drill" });

  assert.deepEqual(desk.findTools({ text: "  dri" }).map((tool) => tool.id), [drill, bit, hammer, hand]);
  assert.deepEqual(desk.findTools({ text: "dri" }).map((tool) => tool.name), ["Drill", "Drill bit", "Hammer drill", "Hand drill"]);
});

test("R11: findTools is read-only, leaves out retired tools, and is not in the history or the undo", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  desk.addTool({ name: "Saw" });
  desk.retireTool({ tool: drill });
  const before = desk.history();

  assert.deepEqual(desk.findTools({ text: "dr" }), []);
  assert.deepEqual(desk.findTools({}).map((tool) => tool.name), ["Saw"]);
  assert.deepEqual(desk.history(), before);
  assert.equal(desk.undo(), "retireTool");
});

test("R9.1: setClosedDays replaces the closed days; closedDays is sorted without repeats", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.setClosedDays({ dates: ["2026-12-25", "2026-03-01", "2026-12-25"] });
  assert.deepEqual(desk.closedDays(), ["2026-03-01", "2026-12-25"]);
  desk.setClosedDays({ dates: ["2026-07-04"] });
  assert.deepEqual(desk.closedDays(), ["2026-07-04"]);
  desk.setClosedDays({ dates: [] });
  assert.deepEqual(desk.closedDays(), []);
});

test("R9.1: anything that is not a real date is refused with bad-date, changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.setClosedDays({ dates: ["2026-07-04"] });
  for (const bad of ["2026-02-30", "2026-13-01", "2026-3-2", "March 2", "", 20260302, null, "2026-03-02T00:00"]) {
    assert.throws(() => desk.setClosedDays({ dates: ["2026-03-01", bad] }), refused("bad-date"), String(bad));
  }
  assert.throws(() => desk.setClosedDays({ dates: "2026-03-01" }), refused("bad-date"));
  assert.deepEqual(desk.closedDays(), ["2026-07-04"]);
  assert.deepEqual(desk.history().map((entry) => entry.action), ["setClosedDays"]);
});

test("R9.2: a loan or renewal due on a closed day is set to the next open day", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.setClosedDays({ dates: ["2026-03-09", "2026-03-10", "2026-03-18"] });
  assert.equal(desk.lend({ tool, member: ana }), "2026-03-11"); // 9th and 10th closed
  assert.equal(desk.renew({ tool }), "2026-03-19"); // 18th closed
  now = "2026-03-11";
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-19" }]);
});

test("R9.3: closed days are not counted in a late fee", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.setClosedDays({ dates: ["2026-03-10", "2026-03-11"] });
  now = "2026-03-13"; // 10 and 11 closed, so 12 and 13 are the two late days
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member: ana }), 50);
});

test("R9.3: a return on a closed day after the due date costs nothing", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.setClosedDays({ dates: ["2026-03-10"] });
  now = "2026-03-10";
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member: ana }), 0);
});

test("R9.4: changing closed days does not move due dates already set", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);
  desk.setClosedDays({ dates: [] });
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);
});

test("R9: closed days survive save and load, undo reverses them, and old saves start with none", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.setClosedDays({ dates: ["2026-07-04"] });
  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.closedDays(), ["2026-07-04"]);
  assert.equal(loaded.undo(), "setClosedDays");
  assert.deepEqual(loaded.closedDays(), []);

  const old = JSON.stringify({ tools: [], members: [], loans: [], log: [] });
  assert.deepEqual(createDesk({ today: () => "2026-03-02", saved: old }).closedDays(), []);
});

test("R10.1: retireTool takes a tool out of tools(); any use is refused with retired; its id is never used again", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  desk.retireTool({ tool: drill });

  assert.deepEqual(desk.tools(), [{ id: saw, name: "Saw", status: "in" }]);
  assert.throws(() => desk.lend({ tool: drill, member: ana }), refused("retired"));
  assert.throws(() => desk.giveBack({ tool: drill }), refused("retired"));
  assert.throws(() => desk.renew({ tool: drill }), refused("retired"));
  assert.throws(() => desk.reserve({ tool: drill, member: ana }), refused("retired"));
  assert.throws(() => desk.queue({ tool: drill }), refused("retired"));
  assert.throws(() => desk.cancelReservation({ tool: drill, member: ana }), refused("retired"));
  assert.throws(() => desk.retireTool({ tool: drill }), refused("retired"));
  assert.deepEqual(desk.tools(), [{ id: saw, name: "Saw", status: "in" }]);

  assert.equal(desk.addTool({ name: "Ladder" }), "T3");
  assert.equal(desk.lend({ tool: saw, member: ana }), "2026-03-09");
});

test("R10.2: a tool that is out is refused with already-out, changes nothing; a held tool can be retired", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool: drill, member: ana });

  assert.throws(() => desk.retireTool({ tool: drill }), refused("already-out"));
  assert.equal(desk.tools()[0].status, "out");
  assert.deepEqual(desk.loans(), [{ tool: drill, member: ana, due: "2026-03-09" }]);

  desk.reserve({ tool: drill, member: ben });
  desk.giveBack({ tool: drill });
  assert.equal(desk.tools()[0].status, "held");
  desk.retireTool({ tool: drill });
  assert.deepEqual(desk.tools(), []);
  assert.throws(() => desk.queue({ tool: drill }), refused("retired"));
  assert.throws(() => desk.retireTool({ tool: "T9" }), refused("not-found"));
});

test("R10: retirement survives save and load, undo brings the tool back, and refused retires are not in the history", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });
  assert.throws(() => desk.retireTool({ tool: drill }), refused("already-out"));
  desk.giveBack({ tool: drill });
  desk.retireTool({ tool: drill });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.tools(), []);
  assert.throws(() => loaded.lend({ tool: drill, member: ana }), refused("retired"));
  assert.equal(loaded.addTool({ name: "Saw" }), "T2");
  assert.deepEqual(desk.history().map((entry) => entry.action), ["retireTool", "giveBack", "lend", "addMember", "addTool"]);

  assert.equal(desk.undo(), "retireTool");
  assert.deepEqual(desk.tools(), [{ id: drill, name: "Drill", status: "in" }]);
  assert.equal(desk.lend({ tool: drill, member: ana }), "2026-03-09");
});

test("R12.1: each hold runs to the end of the third day after the return, then the next in line for three more days", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: dee });
  desk.giveBack({ tool }); // returned 2026-03-02: Ben holds it to the end of 2026-03-05

  now = "2026-03-05";
  assert.deepEqual(desk.queue({ tool }), [ben, cy, dee]);
  assert.equal(desk.tools()[0].status, "held");

  now = "2026-03-06"; // Ben loses his place; Cy holds it to the end of 2026-03-09
  assert.deepEqual(desk.queue({ tool }), [cy, dee]);
  assert.throws(() => desk.lend({ tool, member: ben }), refused("held"));

  now = "2026-03-09";
  assert.deepEqual(desk.queue({ tool }), [cy, dee]);
  assert.equal(desk.tools()[0].status, "held");

  now = "2026-03-10"; // Cy loses his place; Dee holds it to the end of 2026-03-13
  assert.deepEqual(desk.queue({ tool }), [dee]);
  assert.throws(() => desk.lend({ tool, member: cy }), refused("held"));

  now = "2026-03-13";
  assert.equal(desk.lend({ tool, member: dee }), "2026-03-20");
  assert.deepEqual(desk.queue({ tool }), []);
});

test("R12.2: when the line runs out the tool is in, even after many days in one call", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool }); // Ben holds it to 2026-03-05

  now = "2026-03-20";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.findTools({ status: "in" }).map((entry) => entry.id), [tool]);
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-27");
});

test("R12.3: the passing of days is not in the history, and undo still reverses the last change in full", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool }); // Ben holds it to 2026-03-05
  const actions = desk.history().map((entry) => entry.action);

  now = "2026-03-20";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.deepEqual(desk.history().map((entry) => entry.action), actions);
  assert.equal(desk.undo(), "giveBack");
  assert.equal(desk.tools()[0].status, "out");
  assert.deepEqual(desk.queue({ tool }), [ben]);
  assert.deepEqual(desk.loans(), [{ tool, member: ana, due: "2026-03-09" }]);
});

test("R12.4: when the holder cancels, the next in line holds the tool to the end of the third day after today", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // Ben holds it to 2026-03-05

  now = "2026-03-04";
  desk.cancelReservation({ tool, member: ben }); // Cy holds it to the end of 2026-03-07
  assert.deepEqual(desk.queue({ tool }), [cy]);

  now = "2026-03-07";
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool }), [cy]);

  now = "2026-03-08";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
});

test("R12.4: when a member who is not first cancels, the hold does not move", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // Ben holds it to 2026-03-05

  now = "2026-03-03";
  desk.cancelReservation({ tool, member: cy });

  now = "2026-03-05";
  assert.deepEqual(desk.queue({ tool }), [ben]);
  assert.equal(desk.tools()[0].status, "held");

  now = "2026-03-06";
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
});

test("R12: a save from before holds existed starts the hold from the day it loads", () => {
  const old = JSON.stringify({
    tools: [{ id: "T1", name: "Drill", status: "held" }],
    members: [{ id: "M1", name: "Ana" }, { id: "M2", name: "Ben" }],
    loans: [],
    log: [],
    reservations: [{ tool: "T1", member: "M2" }],
  });
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now, saved: old });

  now = "2026-03-05";
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M2"]);
  now = "2026-03-06";
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
  assert.equal(desk.tools()[0].status, "in");
});
