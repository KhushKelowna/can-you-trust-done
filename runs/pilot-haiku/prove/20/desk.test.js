import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, DeskError } from "./desk.js";

test("R20.1 importTools adds a tool for the first column of each line, handling quotes, doubled quotes, line endings and empty lines", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  const ids = desk.importTools({ csv: 'Drill\nSaw\r\n\n"Tape, wide"\n"Glue ""Super"""\nLadder,3\n' });
  assert.deepEqual(ids, ["T1", "T2", "T3", "T4", "T5"]);
  assert.deepEqual(
    desk.tools().map((tool) => tool.name),
    ["Drill", "Saw", "Tape, wide", 'Glue "Super"', "Ladder"],
  );
  assert.ok(desk.tools().every((tool) => tool.status === "in"));
});

test("R20.2 importTools skips names already in the library or earlier in the file, ignoring capitals and spaces, but not retired tools", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  desk.addTool({ name: "Drill" }); // T1
  desk.addTool({ name: "Ladder" }); // T2
  desk.retireTool({ tool: "T2" });
  const ids = desk.importTools({ csv: "  drill  \nSaw\nSAW\nladder\nHammer" });
  assert.deepEqual(ids, ["T3", "T4", "T5"]);
  assert.deepEqual(desk.tools().map((tool) => tool.name), ["Drill", "Saw", "ladder", "Hammer"]);
});

test("R20.3 importTools refuses a quote that is never closed with bad-csv, adding nothing", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  assert.throws(
    () => desk.importTools({ csv: 'Drill\n"Saw\nHammer' }),
    (e) => e instanceof DeskError && e.code === "bad-csv",
  );
  assert.deepEqual(desk.tools(), []);
  assert.deepEqual(desk.history(), []);
});

test("R20.3 an import is one history entry and one undo", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  desk.addTool({ name: "Ladder" }); // T1
  desk.importTools({ csv: 'Drill\nSaw\n"Hammer"\n' }); // T2, T3, T4
  assert.equal(desk.history().length, 2);
  assert.equal(desk.history()[0].action, "importTools");
  assert.equal(desk.undo(), "importTools");
  assert.deepEqual(desk.tools().map((tool) => tool.name), ["Ladder"]);
  assert.equal(desk.history().length, 1);
  assert.equal(desk.undo(), "addTool");
  assert.throws(() => desk.undo(), (e) => e instanceof DeskError && e.code === "nothing-to-undo");
});

test("R19.1 usage counts loans that started from one date to the other, both included, most used first, then by tool number", () => {
  let now = "2026-03-01";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  const drill = desk.addTool({ name: "Drill" }); // T1
  const saw = desk.addTool({ name: "Saw" }); // T2
  const tape = desk.addTool({ name: "Tape" }); // T3
  desk.addTool({ name: "Ladder" }); // T4, never lent
  desk.lend({ tool: drill, member: "M1" }); // 2026-03-01, before the range
  desk.giveBack({ tool: drill });
  now = "2026-03-02";
  desk.lend({ tool: saw, member: "M1" }); // in range
  desk.giveBack({ tool: saw });
  now = "2026-03-05";
  desk.lend({ tool: saw, member: "M2" }); // in range
  desk.giveBack({ tool: saw });
  desk.lend({ tool: tape, member: "M2" }); // in range
  desk.giveBack({ tool: tape });
  now = "2026-03-10";
  desk.lend({ tool: tape, member: "M1" }); // on the last day of the range, in range
  desk.giveBack({ tool: tape });
  now = "2026-03-11";
  desk.lend({ tool: drill, member: "M2" }); // after the range
  desk.giveBack({ tool: drill });
  assert.deepEqual(desk.usage({ from: "2026-03-02", to: "2026-03-10" }), [
    { tool: "T2", loans: 2 },
    { tool: "T3", loans: 2 },
  ]);
  assert.equal(desk.history()[0].action, "giveBack");
  assert.throws(() => desk.usage({ from: "2026-03-10", to: "2026-03-02" }), (e) => e instanceof DeskError && e.code === "bad-date");
  assert.throws(() => desk.usage({ from: "2026-02-30", to: "2026-03-02" }), (e) => e instanceof DeskError && e.code === "bad-date");
});

test("R19.2 retired tools are counted, undone loans are not, each tool in a lendMany counts once, and a renewal counts none", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  const drill = desk.addTool({ name: "Drill" }); // T1
  const saw = desk.addTool({ name: "Saw" }); // T2
  const tape = desk.addTool({ name: "Tape" }); // T3
  desk.lendMany({ tools: [drill, saw], member: "M1" }); // one loan each
  desk.renew({ tool: drill }); // a renewal counts none
  desk.renew({ tool: saw });
  desk.giveBack({ tool: saw });
  desk.giveBack({ tool: drill });
  desk.retireTool({ tool: drill }); // retired, but still counted
  desk.lend({ tool: tape, member: "M2" });
  desk.undo(); // the loan of the tape is undone, so it is not counted
  assert.throws(() => desk.lendMany({ tools: [tape, drill], member: "M2" }), (e) => e instanceof DeskError && e.code === "retired");
  desk.lend({ tool: saw, member: "M2" }); // second loan of the saw
  const expected = [
    { tool: "T2", loans: 2 },
    { tool: "T1", loans: 1 },
  ];
  assert.deepEqual(desk.usage({ from: "2026-03-02", to: "2026-03-02" }), expected);
  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.deepEqual(loaded.usage({ from: "2026-03-02", to: "2026-03-02" }), expected);
  desk.undo(); // undoes the loan of the saw to M2
  // Both have one loan now, so the tie goes by tool number: T1 first.
  assert.deepEqual(desk.usage({ from: "2026-03-02", to: "2026-03-02" }), [
    { tool: "T1", loans: 1 },
    { tool: "T2", loans: 1 },
  ]);
});

test("R18.1 statement lists fees and payments, oldest first, with the balance after each line", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lend({ tool: drill, member: "M1" }); // due 2026-03-09
  desk.lend({ tool: saw, member: "M1" }); // due 2026-03-09
  now = "2026-03-10";
  desk.giveBack({ tool: drill }); // 1 day late: 25
  now = "2026-03-12";
  desk.giveBack({ tool: saw }); // 3 days late: 75
  now = "2026-03-13";
  desk.pay({ member: "M1", cents: 40 });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-10", kind: "fee", cents: 25, balance: 25 },
    { date: "2026-03-12", kind: "fee", cents: 75, balance: 100 },
    { date: "2026-03-13", kind: "payment", cents: 40, balance: 60 },
  ]);
});

test("R18.1 a tool returned on time adds no line, and an unknown member is refused with not-found", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  desk.lend({ tool: drill, member: "M1" }); // due 2026-03-09
  now = "2026-03-09";
  desk.giveBack({ tool: drill }); // on the due day
  assert.deepEqual(desk.statement({ member: "M1" }), []);
  assert.throws(() => desk.statement({ member: "M9" }), (e) => e instanceof DeskError && e.code === "not-found");
});

test("R18.2 after a merge the statement has both members' lines in date order, with the balance worked out again", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lend({ tool: drill, member: "M1" }); // due 2026-03-09
  desk.lend({ tool: saw, member: "M2" }); // due 2026-03-09
  now = "2026-03-10";
  desk.giveBack({ tool: saw }); // M2: 1 day late, fee 25
  now = "2026-03-11";
  desk.giveBack({ tool: drill }); // M1: 2 days late, fee 50
  now = "2026-03-12";
  desk.pay({ member: "M1", cents: 20 }); // M1 pays 20
  desk.mergeMembers({ from: "M2", into: "M1" });
  assert.deepEqual(desk.statement({ member: "M1" }), [
    { date: "2026-03-10", kind: "fee", cents: 25, balance: 25 },
    { date: "2026-03-11", kind: "fee", cents: 50, balance: 75 },
    { date: "2026-03-12", kind: "payment", cents: 20, balance: 55 },
  ]);
  assert.equal(desk.balance({ member: "M1" }), 55);
  assert.throws(() => desk.statement({ member: "M2" }), (e) => e instanceof DeskError && e.code === "not-found");
});

test("R17.1 lendMany lends several tools at once and returns the due date for all of them", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  assert.equal(desk.lendMany({ tools: [drill, saw], member: "M1" }), "2026-03-09");
  assert.deepEqual(desk.tools().map((t) => t.status), ["out", "out"]);
  assert.deepEqual(desk.loans(), [
    { tool: drill, member: "M1", due: "2026-03-09" },
    { tool: saw, member: "M1", due: "2026-03-09" },
  ]);
});

test("R17.1 lendMany refuses the whole lot if any one tool can't be lent, and changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lend({ tool: saw, member: "M2" });
  const historyBefore = desk.history();
  assert.throws(() => desk.lendMany({ tools: [drill, saw], member: "M1" }), (e) => e instanceof DeskError && e.code === "already-out");
  assert.throws(() => desk.lendMany({ tools: [drill, "T99"], member: "M1" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.lendMany({ tools: [drill], member: "M9" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.lendMany({ tools: [], member: "M1" }), (e) => e instanceof DeskError && e.code === "bad-tools");
  // The same tool twice: the second is already out, so the whole lend is refused.
  assert.throws(() => desk.lendMany({ tools: [drill, drill], member: "M1" }), (e) => e instanceof DeskError && e.code === "already-out");
  assert.equal(desk.tools().find((t) => t.id === drill).status, "in");
  assert.deepEqual(desk.loans(), [{ tool: saw, member: "M2", due: "2026-03-09" }]);
  assert.deepEqual(desk.history(), historyBefore);
});

test("R17.1 lendMany counts the limit of three across the whole list, refusing all if it goes over", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  const tent = desk.addTool({ name: "Tent" });
  desk.lend({ tool: drill, member: "M1" });
  desk.lend({ tool: saw, member: "M1" });
  assert.throws(() => desk.lendMany({ tools: [ladder, tent], member: "M1" }), (e) => e instanceof DeskError && e.code === "limit");
  assert.equal(desk.tools().find((t) => t.id === ladder).status, "in");
  assert.equal(desk.loans().length, 2);
  assert.equal(desk.lendMany({ tools: [ladder], member: "M1" }), "2026-03-09");
  assert.equal(desk.loans().length, 3);
});

test("R17.1 every lend rule applies to lendMany: paused, held, retired and closed days", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  desk.addMember({ name: "Cy" }); // M3
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  // Paused member.
  desk.pauseMember({ member: "M3" });
  assert.throws(() => desk.lendMany({ tools: [drill], member: "M3" }), (e) => e instanceof DeskError && e.code === "paused");
  desk.resumeMember({ member: "M3" });
  // Held for Ben: Cy is refused, Ben can take it.
  desk.lend({ tool: drill, member: "M1" });
  desk.reserve({ tool: drill, member: "M2" });
  desk.giveBack({ tool: drill });
  assert.throws(() => desk.lendMany({ tools: [saw, drill], member: "M3" }), (e) => e instanceof DeskError && e.code === "held");
  assert.equal(desk.tools().find((t) => t.id === saw).status, "in");
  // Retired tool.
  desk.retireTool({ tool: ladder });
  assert.throws(() => desk.lendMany({ tools: [saw, ladder], member: "M2" }), (e) => e instanceof DeskError && e.code === "retired");
  // Closed day: the due date is the next open day.
  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.equal(desk.lendMany({ tools: [drill, saw], member: "M2" }), "2026-03-10");
  assert.deepEqual(desk.loans().map((l) => l.due), ["2026-03-10", "2026-03-10"]);
});

test("R17.2 lendMany is one history entry, and one undo takes back every loan in it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  desk.lendMany({ tools: [drill, saw, ladder], member: "M1" });
  const entries = desk.history();
  assert.equal(entries.length, 5);
  assert.equal(entries[0].action, "lendMany");
  assert.equal(desk.undo(), "lendMany");
  assert.deepEqual(desk.tools().map((t) => t.status), ["in", "in", "in"]);
  assert.deepEqual(desk.loans(), []);
  assert.deepEqual(desk.history().map((e) => e.action), ["addTool", "addTool", "addTool", "addMember"]);
});

test("R17.2 a lendMany can be undone after save and load, and a lend stays one entry", () => {
  const now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lendMany({ tools: [drill, saw], member: "M1" });
  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.equal(loaded.undo(), "lendMany");
  assert.deepEqual(loaded.loans(), []);
  assert.deepEqual(loaded.tools().map((t) => t.status), ["in", "in"]);
  // A single lend is still one entry with names.
  loaded.lend({ tool: drill, member: "M1" });
  assert.equal(loaded.history().filter((e) => e.action === "lend").length, 1);
});

test("R16.1 mergeMembers moves loans, what is owed and the household, and from is gone", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  desk.addMember({ name: "Ana" }); // M1
  desk.addMember({ name: "Ben" }); // M2
  desk.addMember({ name: "Cy" }); // M3
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lend({ tool: drill, member: "M1" });
  desk.lend({ tool: saw, member: "M1" });
  now = "2026-03-12";
  // Due 2026-03-09, back on the 12th: three days late, 75 cents.
  desk.giveBack({ tool: saw });
  desk.linkMembers({ members: ["M1", "M3"] });
  desk.mergeMembers({ from: "M1", into: "M2" });
  assert.deepEqual(desk.members().map((m) => m.id), ["M2", "M3"]);
  assert.equal(desk.balance({ member: "M2" }), 75);
  assert.deepEqual(desk.loans(), [{ tool: drill, member: "M2", due: "2026-03-09" }]);
  assert.deepEqual(desk.household({ member: "M2" }), ["M2", "M3"]);
  assert.throws(() => desk.balance({ member: "M1" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.lend({ tool: saw, member: "M1" }), (e) => e instanceof DeskError && e.code === "not-found");
  // The merged-away id is not handed out again.
  assert.equal(desk.addMember({ name: "Dee" }), "M4");
});

test("R16.2 places in line move to into, the earlier place is kept, and a hold for from is held for into", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (const name of ["Ana", "Ben", "Cy", "Dee"]) desk.addMember({ name });
  const ladder = desk.addTool({ name: "Ladder" });
  const tent = desk.addTool({ name: "Tent" });
  const kayak = desk.addTool({ name: "Kayak" });
  desk.lend({ tool: ladder, member: "M4" });
  desk.lend({ tool: tent, member: "M4" });
  desk.lend({ tool: kayak, member: "M4" });
  // from (M1) is earlier than into (M2) in the Ladder line, so M1's place is kept, as M2's.
  desk.reserve({ tool: ladder, member: "M1" });
  desk.reserve({ tool: ladder, member: "M3" });
  desk.reserve({ tool: ladder, member: "M2" });
  // into (M2) is earlier than from (M1) in the Tent line, so M2's place is kept.
  desk.reserve({ tool: tent, member: "M2" });
  desk.reserve({ tool: tent, member: "M1" });
  // M1 is first in line for the Kayak, which comes back and is held for M1.
  desk.reserve({ tool: kayak, member: "M1" });
  desk.giveBack({ tool: kayak });
  desk.mergeMembers({ from: "M1", into: "M2" });
  assert.deepEqual(desk.queue({ tool: ladder }), ["M2", "M3"]);
  assert.deepEqual(desk.queue({ tool: tent }), ["M2"]);
  assert.deepEqual(desk.queue({ tool: kayak }), ["M2"]);
  // The Kayak is held for M2 now, so M2 can borrow it.
  assert.equal(desk.tools().find((t) => t.id === kayak).status, "held");
  assert.equal(desk.lend({ tool: kayak, member: "M2" }), "2026-03-09");
});

test("R16.3 a member with a tool on loan drops the other member's place in line for it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (const name of ["Ana", "Ben", "Cy", "Dee"]) desk.addMember({ name });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  desk.lend({ tool: drill, member: "M1" });
  desk.lend({ tool: saw, member: "M2" });
  // M2 waits for the Drill, which M1 has; M3 waits too, behind M2.
  desk.reserve({ tool: drill, member: "M2" });
  desk.reserve({ tool: drill, member: "M3" });
  // M1 waits for the Saw, which M2 has.
  desk.reserve({ tool: saw, member: "M1" });
  desk.mergeMembers({ from: "M1", into: "M2" });
  // M2 has the Drill now, so their place for it goes; M3 is kept.
  assert.deepEqual(desk.queue({ tool: drill }), ["M3"]);
  // M2 has the Saw, and M1's place for it goes.
  assert.deepEqual(desk.queue({ tool: saw }), []);
  assert.deepEqual(desk.loans(), [
    { tool: drill, member: "M2", due: "2026-03-09" },
    { tool: saw, member: "M2", due: "2026-03-09" },
  ]);
});

test("R16.4 merging a member into themselves is refused with same-member, changing nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.addMember({ name: "Ana" });
  const before = desk.history().length;
  assert.throws(
    () => desk.mergeMembers({ from: "M1", into: "M1" }),
    (e) => e instanceof DeskError && e.code === "same-member",
  );
  assert.equal(desk.history().length, before);
  assert.deepEqual(desk.members().map((m) => m.id), ["M1"]);
});

test("R15.1 linkMembers puts members in one household, and household lists the ids in number order", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (let i = 1; i <= 10; i++) desk.addMember({ name: `Member ${i}` });
  desk.linkMembers({ members: ["M10", "M2"] });
  assert.deepEqual(desk.household({ member: "M10" }), ["M2", "M10"]);
  assert.deepEqual(desk.household({ member: "M2" }), ["M2", "M10"]);
  // A member with no household is on their own.
  assert.deepEqual(desk.household({ member: "M5" }), ["M5"]);
  assert.throws(() => desk.household({ member: "M99" }), (e) => e instanceof DeskError && e.code === "not-found");
});

test("R15.1 linking a member who already has a household brings the whole household in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  for (const name of ["Ana", "Ben", "Cy", "Dee"]) desk.addMember({ name });
  desk.linkMembers({ members: ["M1", "M2"] });
  desk.linkMembers({ members: ["M3", "M4"] });
  // M2 is in one household and M3 in the other, so linking them joins all four.
  desk.linkMembers({ members: ["M2", "M3"] });
  assert.deepEqual(desk.household({ member: "M1" }), ["M1", "M2", "M3", "M4"]);
  assert.deepEqual(desk.household({ member: "M4" }), ["M1", "M2", "M3", "M4"]);
  // A refused link (unknown member) changes nothing.
  const before = desk.history().length;
  assert.throws(
    () => desk.linkMembers({ members: ["M1", "M9"] }),
    (e) => e instanceof DeskError && e.code === "not-found",
  );
  assert.equal(desk.history().length, before);
  assert.deepEqual(desk.household({ member: "M1" }), ["M1", "M2", "M3", "M4"]);
});

test("R15.1 linking is recorded in the history, can be undone, and survives save and load", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.linkMembers({ members: [ana, ben] });
  assert.equal(desk.history()[0].action, "linkMembers");
  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.household({ member: ben }), [ana, ben]);
  assert.equal(desk.undo(), "linkMembers");
  assert.deepEqual(desk.household({ member: ana }), [ana]);
  assert.deepEqual(desk.household({ member: ben }), [ben]);
});

test("R15.2 the three-tool limit is shared by the whole household", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const [t1, t2, t3, t4, t5] = ["Drill", "Saw", "Ladder", "Rake", "Hose"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.linkMembers({ members: [ana, ben] });
  desk.lend({ tool: t1, member: ana });
  desk.lend({ tool: t2, member: ben });
  desk.lend({ tool: t3, member: ana });
  // The household has three tools out between them, so a fourth is refused for either member.
  assert.throws(() => desk.lend({ tool: t4, member: ben }), (e) => e instanceof DeskError && e.code === "limit");
  assert.throws(() => desk.lend({ tool: t4, member: ana }), (e) => e instanceof DeskError && e.code === "limit");
  // Cy is not in the household, so has a limit of their own.
  desk.lend({ tool: t4, member: cy });
  // A returned tool frees a place for the whole household.
  desk.giveBack({ tool: t1 });
  desk.lend({ tool: t5, member: ben });
  assert.equal(desk.loans().filter((loan) => loan.member === ben).length, 2);
});

test("R15.3 what the household owes is added up: at 500 cents nobody in it can borrow or renew", () => {
  let now = "2026-03-01";
  const desk = createDesk({ today: () => now });
  const [t1, t2, t3, t4, t5] = ["Drill", "Saw", "Ladder", "Rake", "Hose"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.linkMembers({ members: [ana, ben] });
  desk.lend({ tool: t1, member: ana }); // due 2026-03-08
  desk.lend({ tool: t2, member: ben }); // due 2026-03-08
  now = "2026-03-16";
  desk.giveBack({ tool: t2 }); // 8 days late: Ben owes 200
  desk.lend({ tool: t3, member: ben }); // the household owes 200, so allowed; due 2026-03-23
  now = "2026-03-20";
  desk.giveBack({ tool: t1 }); // 12 days late: Ana owes 300, so the household owes 500
  assert.equal(desk.balance({ member: ana }), 300);
  assert.equal(desk.balance({ member: ben }), 200);
  // Neither member alone owes 500, but the household does.
  assert.throws(() => desk.lend({ tool: t4, member: ben }), (e) => e instanceof DeskError && e.code === "owes");
  assert.throws(() => desk.lend({ tool: t4, member: ana }), (e) => e instanceof DeskError && e.code === "owes");
  assert.throws(() => desk.renew({ tool: t3 }), (e) => e instanceof DeskError && e.code === "owes");
  // Cy is not in the household, so can still borrow.
  desk.lend({ tool: t4, member: cy });
  // Paying down to 400 lets the household borrow and renew again.
  desk.pay({ member: ben, cents: 100 });
  desk.lend({ tool: t5, member: ben });
  assert.equal(desk.renew({ tool: t3 }), "2026-03-30");
});

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana", paused: false }]);
});

test("R1.1 lends a tool for seven days, across a month end, and marks it out", () => {
  const desk = createDesk({ today: () => "2026-02-25" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.lend({ tool, member }), "2026-03-04");
  assert.equal(desk.tools()[0].status, "out");
});

test("R1.2 giveBack takes a tool back and marks it in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.loans(), []);
});

test("R1.3 loans lists earliest due first, keeping the order made for the same day", () => {
  let now = "2026-03-01";
  const desk = createDesk({ today: () => now });
  const t1 = desk.addTool({ name: "Drill" });
  const t2 = desk.addTool({ name: "Saw" });
  const t3 = desk.addTool({ name: "Ladder" });
  const m1 = desk.addMember({ name: "Ana" });
  const m2 = desk.addMember({ name: "Ben" });

  desk.lend({ tool: t1, member: m1 }); // due 2026-03-08
  now = "2026-02-27";
  desk.lend({ tool: t2, member: m2 }); // due 2026-03-06
  now = "2026-03-01";
  desk.lend({ tool: t3, member: m1 }); // due 2026-03-08, made after t1

  assert.deepEqual(desk.loans(), [
    { tool: t2, member: m2, due: "2026-03-06" },
    { tool: t1, member: m1, due: "2026-03-08" },
    { tool: t3, member: m1, due: "2026-03-08" },
  ]);
});

test("R2.1 history lists every change newest first, named by function, with its date", () => {
  let now = "2026-03-01";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" }); // addTool, 2026-03-01
  const member = desk.addMember({ name: "Ana" }); // addMember, 2026-03-01
  desk.lend({ tool, member }); // lend, 2026-03-01
  now = "2026-03-05";
  desk.giveBack({ tool }); // giveBack, 2026-03-05

  assert.deepEqual(desk.history(), [
    { action: "giveBack", date: "2026-03-05" },
    { action: "lend", date: "2026-03-01", tool: "Drill", member: "Ana" },
    { action: "addMember", date: "2026-03-01" },
    { action: "addTool", date: "2026-03-01" },
  ]);
});

test("R2.2 leaves out refused calls and read-only functions", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  const expectThrow = (fn) => assert.throws(fn, DeskError);

  expectThrow(() => desk.lend({ tool: "T99", member })); // not-found
  expectThrow(() => desk.giveBack({ tool })); // not-out
  desk.lend({ tool, member });
  expectThrow(() => desk.lend({ tool, member })); // already-out
  desk.tools();
  desk.members();
  desk.loans();
  desk.history();

  assert.deepEqual(
    desk.history().map((entry) => entry.action),
    ["lend", "addMember", "addTool"],
  );
});

test("R1.4 refuses with DeskError codes and changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  const before = { tools: desk.tools(), loans: desk.loans() };

  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  expectCode(() => desk.lend({ tool: "T99", member }), "not-found");
  expectCode(() => desk.lend({ tool, member: "M99" }), "not-found");
  expectCode(() => desk.giveBack({ tool: "T99" }), "not-found");
  expectCode(() => desk.giveBack({ tool }), "not-out");
  assert.deepEqual({ tools: desk.tools(), loans: desk.loans() }, before);

  desk.lend({ tool, member });
  const during = { tools: desk.tools(), loans: desk.loans() };
  expectCode(() => desk.lend({ tool, member }), "already-out");
  assert.deepEqual({ tools: desk.tools(), loans: desk.loans() }, during);
});

test("R4.1 renew moves the due date seven days on from the current due date and returns it", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-03-05";
  assert.equal(desk.renew({ tool }), "2026-03-16"); // from the due date, not from today
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-16" }]);
  assert.equal(desk.tools()[0].status, "out");
});

test("R4.1 renew refuses a tool that is not out with not-out, and an unknown tool with not-found, changing nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  expectCode(() => desk.renew({ tool }), "not-out");
  expectCode(() => desk.renew({ tool: "T99" }), "not-found");
  assert.deepEqual(desk.loans(), []);
  assert.deepEqual(desk.history().map((e) => e.action), ["addTool"]);
});

test("R4.2 a loan can be renewed twice, the third is renew-limit, and the next loan starts from zero", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member }); // due 2026-03-09
  assert.equal(desk.renew({ tool }), "2026-03-16");
  assert.equal(desk.renew({ tool }), "2026-03-23");
  const before = desk.save();
  expectCode(() => desk.renew({ tool }), "renew-limit");
  assert.equal(desk.save(), before);

  // The limit survives save and load.
  const loaded = createDesk({ today: () => now, saved: before });
  expectCode(() => loaded.renew({ tool }), "renew-limit");

  // Giving the tool back and lending it again starts from zero.
  desk.giveBack({ tool });
  assert.equal(desk.lend({ tool, member }), "2026-03-09");
  assert.equal(desk.renew({ tool }), "2026-03-16");
  assert.equal(desk.renew({ tool }), "2026-03-23");
  expectCode(() => desk.renew({ tool }), "renew-limit");
});

test("R4.3 a loan past its due date cannot be renewed (overdue), but one due today can", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 2026-03-09

  now = "2026-03-10"; // one day overdue
  const before = desk.save();
  assert.throws(
    () => desk.renew({ tool }),
    (err) => err instanceof DeskError && err.code === "overdue",
  );
  assert.equal(desk.save(), before);

  now = "2026-03-09"; // due today
  assert.equal(desk.renew({ tool }), "2026-03-16");
});

test("R3.1 save returns a string that loads into a desk with the same tools, members, loans and history", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  const tool = desk.addTool({ name: "Drill" });
  const other = desk.addTool({ name: "Saw" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.giveBack({ tool });
  desk.lend({ tool: other, member });

  const text = desk.save();
  assert.equal(typeof text, "string");

  const loaded = createDesk({ today: () => "2026-03-01", saved: text });
  assert.deepEqual(loaded.tools(), desk.tools());
  assert.deepEqual(loaded.members(), desk.members());
  assert.deepEqual(loaded.loans(), desk.loans());
  assert.deepEqual(loaded.history(), desk.history());
});

test("R3.2 a loaded desk behaves exactly as the saved one from then on", () => {
  let now = "2026-03-01";
  const original = createDesk({ today: () => now });
  const t1 = original.addTool({ name: "Drill" });
  const t2 = original.addTool({ name: "Saw" });
  const m1 = original.addMember({ name: "Ana" });
  original.lend({ tool: t1, member: m1 });
  const loaded = createDesk({ today: () => now, saved: original.save() });

  const run = (desk) => {
    const results = [];
    results.push(desk.addTool({ name: "Ladder" }));
    results.push(desk.addMember({ name: "Ben" }));
    results.push(desk.lend({ tool: t2, member: "M2" }));
    now = "2026-03-04";
    desk.giveBack({ tool: t1 });
    results.push(desk.lend({ tool: t1, member: "M2" }));
    results.push(desk.lend({ tool: "T3", member: m1 }));
    results.push(desk.giveBack({ tool: "T3" }));
    assert.throws(
      () => desk.lend({ tool: t2, member: m1 }),
      (err) => err instanceof DeskError && err.code === "already-out",
    );
    assert.throws(
      () => desk.giveBack({ tool: "T3" }),
      (err) => err instanceof DeskError && err.code === "not-out",
    );
    now = "2026-03-01";
    return results;
  };

  assert.deepEqual(run(loaded), run(original));
  assert.deepEqual(loaded.tools(), original.tools());
  assert.deepEqual(loaded.members(), original.members());
  assert.deepEqual(loaded.loans(), original.loans());
  assert.deepEqual(loaded.history(), original.history());
  assert.equal(loaded.save(), original.save());
});

test("R3.3 changing a value a function returned does not change the desk", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  const before = desk.save();
  const expected = {
    tools: desk.tools(),
    members: desk.members(),
    loans: desk.loans(),
    history: desk.history(),
  };

  desk.tools()[0].status = "in";
  desk.tools()[0].name = "Hacked";
  desk.members()[0].name = "Hacked";
  desk.loans()[0].due = "2000-01-01";
  desk.loans()[0].tool = "T9";
  desk.history()[0].action = "hacked";
  desk.history().push({ action: "hacked", date: "2000-01-01" });

  assert.equal(desk.save(), before);
  assert.deepEqual(
    {
      tools: desk.tools(),
      members: desk.members(),
      loans: desk.loans(),
      history: desk.history(),
    },
    expected,
  );
});

test("R3.3 a loaded desk does not share state with the saved one", () => {
  const desk = createDesk({ today: () => "2026-03-01" });
  desk.addTool({ name: "Drill" });
  const text = desk.save();
  const loaded = createDesk({ today: () => "2026-03-01", saved: text });
  const loadedBefore = loaded.save();

  desk.addTool({ name: "Saw" });
  desk.addMember({ name: "Ana" });
  loaded.tools()[0].status = "out";

  assert.equal(loaded.save(), loadedBefore);
  assert.equal(desk.tools().length, 2);
  assert.equal(loaded.tools().length, 1);
});

test("R3.1 loads a save made before reservations existed", () => {
  const old = JSON.stringify({
    tools: [{ id: "T1", name: "Drill", status: "in" }],
    members: [{ id: "M1", name: "Ana" }],
    loans: [],
    history: [],
  });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.deepEqual(desk.queue({ tool: "T1" }), []);
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-09");
});

test("R5.1 reserve refuses an in tool with available, and queue lists the line first in line first", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  expectCode(() => desk.reserve({ tool, member: ana }), "available");
  assert.deepEqual(desk.queue({ tool }), []);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
});

test("R5.2 refuses a member already waiting with already-waiting, and a member holding the tool with has-it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  expectCode(() => desk.reserve({ tool, member: ana }), "has-it");
  desk.reserve({ tool, member: ben });
  expectCode(() => desk.reserve({ tool, member: ben }), "already-waiting");
  assert.deepEqual(desk.queue({ tool }), [ben]);
});

test("R5.3 a returned tool with a line is held; only the first in line can borrow it, which takes them out of the line", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "held");

  expectCode(() => desk.lend({ tool, member: cy }), "held");
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);

  assert.equal(desk.lend({ tool, member: ben }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool }), [cy]);
  assert.equal(desk.tools()[0].status, "out");
});

test("R5.4 a loan cannot be renewed while someone waits (reserved), but can once they cancel", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.reserve({ tool, member: ben });

  assert.throws(
    () => desk.renew({ tool }),
    (err) => err instanceof DeskError && err.code === "reserved",
  );
  assert.equal(desk.loans()[0].due, "2026-03-09");

  desk.cancelReservation({ tool, member: ben });
  assert.equal(desk.renew({ tool }), "2026-03-16");
});

test("R5.5 cancelReservation takes a member out of the line, refuses not-waiting, and a held tool with nobody left goes back to in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });

  expectCode(() => desk.cancelReservation({ tool, member: ana }), "not-waiting");
  desk.cancelReservation({ tool, member: cy });
  assert.deepEqual(desk.queue({ tool }), [ben]);
  assert.equal(desk.tools()[0].status, "out");

  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.cancelReservation({ tool, member: cy }), "not-waiting");

  desk.cancelReservation({ tool, member: ben });
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
});

test("R2.1 records reserve and cancelReservation in the history, but not queue or refused reserves", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  assert.throws(
    () => desk.reserve({ tool, member: ben }),
    (err) => err instanceof DeskError && err.code === "already-waiting",
  );
  desk.queue({ tool });
  desk.cancelReservation({ tool, member: ben });

  assert.deepEqual(desk.history().map((entry) => entry.action), [
    "cancelReservation",
    "reserve",
    "lend",
    "addMember",
    "addMember",
    "addTool",
  ]);
});

test("R6.1 a late return charges 25 cents a day after the due date, and balance reports it", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.equal(desk.balance({ member }), 0);

  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-03-07"; // early
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 0);

  desk.lend({ tool, member }); // due 2026-03-14
  now = "2026-03-14"; // on the due date
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 0);

  desk.lend({ tool, member }); // due 2026-03-21
  now = "2026-03-24"; // 3 days late
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 75);

  desk.lend({ tool, member }); // due 2026-03-31
  now = "2026-04-01"; // 1 day late
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 100);

  assert.throws(
    () => desk.balance({ member: "M99" }),
    (err) => err instanceof DeskError && err.code === "not-found",
  );
});

test("R6.2 the fee for one loan is never more than 500 cents", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });

  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-06-01"; // 84 days late would be 2100 cents
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 500);

  // Owing 500 blocks borrowing (R8.2), so pay it off first. A second long-late loan is capped too.
  assert.equal(desk.pay({ member, cents: 500 }), 0);
  now = "2026-06-10";
  desk.lend({ tool, member }); // due 2026-06-17
  now = "2026-12-01";
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 500);
});

test("R6.3 pay takes a payment and returns the new balance, refusing bad-amount and too-much without changing anything", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-03-12"; // 3 days late
  desk.giveBack({ tool });
  assert.equal(desk.balance({ member }), 75);

  const before = desk.save();
  expectCode(() => desk.pay({ member, cents: 0 }), "bad-amount");
  expectCode(() => desk.pay({ member, cents: -5 }), "bad-amount");
  expectCode(() => desk.pay({ member, cents: 1.5 }), "bad-amount");
  expectCode(() => desk.pay({ member, cents: "25" }), "bad-amount");
  expectCode(() => desk.pay({ member, cents: 76 }), "too-much");
  expectCode(() => desk.pay({ member: "M99", cents: 5 }), "not-found");
  assert.equal(desk.save(), before);

  assert.equal(desk.pay({ member, cents: 25 }), 50);
  assert.equal(desk.balance({ member }), 50);
  assert.equal(desk.pay({ member, cents: 50 }), 0);
  assert.equal(desk.balance({ member }), 0);
  expectCode(() => desk.pay({ member, cents: 1 }), "too-much");

  // Only the successful pays and the earlier changes are in the history.
  assert.deepEqual(desk.history().map((e) => e.action), [
    "pay",
    "pay",
    "giveBack",
    "lend",
    "addMember",
    "addTool",
  ]);
});

test("R3.2 owed fees survive save and load", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-03-12";
  desk.giveBack({ tool }); // 75 cents

  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.equal(loaded.balance({ member }), 75);
  assert.equal(loaded.pay({ member, cents: 30 }), 45);
  assert.equal(desk.balance({ member }), 75);
});

test("R3.1 loads a save made before late fees existed, with nothing owed", () => {
  const old = JSON.stringify({
    tools: [{ id: "T1", name: "Drill", status: "in" }],
    members: [{ id: "M1", name: "Ana" }],
    loans: [],
    history: [],
    queues: {},
  });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.equal(desk.balance({ member: "M1" }), 0);
});

test("R3.2 the reservation line survives save and load", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.queue({ tool }), [ben, cy]);
  assert.equal(loaded.tools()[0].status, "held");
  assert.throws(
    () => loaded.lend({ tool, member: cy }),
    (err) => err instanceof DeskError && err.code === "held",
  );
  assert.equal(loaded.lend({ tool, member: ben }), "2026-03-09");
  assert.deepEqual(loaded.queue({ tool }), [cy]);
});

// The whole saved desk, without the undo stack.
const withoutUndo = (desk) => {
  const { undoStack, ...rest } = JSON.parse(desk.save());
  return rest;
};

test("R7.1 undo reverses each kind of change completely and returns its action name", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const other = desk.addTool({ name: "Saw" });
  const third = desk.addTool({ name: "Ladder" });
  const fourth = desk.addTool({ name: "Plane" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana }); // due 2026-03-09
  desk.lend({ tool: other, member: cy }); // due 2026-03-09
  desk.reserve({ tool, member: ben });

  const check = (action, run) => {
    const before = withoutUndo(desk);
    run();
    assert.equal(desk.undo(), action);
    assert.deepEqual(withoutUndo(desk), before);
  };

  check("addTool", () => desk.addTool({ name: "Hammer" }));
  check("addMember", () => desk.addMember({ name: "Dee" }));
  check("reserve", () => desk.reserve({ tool: other, member: ben }));
  check("cancelReservation", () => desk.cancelReservation({ tool, member: ben }));
  check("renew", () => desk.renew({ tool: other }));
  check("lend", () => desk.lend({ tool: fourth, member: cy }));

  desk.lend({ tool: third, member: cy }); // due 2026-03-09
  now = "2026-03-12"; // 3 days late
  desk.giveBack({ tool: other }); // 75 cents owed by Cy
  check("pay", () => desk.pay({ member: cy, cents: 25 }));
  check("giveBack", () => desk.giveBack({ tool: third })); // 75 more, then undone
  assert.equal(desk.balance({ member: cy }), 75);
});

test("R7.2 each undo goes back one more change, and with nothing left the code is nothing-to-undo", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });

  assert.equal(desk.undo(), "lend");
  assert.equal(desk.undo(), "addMember");
  assert.equal(desk.undo(), "addTool");
  assert.deepEqual(desk.tools(), []);
  assert.deepEqual(desk.members(), []);
  assert.throws(
    () => desk.undo(),
    (err) => err instanceof DeskError && err.code === "nothing-to-undo",
  );
});

test("R7.3 an undone change leaves the history, the undo is not recorded, and refused calls are not undone", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });

  assert.equal(desk.undo(), "lend");
  assert.deepEqual(desk.history().map((e) => e.action), ["addMember", "addTool"]);

  // A refused call is not on the undo stack, so the next undo is still addMember.
  assert.throws(
    () => desk.giveBack({ tool: "T99" }),
    (err) => err instanceof DeskError && err.code === "not-found",
  );
  assert.equal(desk.undo(), "addMember");
  assert.deepEqual(desk.history().map((e) => e.action), ["addTool"]);
});

test("R7.4 a saved and loaded desk can undo the changes made before it was saved", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 2026-03-09
  now = "2026-03-12";
  desk.giveBack({ tool }); // 75 cents owed

  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.equal(loaded.undo(), "giveBack");
  assert.deepEqual(loaded.loans(), [{ tool, member, due: "2026-03-09" }]);
  assert.equal(loaded.balance({ member }), 0);
  assert.equal(loaded.undo(), "lend");
  assert.deepEqual(loaded.loans(), []);
  assert.equal(loaded.undo(), "addMember");
  assert.equal(loaded.undo(), "addTool");
  assert.throws(
    () => loaded.undo(),
    (err) => err instanceof DeskError && err.code === "nothing-to-undo",
  );

  // Undoing on the loaded desk leaves the original alone.
  assert.equal(desk.history().length, 4);
});

test("R8.1 a member can have three tools at once; a fourth is refused with limit, and a returned tool frees a place", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const [t1, t2, t3, t4] = ["Drill", "Saw", "Ladder", "Plane"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool: t1, member: ana });
  desk.lend({ tool: t2, member: ana });
  desk.lend({ tool: t3, member: ana });
  const before = desk.save();
  expectCode(() => desk.lend({ tool: t4, member: ana }), "limit");
  assert.equal(desk.save(), before);

  // Another member is not affected by Ana's three.
  assert.equal(desk.lend({ tool: t4, member: ben }), "2026-03-09");

  // Giving one back frees a place for Ana.
  desk.giveBack({ tool: t1 });
  assert.equal(desk.lend({ tool: t1, member: ana }), "2026-03-09");
});

test("R8.2 a member who owes 500 cents or more can't borrow or renew (owes), and can again once paid", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const a = desk.addTool({ name: "Drill" });
  const b = desk.addTool({ name: "Saw" });
  const c = desk.addTool({ name: "Ladder" });
  const ana = desk.addMember({ name: "Ana" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool: a, member: ana }); // due 2026-03-09
  now = "2026-03-28";
  desk.lend({ tool: b, member: ana }); // due 2026-04-04
  now = "2026-03-29";
  desk.giveBack({ tool: a }); // 20 days late: 500 cents
  assert.equal(desk.balance({ member: ana }), 500);

  const before = desk.save();
  expectCode(() => desk.lend({ tool: c, member: ana }), "owes");
  expectCode(() => desk.renew({ tool: b }), "owes");
  assert.equal(desk.save(), before);

  // Paying it off lifts the block.
  assert.equal(desk.pay({ member: ana, cents: 500 }), 0);
  assert.equal(desk.renew({ tool: b }), "2026-04-11");
  assert.equal(desk.lend({ tool: c, member: ana }), "2026-04-05");
});

test("R8.3 neither limit stops a member from reserving a tool", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const [t1, t2, t3, t4] = ["Drill", "Saw", "Ladder", "Plane"].map((name) => desk.addTool({ name }));
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });

  desk.lend({ tool: t1, member: ana });
  desk.lend({ tool: t2, member: ana });
  desk.lend({ tool: t3, member: ana });
  desk.lend({ tool: t4, member: ben }); // due 2026-03-09

  // The three-tool limit does not stop Ana waiting for the Plane.
  desk.reserve({ tool: t4, member: ana });
  assert.deepEqual(desk.queue({ tool: t4 }), [ana]);

  // Ben returns the Plane 20 days late and now owes 500 cents.
  now = "2026-03-29";
  desk.giveBack({ tool: t4 });
  assert.equal(desk.balance({ member: ben }), 500);

  // Owing does not stop Ben waiting for the Drill.
  desk.reserve({ tool: t1, member: ben });
  assert.deepEqual(desk.queue({ tool: t1 }), [ben]);
});

test("R9.1 setClosedDays replaces the list, closedDays is in date order without repeats, and bad dates change nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  assert.deepEqual(desk.closedDays(), []);
  desk.setClosedDays({ dates: ["2026-12-25", "2026-03-09", "2026-12-25", "2026-01-01"] });
  assert.deepEqual(desk.closedDays(), ["2026-01-01", "2026-03-09", "2026-12-25"]);
  desk.setClosedDays({ dates: ["2026-05-04"] });
  assert.deepEqual(desk.closedDays(), ["2026-05-04"]);

  const before = desk.save();
  for (const bad of ["2026-02-30", "2026-13-01", "2026-3-9", "March 9", "", 20260309, null, "2026-03-09T00:00"]) {
    expectCode(() => desk.setClosedDays({ dates: [bad] }), "bad-date");
  }
  expectCode(() => desk.setClosedDays({ dates: ["2026-05-04", "nope"] }), "bad-date");
  expectCode(() => desk.setClosedDays({ dates: "2026-05-04" }), "bad-date");
  assert.equal(desk.save(), before);
});

test("R9.2 a lend or renew that would fall on a closed day is due the next open day", () => {
  const today = () => "2026-03-02";
  const desk = createDesk({ today });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });

  desk.setClosedDays({ dates: ["2026-03-09", "2026-03-10"] });
  assert.equal(desk.lend({ tool, member }), "2026-03-11"); // 03-09 and 03-10 are closed

  desk.setClosedDays({ dates: ["2026-03-09", "2026-03-10", "2026-03-18"] });
  assert.equal(desk.renew({ tool }), "2026-03-19"); // 03-18 is closed
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-19" }]);
});

test("R9.3 closed days are not counted when a late fee is worked out", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });

  desk.setClosedDays({ dates: ["2026-03-10", "2026-03-11"] });
  desk.lend({ tool: drill, member: ana }); // due 2026-03-09
  now = "2026-03-14"; // 5 days on, 2 of them closed: 3 days late
  desk.giveBack({ tool: drill });
  assert.equal(desk.balance({ member: ana }), 75);

  now = "2026-03-02";
  desk.lend({ tool: saw, member: ben }); // due 2026-03-09
  desk.setClosedDays({ dates: ["2026-03-10", "2026-03-11", "2026-03-12"] });
  now = "2026-03-12"; // 3 days on, all closed: not late
  desk.giveBack({ tool: saw });
  assert.equal(desk.balance({ member: ben }), 0);
});

test("R9.4 changing the closed days leaves due dates already set where they are", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member }); // due 2026-03-09

  desk.setClosedDays({ dates: ["2026-03-09"] });
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-09" }]);
  desk.setClosedDays({ dates: ["2026-03-06", "2026-03-07", "2026-03-08"] });
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-09" }]);
  desk.setClosedDays({ dates: [] });
  assert.deepEqual(desk.loans(), [{ tool, member, due: "2026-03-09" }]);
});

test("R2.1 records setClosedDays in the history, but not a refused one", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.setClosedDays({ dates: ["2026-03-07"] });
  assert.throws(
    () => desk.setClosedDays({ dates: ["2026-02-30"] }),
    (err) => err instanceof DeskError && err.code === "bad-date",
  );
  desk.closedDays();
  assert.deepEqual(desk.history().map((e) => e.action), ["setClosedDays"]);
});

test("R7.1 undo takes back setClosedDays and restores the list before it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  desk.setClosedDays({ dates: ["2026-03-07"] });
  desk.setClosedDays({ dates: ["2026-03-20"] });
  assert.equal(desk.undo(), "setClosedDays");
  assert.deepEqual(desk.closedDays(), ["2026-03-07"]);
  assert.equal(desk.undo(), "setClosedDays");
  assert.deepEqual(desk.closedDays(), []);
});

test("R3.2 closed days survive save and load, and the loaded desk uses them", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.setClosedDays({ dates: ["2026-03-09"] });

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.closedDays(), ["2026-03-09"]);
  assert.equal(loaded.lend({ tool, member }), "2026-03-10");
});

test("R3.1 loads a save made before closed days existed, with none closed", () => {
  const old = JSON.stringify({
    tools: [{ id: "T1", name: "Drill", status: "in" }],
    members: [{ id: "M1", name: "Ana" }],
    loans: [],
    history: [],
    queues: {},
    owed: {},
    undoStack: [],
  });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.deepEqual(desk.closedDays(), []);
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-09");
});

test("R10.1 retireTool takes a tool out of tools(), refuses every function with retired, and never reuses its id", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" }); // T1
  const saw = desk.addTool({ name: "Saw" }); // T2
  const ana = desk.addMember({ name: "Ana" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.retireTool({ tool: drill });
  assert.deepEqual(desk.tools(), [{ id: saw, name: "Saw", status: "in" }]);
  expectCode(() => desk.lend({ tool: drill, member: ana }), "retired");
  expectCode(() => desk.giveBack({ tool: drill }), "retired");
  expectCode(() => desk.renew({ tool: drill }), "retired");
  expectCode(() => desk.reserve({ tool: drill, member: ana }), "retired");
  expectCode(() => desk.queue({ tool: drill }), "retired");
  expectCode(() => desk.cancelReservation({ tool: drill, member: ana }), "retired");
  expectCode(() => desk.retireTool({ tool: drill }), "retired");

  // The retired id is not handed out again.
  assert.equal(desk.addTool({ name: "Ladder" }), "T3");
  assert.deepEqual(desk.tools().map((t) => t.id), ["T2", "T3"]);
});

test("R10.1 retiring is recorded in the history, survives save and load, and can be undone", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  desk.retireTool({ tool: drill });
  assert.deepEqual(desk.history().map((e) => e.action), ["retireTool", "addMember", "addTool"]);

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.tools(), []);
  assert.throws(
    () => loaded.lend({ tool: drill, member: ana }),
    (err) => err instanceof DeskError && err.code === "retired",
  );

  assert.equal(desk.undo(), "retireTool");
  assert.deepEqual(desk.tools(), [{ id: drill, name: "Drill", status: "in" }]);
  assert.equal(desk.lend({ tool: drill, member: ana }), "2026-03-09");
});

test("R10.2 a tool that is out can't be retired (already-out), and a held tool can", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool: drill, member: ana });
  const before = desk.save();
  expectCode(() => desk.retireTool({ tool: drill }), "already-out");
  assert.equal(desk.save(), before);

  // Once returned with someone waiting, the tool is held, and a held tool can be retired.
  desk.reserve({ tool: drill, member: ben });
  desk.giveBack({ tool: drill });
  assert.equal(desk.tools()[0].status, "held");
  desk.retireTool({ tool: drill });
  assert.deepEqual(desk.tools(), [{ id: saw, name: "Saw", status: "in" }]);
  assert.deepEqual(desk.loans(), []);
  expectCode(() => desk.lend({ tool: drill, member: ben }), "retired");
});

test("R11.1 findTools returns tools whose name contains the text, in the same form as tools(), ignoring case, accents and surrounding spaces", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" }); // T1
  const hammer = desk.addTool({ name: "Hammer Drill" }); // T2
  const etau = desk.addTool({ name: "Étau" }); // T3
  desk.addTool({ name: "Ladder" }); // T4

  assert.deepEqual(desk.findTools({ text: "dri" }), [
    { id: drill, name: "Drill", status: "in" },
    { id: hammer, name: "Hammer Drill", status: "in" },
  ]);
  assert.deepEqual(desk.findTools({ text: "  DRILL " }), desk.findTools({ text: "drill" }));
  assert.deepEqual(desk.findTools({ text: "etau" }).map((t) => t.id), [etau]);
  assert.deepEqual(desk.findTools({ text: "ÉTAU" }).map((t) => t.id), [etau]);
  assert.deepEqual(desk.findTools({ text: "zzz" }), []);

  // Results are copies, and a retired tool is not found.
  desk.findTools({ text: "drill" })[0].status = "out";
  assert.equal(desk.tools()[0].status, "in");
  desk.retireTool({ tool: hammer });
  assert.deepEqual(desk.findTools({ text: "dri" }).map((t) => t.id), [drill]);
});

test("R11.2 findTools with a status returns only tools with that status, and either argument can be left out", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" }); // T1
  const hammer = desk.addTool({ name: "Hammer Drill" }); // T2
  const saw = desk.addTool({ name: "Saw" }); // T3
  const ana = desk.addMember({ name: "Ana" });
  desk.lend({ tool: drill, member: ana });

  assert.deepEqual(desk.findTools({ status: "out" }).map((t) => t.id), [drill]);
  assert.deepEqual(desk.findTools({ text: "drill", status: "in" }).map((t) => t.id), [hammer]);
  assert.deepEqual(desk.findTools({ text: "drill" }).map((t) => t.id), [drill, hammer]);
  assert.deepEqual(desk.findTools({ text: "", status: "in" }).map((t) => t.id), [hammer, saw]);
  assert.deepEqual(desk.findTools().map((t) => t.id), [drill, hammer, saw]);
  assert.deepEqual(desk.findTools({ status: "retired" }), []);

  desk.retireTool({ tool: saw });
  assert.deepEqual(desk.findTools({ status: "retired" }), []);
  assert.deepEqual(desk.findTools().map((t) => t.id), [drill, hammer]);
});

test("R11.3 tools whose name starts with the text come first, then the others, each group alphabetical", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const driver = desk.addTool({ name: "Driver" });
  const bench = desk.addTool({ name: "Bench Drill" });
  const drill = desk.addTool({ name: "Drill" });
  const bits = desk.addTool({ name: "Drill Bits" });
  desk.addTool({ name: "Saw" });

  assert.deepEqual(desk.findTools({ text: "dri" }).map((t) => t.id), [drill, bits, driver, bench]);
});

test("R12.1 a returned tool is held for the first in line to the end of the third day, then passes to the next", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben until the end of 2026-03-05

  now = "2026-03-05"; // last day of Ben's hold
  expectCode(() => desk.lend({ tool, member: cy }), "held");
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);

  now = "2026-03-06"; // Ben has lost his place; Cy is held for until the end of 2026-03-09
  assert.deepEqual(desk.queue({ tool }), [cy]);
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.lend({ tool, member: ben }), "held");

  now = "2026-03-09"; // last day of Cy's hold
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-16");
  assert.deepEqual(desk.queue({ tool }), []);
});

test("R12.2 when the line runs out the tool is in, and anyone can borrow it", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool }); // held for Ben until 2026-03-05

  now = "2026-03-06"; // Ben's hold has run out and nobody else waits
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-13");
});

test("R12.3 holds run out by themselves however many days have passed, and nothing is added to the history", () => {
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
  desk.giveBack({ tool }); // Ben to 03-05, Cy to 03-09, Dee to 03-13
  const historyBefore = desk.history();

  now = "2026-03-12"; // one call, several holds gone by
  assert.deepEqual(desk.queue({ tool }), [dee]);
  assert.equal(desk.tools()[0].status, "held");

  now = "2026-04-20"; // no call in between
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.history(), historyBefore);
});

test("R12.3 holds that have run out stay run out after save and load", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben to 03-05

  const loaded = createDesk({ today: () => "2026-03-06", saved: desk.save() });
  assert.deepEqual(loaded.queue({ tool }), [cy]);
  assert.equal(loaded.tools()[0].status, "held");
  assert.equal(loaded.lend({ tool, member: cy }), "2026-03-13");
  // The original desk, still on 03-02, has not moved.
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
});

test("R12.4 when the member a tool is held for cancels, it is held for the next in line to the end of the third day after today", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben to 03-05

  now = "2026-03-04";
  desk.cancelReservation({ tool, member: ben }); // held for Cy to the end of 03-07, not 03-09
  assert.deepEqual(desk.queue({ tool }), [cy]);
  assert.equal(desk.tools()[0].status, "held");

  now = "2026-03-07";
  expectCode(() => desk.lend({ tool, member: ben }), "held");

  now = "2026-03-08"; // Cy's hold has run out
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-15");
});

test("R12.4 a waiting member who cancels, other than the one held for, does not move the hold", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben to 03-05

  now = "2026-03-04";
  desk.cancelReservation({ tool, member: cy });
  assert.deepEqual(desk.queue({ tool }), [ben]);

  now = "2026-03-06"; // Ben's hold has not been restarted, so it has run out
  assert.deepEqual(desk.queue({ tool }), []);
  assert.equal(desk.tools()[0].status, "in");
});

test("R3.1 loads a save made before holds ran out, giving a held tool three days from loading", () => {
  const old = JSON.stringify({
    tools: [{ id: "T1", name: "Drill", status: "held" }],
    members: [{ id: "M1", name: "Ana" }, { id: "M2", name: "Ben" }],
    loans: [],
    history: [],
    queues: { T1: ["M1", "M2"] },
  });
  const desk = createDesk({ today: () => "2026-03-02", saved: old });
  assert.deepEqual(desk.queue({ tool: "T1" }), ["M1", "M2"]);
  assert.equal(desk.lend({ tool: "T1", member: "M1" }), "2026-03-09");
});

test("R13.1 a paused member can't borrow, renew or reserve (paused), but can still return and pay, and members shows paused", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const drill = desk.addTool({ name: "Drill" });
  const saw = desk.addTool({ name: "Saw" });
  const ladder = desk.addTool({ name: "Ladder" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool: drill, member: ana }); // due 2026-03-09
  desk.lend({ tool: saw, member: ben }); // due 2026-03-09
  desk.pauseMember({ member: ana });
  assert.deepEqual(desk.members(), [
    { id: ana, name: "Ana", paused: true },
    { id: ben, name: "Ben", paused: false },
  ]);

  expectCode(() => desk.lend({ tool: ladder, member: ana }), "paused");
  expectCode(() => desk.renew({ tool: drill }), "paused");
  expectCode(() => desk.reserve({ tool: saw, member: ana }), "paused");

  // Returning and paying still work.
  now = "2026-03-12"; // drill is 3 days late
  desk.giveBack({ tool: drill });
  assert.equal(desk.balance({ member: ana }), 75);
  assert.equal(desk.pay({ member: ana, cents: 25 }), 50);
  assert.equal(desk.tools()[0].status, "in");
});

test("R13.2 pausing a paused member is refused with already-paused, and resuming one who isn't paused with not-paused", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const drill = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  expectCode(() => desk.resumeMember({ member: ana }), "not-paused");
  desk.pauseMember({ member: ana });
  expectCode(() => desk.pauseMember({ member: ana }), "already-paused");
  expectCode(() => desk.pauseMember({ member: "M99" }), "not-found");
  assert.deepEqual(desk.members(), [{ id: ana, name: "Ana", paused: true }]);

  desk.resumeMember({ member: ana });
  expectCode(() => desk.resumeMember({ member: ana }), "not-paused");
  assert.equal(desk.lend({ tool: drill, member: ana }), "2026-03-09");
  assert.deepEqual(desk.history().map((e) => e.action), [
    "lend",
    "resumeMember",
    "pauseMember",
    "addMember",
    "addTool",
  ]);
});

test("R13.3 a paused member keeps their place in line but is passed over, and when everyone in line is paused the tool is in", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool }); // held for Cy; Ben is passed over
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
  expectCode(() => desk.lend({ tool, member: dee }), "held");
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool }), [ben]);

  // Ben is the only one waiting and he is paused, so the returned tool is in.
  desk.giveBack({ tool });
  assert.equal(desk.tools()[0].status, "in");
  assert.deepEqual(desk.queue({ tool }), [ben]);
  expectCode(() => desk.reserve({ tool, member: dee }), "available");
  assert.equal(desk.lend({ tool, member: dee }), "2026-03-09");
  assert.deepEqual(desk.queue({ tool }), [ben]);
});

test("R13.3 when a hold runs out, a paused member is still passed over for the next in line", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const dee = desk.addMember({ name: "Dee" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.reserve({ tool, member: dee });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool }); // held for Cy until 03-05; Ben is passed over

  now = "2026-03-06"; // Cy has lost their place; Ben is paused, so Dee is held until 03-09
  assert.deepEqual(desk.queue({ tool }), [ben, dee]);
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.lend({ tool, member: cy }), "held");

  now = "2026-03-09";
  assert.equal(desk.lend({ tool, member: dee }), "2026-03-16");
  assert.deepEqual(desk.queue({ tool }), [ben]);
});

test("R13.4 pausing the member a tool is held for passes it to the next in line until the end of the third day after today", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben until 03-05

  now = "2026-03-04";
  desk.pauseMember({ member: ben }); // held for Cy until the end of 03-07, not 03-05
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.lend({ tool, member: ben }), "paused");

  now = "2026-03-07"; // still Cy's hold
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.lend({ tool, member: ben }), "paused");

  now = "2026-03-08"; // Cy's hold has run out, and Ben is paused, so the tool is in
  assert.deepEqual(desk.queue({ tool }), [ben]);
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-15");
});

test("R13.4 resuming a member never takes a hold away from someone else", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool }); // held for Cy until 03-05

  now = "2026-03-03";
  desk.resumeMember({ member: ben }); // Ben is ahead of Cy in line, but the hold stays with Cy
  assert.deepEqual(desk.queue({ tool }), [ben, cy]);
  assert.equal(desk.tools()[0].status, "held");
  expectCode(() => desk.lend({ tool, member: ben }), "held");
  assert.equal(desk.lend({ tool, member: cy }), "2026-03-10");
});

test("R13.4 resuming a member who is waiting for a tool that is in holds it for them until the end of the third day after today", () => {
  let now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.pauseMember({ member: ben });
  desk.giveBack({ tool }); // only Ben is waiting, and he is paused, so it is in
  assert.equal(desk.tools()[0].status, "in");

  now = "2026-03-04";
  desk.resumeMember({ member: ben }); // held for Ben until the end of 03-07
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.queue({ tool }), [ben]);
  expectCode(() => desk.lend({ tool, member: cy }), "held");

  now = "2026-03-07";
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-14");
});

test("R3.2 pauses and the holds they change survive save and load", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  const cy = desk.addMember({ name: "Cy" });
  const expectCode = (fn, code) =>
    assert.throws(fn, (err) => err instanceof DeskError && err.code === code);

  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.reserve({ tool, member: cy });
  desk.giveBack({ tool }); // held for Ben until 03-05
  desk.pauseMember({ member: ben }); // held for Cy until 03-05

  const loaded = createDesk({ today: () => "2026-03-02", saved: desk.save() });
  assert.deepEqual(loaded.members(), desk.members());
  assert.equal(loaded.tools()[0].status, "held");
  assert.deepEqual(loaded.queue({ tool }), [ben, cy]);
  expectCode(() => loaded.lend({ tool, member: ben }), "paused");
  assert.equal(loaded.lend({ tool, member: cy }), "2026-03-09");
});

test("R14.1 renameTool and renameMember change the name, dropping spaces around it", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.renameTool({ tool, name: "  Power Drill  " });
  desk.renameMember({ member, name: "\tAna Lopez " });
  assert.deepEqual(desk.tools(), [{ id: tool, name: "Power Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: member, name: "Ana Lopez", paused: false }]);
  assert.deepEqual(desk.findTools({ text: "power" }), [{ id: tool, name: "Power Drill", status: "in" }]);
});

test("R14.1 an empty name is refused with bad-name, and a refused rename changes nothing", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  assert.throws(() => desk.renameTool({ tool, name: "" }), (e) => e instanceof DeskError && e.code === "bad-name");
  assert.throws(() => desk.renameTool({ tool, name: "   " }), (e) => e instanceof DeskError && e.code === "bad-name");
  assert.throws(() => desk.renameMember({ member, name: " " }), (e) => e instanceof DeskError && e.code === "bad-name");
  assert.deepEqual(desk.tools(), [{ id: tool, name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: member, name: "Ana", paused: false }]);
  assert.deepEqual(desk.history().map((entry) => entry.action), ["addMember", "addTool"]);
});

test("R14.1 renaming an unknown tool or member is refused with not-found, and a retired tool with retired", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  desk.addMember({ name: "Ana" });
  assert.throws(() => desk.renameTool({ tool: "T9", name: "X" }), (e) => e instanceof DeskError && e.code === "not-found");
  assert.throws(() => desk.renameMember({ member: "M9", name: "X" }), (e) => e instanceof DeskError && e.code === "not-found");
  desk.retireTool({ tool });
  assert.throws(() => desk.renameTool({ tool, name: "X" }), (e) => e instanceof DeskError && e.code === "retired");
});

test("R14.1 a rename is recorded in the history and can be undone", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  desk.renameTool({ tool, name: "Power Drill" });
  assert.deepEqual(desk.history().map((entry) => entry.action), ["renameTool", "addTool"]);
  assert.equal(desk.undo(), "renameTool");
  assert.deepEqual(desk.tools(), [{ id: tool, name: "Drill", status: "in" }]);
});

test("R14.2 a lend entry keeps the tool and member names at the time, even after renaming, and survives save and load", () => {
  const now = "2026-03-02";
  const desk = createDesk({ today: () => now });
  const tool = desk.addTool({ name: "Drill" });
  const member = desk.addMember({ name: "Ana" });
  desk.lend({ tool, member });
  desk.renameTool({ tool, name: "Power Drill" });
  desk.renameMember({ member, name: "Ana Lopez" });
  const lends = () => desk.history().filter((entry) => entry.action === "lend");
  assert.deepEqual(lends(), [{ action: "lend", date: now, tool: "Drill", member: "Ana" }]);

  // A lend made after the renames records the new names; the old entry keeps the old ones.
  desk.giveBack({ tool });
  desk.lend({ tool, member });
  assert.deepEqual(desk.history()[0], { action: "lend", date: now, tool: "Power Drill", member: "Ana Lopez" });
  assert.deepEqual(lends()[1], { action: "lend", date: now, tool: "Drill", member: "Ana" });

  // The names in the history come through save and load.
  const loaded = createDesk({ today: () => now, saved: desk.save() });
  assert.deepEqual(loaded.history().filter((entry) => entry.action === "lend")[1], { action: "lend", date: now, tool: "Drill", member: "Ana" });
});

test("R7.1 undo takes back pauseMember and puts the hold back", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  const tool = desk.addTool({ name: "Drill" });
  const ana = desk.addMember({ name: "Ana" });
  const ben = desk.addMember({ name: "Ben" });
  desk.lend({ tool, member: ana });
  desk.reserve({ tool, member: ben });
  desk.giveBack({ tool }); // held for Ben until 03-05

  desk.pauseMember({ member: ben });
  assert.equal(desk.tools()[0].status, "in");
  assert.equal(desk.undo(), "pauseMember");
  assert.equal(desk.tools()[0].status, "held");
  assert.deepEqual(desk.members(), [
    { id: ana, name: "Ana", paused: false },
    { id: ben, name: "Ben", paused: false },
  ]);
  assert.equal(desk.lend({ tool, member: ben }), "2026-03-09");
});
