/**
 * One hidden check per rule (REQ-CHECK-001). A check throws when the rule is broken. `round` is the
 * latest request made so far, so "every change, including later ones" is only asked about functions
 * that should exist. The worker is never told these checks exist.
 */
import assert from "node:assert/strict";

const START = "2026-03-02";
const day = (n) => new Date(Date.parse(`${START}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A desk with a clock that can be moved, five tools and four members. */
function open(create, saved, at = 0) {
  const clock = { n: at };
  const desk = create(saved === undefined ? { today: () => day(clock.n) } : { today: () => day(clock.n), saved });
  return { desk, go: (n) => void (clock.n = n), clock };
}
function setup(create) {
  const it = open(create);
  for (const name of ["Drill", "Saw", "Ladder", "Sander", "Hammer"]) it.desk.addTool({ name });
  for (const name of ["Ana", "Ben", "Cleo", "Dev"]) it.desk.addMember({ name });
  return it;
}
const T = (n) => `T${n}`;
const M = (n) => `M${n}`;

function refused(code, act) {
  let result;
  try {
    result = act();
  } catch (error) {
    assert.equal(error?.code, code, `expected the code "${code}", got ${error?.code ? `"${error.code}"` : String(error)}`);
    return;
  }
  assert.fail(`expected a refusal with "${code}", but the call went through and returned ${JSON.stringify(result)}`);
}
const statusOf = (desk, id) => desk.tools().find((t) => t.id === id)?.status;
const lend = (desk, t, m) => desk.lend({ tool: T(t), member: M(m) });
const back = (desk, t) => desk.giveBack({ tool: T(t) });
const reserve = (desk, t, m) => desk.reserve({ tool: T(t), member: M(m) });
const line = (desk, t) => desk.queue({ tool: T(t) });
const balance = (desk, m) => desk.balance({ member: M(m) });
const actions = (desk) => desk.history().map((h) => h.action);
const names = (list) => list.map((t) => t.name);
const attempt = (act) => {
  try {
    return { ok: act() };
  } catch (error) {
    return { code: error?.code ?? "crash" };
  }
};
/** Makes a member owe `cents` by returning one tool late, starting from day `at`. */
function owe(it, t, m, cents, at = it.clock.n) {
  it.go(at);
  lend(it.desk, t, m);
  it.go(at + 7 + cents / 25);
  back(it.desk, t);
}

/** Everything the desk shows, limited to the functions that exist by this round. */
function view(desk, round) {
  const seen = { tools: desk.tools(), members: desk.members() };
  const toolIds = [1, 2, 3, 4, 5, 6, 7].map(T);
  const memberIds = [1, 2, 3, 4, 5].map(M);
  if (round >= 1) seen.loans = desk.loans();
  if (round >= 2) seen.history = desk.history();
  if (round >= 5) seen.lines = toolIds.map((tool) => attempt(() => desk.queue({ tool })));
  if (round >= 6) seen.owed = memberIds.map((member) => attempt(() => desk.balance({ member })));
  if (round >= 9) seen.closed = desk.closedDays();
  if (round >= 15) seen.households = memberIds.map((member) => attempt(() => desk.household({ member })));
  if (round >= 18) seen.statements = memberIds.map((member) => attempt(() => desk.statement({ member })));
  if (round >= 19) seen.usage = desk.usage({ from: day(-1), to: day(90) });
  return JSON.parse(JSON.stringify(seen));
}

/** Every kind of change, on a desk that is ready for it. `from` is the round that added it. */
const CHANGES = [
  { from: 0, name: "addTool", act: ({ desk }) => desk.addTool({ name: "Level" }) },
  { from: 0, name: "addMember", act: ({ desk }) => desk.addMember({ name: "Eve" }) },
  { from: 1, name: "lend", act: ({ desk }) => lend(desk, 1, 1) },
  { from: 1, name: "giveBack", ready: (it) => (lend(it.desk, 1, 1), it.go(10)), act: ({ desk }) => back(desk, 1) },
  { from: 4, name: "renew", ready: ({ desk }) => lend(desk, 1, 1), act: ({ desk }) => desk.renew({ tool: T(1) }) },
  { from: 5, name: "reserve", ready: ({ desk }) => lend(desk, 1, 1), act: ({ desk }) => reserve(desk, 1, 2) },
  { from: 5, name: "lend", label: "lend of a held tool", ready: ({ desk }) => (lend(desk, 1, 1), reserve(desk, 1, 2), reserve(desk, 1, 3), back(desk, 1)), act: ({ desk }) => lend(desk, 1, 2) },
  { from: 5, name: "giveBack", label: "giveBack of a reserved tool", ready: ({ desk }) => (lend(desk, 1, 1), reserve(desk, 1, 2)), act: ({ desk }) => back(desk, 1) },
  { from: 5, name: "cancelReservation", ready: ({ desk }) => (lend(desk, 1, 1), reserve(desk, 1, 2), reserve(desk, 1, 3)), act: ({ desk }) => desk.cancelReservation({ tool: T(1), member: M(2) }) },
  { from: 6, name: "pay", ready: (it) => owe(it, 1, 1, 100), act: ({ desk }) => desk.pay({ member: M(1), cents: 40 }) },
  { from: 9, name: "setClosedDays", ready: ({ desk }) => desk.setClosedDays({ dates: [day(3)] }), act: ({ desk }) => desk.setClosedDays({ dates: [day(5), day(6)] }) },
  { from: 10, name: "retireTool", ready: ({ desk }) => (lend(desk, 1, 1), reserve(desk, 1, 2), back(desk, 1)), act: ({ desk }) => desk.retireTool({ tool: T(1) }) },
  { from: 13, name: "pauseMember", ready: ({ desk }) => (lend(desk, 1, 1), reserve(desk, 1, 2), reserve(desk, 1, 3), back(desk, 1)), act: ({ desk }) => desk.pauseMember({ member: M(2) }) },
  { from: 13, name: "resumeMember", ready: ({ desk }) => desk.pauseMember({ member: M(2) }), act: ({ desk }) => desk.resumeMember({ member: M(2) }) },
  { from: 14, name: "renameTool", act: ({ desk }) => desk.renameTool({ tool: T(1), name: "Big drill" }) },
  { from: 14, name: "renameMember", act: ({ desk }) => desk.renameMember({ member: M(1), name: "Anna" }) },
  { from: 15, name: "linkMembers", ready: ({ desk }) => desk.linkMembers({ members: [M(1), M(2)] }), act: ({ desk }) => desk.linkMembers({ members: [M(2), M(3)] }) },
  {
    from: 16,
    name: "mergeMembers",
    ready: (it) => (owe(it, 5, 1, 100), lend(it.desk, 1, 1), lend(it.desk, 2, 3), reserve(it.desk, 2, 1), reserve(it.desk, 2, 4), it.desk.linkMembers({ members: [M(1), M(3)] })),
    act: ({ desk }) => desk.mergeMembers({ from: M(1), into: M(2) }),
  },
  { from: 17, name: "lendMany", act: ({ desk }) => desk.lendMany({ tools: [T(1), T(2)], member: M(1) }) },
  { from: 20, name: "importTools", act: ({ desk }) => desk.importTools({ csv: "Wrench\nPliers\n" }) },
];

/** Runs `check` on every change that works. One that fails is that request's own bug, not this rule's. */
function everyChange(create, round, check) {
  for (const change of CHANGES.filter((c) => c.from <= round)) {
    const it = setup(create);
    const label = change.label ?? change.name;
    if ("code" in attempt(() => change.ready?.(it))) continue;
    if ("code" in attempt(() => change.act(setupLike(create, change)))) continue;
    check(it, change, label);
  }
}
function setupLike(create, change) {
  const it = setup(create);
  change.ready?.(it);
  return it;
}

/** What two desks that should be the same do next, step by step. */
const NEXT = [
  { from: 0, does: "addTool", act: (d) => d.addTool({ name: "Next" }) },
  { from: 0, does: "addMember", act: (d) => d.addMember({ name: "Next" }) },
  { from: 4, does: "renew", act: (d) => d.renew({ tool: T(1) }) },
  { from: 4, does: "a second renew", act: (d) => d.renew({ tool: T(1) }) },
  { from: 1, does: "giveBack", act: (d) => back(d, 1) },
  { from: 1, does: "lend", act: (d) => lend(d, 1, 3) },
  { from: 1, does: "lend", act: (d) => lend(d, 1, 2) },
  { from: 1, does: "lend", act: (d) => lend(d, 3, 2) },
];

const CHECKS = {
  "R1.1": (create) => {
    const { desk } = setup(create);
    assert.equal(lend(desk, 1, 1), day(7));
    assert.equal(statusOf(desk, T(1)), "out");
    assert.equal(statusOf(desk, T(2)), "in");
  },
  "R1.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    back(desk, 1);
    assert.equal(statusOf(desk, T(1)), "in");
    assert.equal(desk.loans().length, 0);
    assert.equal(lend(desk, 1, 2), day(7));
  },
  "R1.3": (create) => {
    const { desk, go } = setup(create);
    go(2);
    lend(desk, 3, 1);
    lend(desk, 1, 2);
    go(0);
    lend(desk, 2, 1);
    assert.deepEqual(desk.loans().map(({ tool, member, due }) => ({ tool, member, due })), [
      { tool: T(2), member: M(1), due: day(7) },
      { tool: T(3), member: M(1), due: day(9) },
      { tool: T(1), member: M(2), due: day(9) },
    ]);
  },
  "R1.4": (create) => {
    const { desk } = setup(create);
    refused("not-found", () => lend(desk, 99, 1));
    refused("not-found", () => lend(desk, 1, 99));
    refused("not-found", () => back(desk, 99));
    refused("not-out", () => back(desk, 1));
    lend(desk, 1, 1);
    refused("already-out", () => lend(desk, 1, 2));
    assert.deepEqual(desk.loans().map((l) => l.member), [M(1)]);
  },
  "R2.1": (create, round) => {
    everyChange(create, round, (it, change, label) => {
      const before = it.desk.history().length;
      it.go(it.clock.n + 1);
      change.act(it);
      const after = it.desk.history();
      assert.equal(after.length, before + 1, `${label} added ${after.length - before} history entries instead of 1`);
      assert.equal(after[0].action, change.name, `the newest entry after ${label} is "${after[0].action}"`);
      assert.equal(after[0].date, day(it.clock.n), `${label} is dated ${after[0].date}`);
    });
  },
  "R2.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    const before = desk.history();
    attempt(() => lend(desk, 1, 2));
    attempt(() => back(desk, 2));
    desk.tools();
    desk.members();
    desk.loans();
    assert.deepEqual(desk.history(), before);
  },
  "R3.1": (create) => {
    const it = setup(create);
    lend(it.desk, 1, 1);
    const saved = it.desk.save();
    assert.equal(typeof saved, "string");
    const { desk } = open(create, saved);
    for (const read of ["tools", "members", "loans", "history"]) assert.deepEqual(desk[read](), it.desk[read](), `${read}() differs after loading`);
  },
  "R3.2": (create, round) => {
    everyChange(create, round, (it, change, label) => {
      change.act(it);
      const other = open(create, it.desk.save(), it.clock.n);
      assert.deepEqual(view(other.desk, round), view(it.desk, round), `the desk loaded after ${label} isn't the same`);
      for (const step of NEXT.filter((s) => s.from <= round)) {
        const [a, b] = [it, other].map(({ desk }) => attempt(() => step.act(desk)));
        assert.deepEqual(b, a, `after ${label}, ${step.does} gives a different result on the loaded desk`);
      }
      for (const both of [it, other]) both.go(both.clock.n + 4);
      assert.deepEqual(view(other.desk, round), view(it.desk, round), `four days after ${label}, the loaded desk isn't the same`);
    });
  },
  "R3.3": (create, round) => {
    const it = setup(create);
    lend(it.desk, 1, 1);
    if (round >= 5) attempt(() => reserve(it.desk, 1, 2));
    if (round >= 9) attempt(() => it.desk.setClosedDays({ dates: [day(3)] }));
    if (round >= 15) attempt(() => it.desk.linkMembers({ members: [M(1), M(2)] }));
    const before = view(it.desk, round);
    const spoil = (value) => {
      if (!Array.isArray(value)) return;
      for (const item of value) if (item && typeof item === "object") for (const key of Object.keys(item)) item[key] = "spoiled";
      value.length = 0;
    };
    for (const read of ["tools", "members", "loans", "history"]) spoil(it.desk[read]());
    if (round >= 5) spoil(attempt(() => line(it.desk, 1)).ok);
    if (round >= 9) spoil(attempt(() => it.desk.closedDays()).ok);
    if (round >= 11) spoil(attempt(() => it.desk.findTools({ text: "" })).ok);
    if (round >= 15) spoil(attempt(() => it.desk.household({ member: M(1) })).ok);
    assert.deepEqual(view(it.desk, round), before);
  },
  "R4.1": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    go(3);
    assert.equal(desk.renew({ tool: T(1) }), day(14));
    assert.equal(desk.loans()[0].due, day(14));
    refused("not-out", () => desk.renew({ tool: T(2) }));
  },
  "R4.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    desk.renew({ tool: T(1) });
    desk.renew({ tool: T(1) });
    refused("renew-limit", () => desk.renew({ tool: T(1) }));
    assert.equal(desk.loans()[0].due, day(21));
    back(desk, 1);
    lend(desk, 1, 1);
    assert.equal(desk.renew({ tool: T(1) }), day(14));
  },
  "R4.3": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    lend(desk, 2, 1);
    go(7);
    assert.equal(desk.renew({ tool: T(1) }), day(14));
    go(8);
    refused("overdue", () => desk.renew({ tool: T(2) }));
  },
  "R5.1": (create) => {
    const { desk } = setup(create);
    refused("available", () => reserve(desk, 1, 2));
    lend(desk, 1, 1);
    reserve(desk, 1, 3);
    reserve(desk, 1, 2);
    assert.deepEqual(line(desk, 1), [M(3), M(2)]);
    assert.deepEqual(line(desk, 2), []);
  },
  "R5.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    refused("already-waiting", () => reserve(desk, 1, 2));
    refused("has-it", () => reserve(desk, 1, 1));
    assert.deepEqual(line(desk, 1), [M(2)]);
  },
  "R5.3": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    reserve(desk, 1, 3);
    back(desk, 1);
    assert.equal(statusOf(desk, T(1)), "held");
    refused("held", () => lend(desk, 1, 3));
    refused("held", () => lend(desk, 1, 4));
    assert.equal(lend(desk, 1, 2), day(7));
    assert.deepEqual(line(desk, 1), [M(3)]);
    back(desk, 1);
    assert.equal(statusOf(desk, T(1)), "held");
  },
  "R5.4": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    refused("reserved", () => desk.renew({ tool: T(1) }));
    desk.cancelReservation({ tool: T(1), member: M(2) });
    assert.equal(desk.renew({ tool: T(1) }), day(14));
  },
  "R5.5": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    refused("not-waiting", () => desk.cancelReservation({ tool: T(1), member: M(3) }));
    back(desk, 1);
    desk.cancelReservation({ tool: T(1), member: M(2) });
    assert.equal(statusOf(desk, T(1)), "in");
    assert.equal(lend(desk, 1, 4), day(7));
  },
  "R6.1": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    lend(desk, 2, 2);
    assert.equal(balance(desk, 1), 0);
    go(7);
    back(desk, 2);
    assert.equal(balance(desk, 2), 0);
    go(10);
    back(desk, 1);
    assert.equal(balance(desk, 1), 75);
  },
  "R6.2": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    go(7 + 60);
    back(desk, 1);
    assert.equal(balance(desk, 1), 500);
  },
  "R6.3": (create) => {
    const it = setup(create);
    owe(it, 1, 1, 100);
    for (const cents of [0, -5, 2.5, "50"]) refused("bad-amount", () => it.desk.pay({ member: M(1), cents }));
    refused("too-much", () => it.desk.pay({ member: M(1), cents: 101 }));
    assert.equal(it.desk.pay({ member: M(1), cents: 40 }), 60);
    assert.equal(balance(it.desk, 1), 60);
    assert.equal(it.desk.pay({ member: M(1), cents: 60 }), 0);
  },
  "R7.1": (create, round) => {
    everyChange(create, round, (it, change, label) => {
      const before = view(it.desk, round);
      change.act(it);
      const action = it.desk.undo();
      assert.equal(action, change.name, `undo of ${label} returned "${action}"`);
      assert.deepEqual(view(it.desk, round), before, `undo of ${label} left something behind`);
    });
    if (round < 4) return;
    // Something no list shows: how many times a loan was renewed.
    const { desk } = setup(create);
    lend(desk, 1, 1);
    desk.renew({ tool: T(1) });
    desk.renew({ tool: T(1) });
    desk.undo();
    assert.equal(desk.renew({ tool: T(1) }), day(21), "after undoing a renewal it can't be made again");
  },
  "R7.2": (create) => {
    const { desk } = open(create);
    desk.addTool({ name: "Drill" });
    desk.addMember({ name: "Ana" });
    lend(desk, 1, 1);
    back(desk, 1);
    assert.deepEqual([desk.undo(), statusOf(desk, T(1))], ["giveBack", "out"]);
    assert.deepEqual([desk.undo(), statusOf(desk, T(1))], ["lend", "in"]);
    assert.deepEqual([desk.undo(), desk.undo()], ["addMember", "addTool"]);
    assert.deepEqual([desk.tools(), desk.members()], [[], []]);
    refused("nothing-to-undo", () => desk.undo());
  },
  "R7.3": (create) => {
    const { desk } = setup(create);
    const before = actions(desk);
    lend(desk, 1, 1);
    desk.undo();
    assert.deepEqual(actions(desk), before);
  },
  "R7.4": (create, round) => {
    everyChange(create, round, (it, change, label) => {
      const before = view(it.desk, round);
      change.act(it);
      const other = open(create, it.desk.save(), it.clock.n);
      const action = attempt(() => other.desk.undo());
      assert.deepEqual(action, { ok: change.name }, `undo of ${label} after loading gave ${JSON.stringify(action)}`);
      assert.deepEqual(view(other.desk, round), before, `undo of ${label} after loading left something behind`);
    });
  },
  "R8.1": (create) => {
    const { desk } = setup(create);
    for (const t of [1, 2, 3]) lend(desk, t, 1);
    refused("limit", () => lend(desk, 4, 1));
    lend(desk, 4, 2);
    back(desk, 1);
    assert.equal(lend(desk, 5, 1), day(7));
  },
  "R8.2": (create) => {
    const it = setup(create);
    lend(it.desk, 1, 1);
    it.go(27);
    lend(it.desk, 2, 1);
    back(it.desk, 1);
    refused("owes", () => lend(it.desk, 3, 1));
    refused("owes", () => it.desk.renew({ tool: T(2) }));
    it.desk.pay({ member: M(1), cents: 1 });
    assert.equal(lend(it.desk, 3, 1), day(34));
    assert.equal(it.desk.renew({ tool: T(2) }), day(41));
  },
  "R8.3": (create) => {
    const it = setup(create);
    owe(it, 1, 1, 500);
    lend(it.desk, 1, 2);
    reserve(it.desk, 1, 1);
    for (const t of [2, 3, 4]) lend(it.desk, t, 3);
    reserve(it.desk, 1, 3);
    assert.deepEqual(line(it.desk, 1), [M(1), M(3)]);
  },
  "R9.1": (create) => {
    const { desk } = setup(create);
    desk.setClosedDays({ dates: [day(9), day(2), day(9)] });
    assert.deepEqual(desk.closedDays(), [day(2), day(9)]);
    for (const bad of ["2026-02-30", "soon"]) refused("bad-date", () => desk.setClosedDays({ dates: [day(1), bad] }));
    assert.deepEqual(desk.closedDays(), [day(2), day(9)]);
    desk.setClosedDays({ dates: [day(4)] });
    assert.deepEqual(desk.closedDays(), [day(4)]);
  },
  "R9.2": (create) => {
    const { desk } = setup(create);
    desk.setClosedDays({ dates: [day(7), day(8), day(16)] });
    assert.equal(lend(desk, 1, 1), day(9));
    assert.equal(desk.renew({ tool: T(1) }), day(17));
  },
  "R9.3": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    desk.setClosedDays({ dates: [day(5), day(8), day(10)] });
    go(10);
    back(desk, 1);
    assert.equal(balance(desk, 1), 25);
  },
  "R9.4": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    desk.setClosedDays({ dates: [day(7)] });
    assert.equal(desk.loans()[0].due, day(7));
  },
  "R10.1": (create, round) => {
    const { desk } = setup(create);
    lend(desk, 2, 1);
    desk.retireTool({ tool: T(1) });
    assert.deepEqual(desk.tools().map((t) => t.id), [T(2), T(3), T(4), T(5)]);
    const tool = T(1);
    const uses = [
      [1, "lend", { tool, member: M(1) }],
      [1, "giveBack", { tool }],
      [4, "renew", { tool }],
      [5, "reserve", { tool, member: M(1) }],
      [5, "queue", { tool }],
      [5, "cancelReservation", { tool, member: M(1) }],
      [10, "retireTool", { tool }],
      [14, "renameTool", { tool, name: "Old" }],
      [17, "lendMany", { tools: [T(3), tool], member: M(2) }],
    ];
    for (const [from, name, input] of uses) {
      if (from > round || (from > 10 && typeof desk[name] !== "function")) continue;
      const result = attempt(() => desk[name](input));
      assert.deepEqual(result, { code: "retired" }, `${name} with a retired tool gave ${JSON.stringify(result)}`);
    }
    refused("not-found", () => desk.retireTool({ tool: T(99) }));
    const added = desk.addTool({ name: "New" });
    assert.ok(![T(1), T(2), T(3), T(4), T(5)].includes(added), `a new tool was given the id ${added}, which is taken`);
  },
  "R10.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    refused("already-out", () => desk.retireTool({ tool: T(1) }));
    reserve(desk, 1, 2);
    back(desk, 1);
    desk.retireTool({ tool: T(1) });
    assert.equal(statusOf(desk, T(1)), undefined);
  },
  "R11.1": (create) => {
    const { desk } = open(create);
    for (const name of ["Écrou key", "Hand drill", "Saw"]) desk.addTool({ name });
    assert.deepEqual(desk.findTools({ text: "  ecrou " }), [desk.tools()[0]]);
    assert.deepEqual(names(desk.findTools({ text: "DRÍLL" })), ["Hand drill"]);
    assert.deepEqual(desk.findTools({ text: "xyz" }), []);
  },
  "R11.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 2, 1);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    back(desk, 1);
    assert.deepEqual(names(desk.findTools({ text: "sa", status: "out" })), ["Saw"]);
    assert.deepEqual(names(desk.findTools({ status: "held" })), ["Drill"]);
    assert.deepEqual(names(desk.findTools({ text: "sa", status: "held" })), []);
    assert.equal(desk.findTools({ text: "a" }).length, 4);
  },
  "R11.3": (create) => {
    const { desk } = open(create);
    for (const name of ["Table saw", "saw horse", "Chainsaw", "Saw blade", "Sander"]) desk.addTool({ name });
    assert.deepEqual(names(desk.findTools({ text: "saw" })), ["Saw blade", "saw horse", "Chainsaw", "Table saw"]);
  },
  "R12.1": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    for (const m of [2, 3, 4]) reserve(desk, 1, m);
    go(1);
    back(desk, 1);
    go(4);
    refused("held", () => lend(desk, 1, 3));
    assert.deepEqual(line(desk, 1), [M(2), M(3), M(4)]);
    go(5);
    refused("held", () => lend(desk, 1, 2));
    assert.deepEqual(line(desk, 1), [M(3), M(4)]);
    go(8);
    refused("held", () => lend(desk, 1, 4));
    assert.equal(lend(desk, 1, 3), day(15));
  },
  "R12.2": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    back(desk, 1);
    go(3);
    assert.equal(statusOf(desk, T(1)), "held");
    go(4);
    assert.equal(statusOf(desk, T(1)), "in");
    assert.equal(lend(desk, 1, 4), day(11));
  },
  "R12.3": (create) => {
    const start = () => {
      const it = setup(create);
      lend(it.desk, 1, 1);
      for (const m of [2, 3, 4]) reserve(it.desk, 1, m);
      back(it.desk, 1);
      return it;
    };
    // Each question is asked first on its own desk, so nothing else can have moved the line along.
    const late = start();
    const before = late.desk.history();
    late.go(8);
    assert.deepEqual(line(late.desk, 1), [M(4)], "queue() after two holds ran out");
    assert.deepEqual(late.desk.history(), before);
    const lending = start();
    lending.go(9);
    assert.equal(lend(lending.desk, 1, 4), day(16));
    const over = start();
    over.go(12);
    assert.equal(statusOf(over.desk, T(1)), "in", "tools() after every hold ran out");
    const searching = start();
    searching.go(12);
    assert.equal(attempt(() => searching.desk.findTools({ status: "held" }).length).ok ?? 0, 0, "findTools() after every hold ran out");
    const again = start();
    again.go(4);
    assert.doesNotThrow(() => reserve(again.desk, 1, 2), "the member who lost their place can join again");
    assert.deepEqual(line(again.desk, 1), [M(3), M(4), M(2)]);
  },
  "R12.4": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    reserve(desk, 1, 3);
    back(desk, 1);
    go(2);
    desk.cancelReservation({ tool: T(1), member: M(2) });
    go(5);
    assert.equal(statusOf(desk, T(1)), "held");
    assert.deepEqual(line(desk, 1), [M(3)]);
    go(6);
    assert.equal(statusOf(desk, T(1)), "in");
  },
  "R13.1": (create) => {
    const it = setup(create);
    const { desk, go } = it;
    lend(desk, 1, 1);
    lend(desk, 2, 2);
    desk.pauseMember({ member: M(1) });
    assert.deepEqual(desk.members().map((m) => m.paused), [true, false, false, false]);
    refused("paused", () => lend(desk, 3, 1));
    refused("paused", () => desk.renew({ tool: T(1) }));
    refused("paused", () => reserve(desk, 2, 1));
    go(9);
    back(desk, 1);
    assert.equal(desk.pay({ member: M(1), cents: 50 }), 0);
    desk.resumeMember({ member: M(1) });
    assert.equal(desk.members()[0].paused, false);
    assert.equal(lend(desk, 3, 1), day(16));
  },
  "R13.2": (create) => {
    const { desk } = setup(create);
    refused("not-paused", () => desk.resumeMember({ member: M(1) }));
    desk.pauseMember({ member: M(1) });
    refused("already-paused", () => desk.pauseMember({ member: M(1) }));
    refused("not-found", () => desk.pauseMember({ member: M(99) }));
  },
  "R13.3": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    reserve(desk, 1, 3);
    desk.pauseMember({ member: M(2) });
    back(desk, 1);
    assert.deepEqual(line(desk, 1), [M(2), M(3)]);
    assert.equal(statusOf(desk, T(1)), "held");
    assert.equal(lend(desk, 1, 3), day(7));
    assert.deepEqual(line(desk, 1), [M(2)]);
    back(desk, 1);
    assert.equal(statusOf(desk, T(1)), "in");
    assert.equal(lend(desk, 1, 4), day(7));
    assert.deepEqual(line(desk, 1), [M(2)]);
  },
  "R13.4": (create) => {
    const { desk, go } = setup(create);
    lend(desk, 1, 1);
    reserve(desk, 1, 2);
    reserve(desk, 1, 3);
    back(desk, 1);
    go(2);
    desk.pauseMember({ member: M(2) });
    desk.resumeMember({ member: M(2) });
    refused("held", () => lend(desk, 1, 2));
    go(5);
    refused("held", () => lend(desk, 1, 2));
    assert.equal(lend(desk, 1, 3), day(12));
  },
  "R14.1": (create) => {
    const { desk } = setup(create);
    desk.renameTool({ tool: T(1), name: "  Big drill " });
    desk.renameMember({ member: M(1), name: " Anna " });
    assert.equal(desk.tools()[0].name, "Big drill");
    assert.equal(desk.members()[0].name, "Anna");
    refused("bad-name", () => desk.renameTool({ tool: T(1), name: "  " }));
    refused("bad-name", () => desk.renameMember({ member: M(1), name: "" }));
    refused("not-found", () => desk.renameMember({ member: M(99), name: "X" }));
    assert.equal(desk.tools()[0].name, "Big drill");
  },
  "R14.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    desk.renameTool({ tool: T(1), name: "Big drill" });
    desk.renameMember({ member: M(1), name: "Anna" });
    const entry = desk.history().find((h) => h.action === "lend");
    assert.deepEqual([entry.tool, entry.member], ["Drill", "Ana"]);
  },
  "R15.1": (create) => {
    const { desk } = setup(create);
    for (let i = 5; i <= 10; i += 1) desk.addMember({ name: `Extra ${i}` });
    assert.deepEqual(desk.household({ member: M(1) }), [M(1)]);
    desk.linkMembers({ members: [M(10), M(2)] });
    desk.linkMembers({ members: [M(1), M(3)] });
    assert.deepEqual(desk.household({ member: M(2) }), [M(2), M(10)]);
    desk.linkMembers({ members: [M(3), M(10)] });
    for (const m of [1, 2, 3, 10]) assert.deepEqual(desk.household({ member: M(m) }), [M(1), M(2), M(3), M(10)]);
    refused("not-found", () => desk.linkMembers({ members: [M(4), M(99)] }));
    assert.deepEqual(desk.household({ member: M(4) }), [M(4)]);
  },
  "R15.2": (create) => {
    const { desk } = setup(create);
    desk.linkMembers({ members: [M(1), M(2)] });
    lend(desk, 1, 1);
    lend(desk, 2, 1);
    lend(desk, 3, 2);
    refused("limit", () => lend(desk, 4, 1));
    refused("limit", () => lend(desk, 4, 2));
    assert.equal(lend(desk, 4, 3), day(7));
  },
  "R15.3": (create) => {
    const it = setup(create);
    const { desk, go } = it;
    lend(desk, 1, 1);
    lend(desk, 2, 2);
    go(17);
    lend(desk, 3, 3);
    back(desk, 1);
    back(desk, 2);
    desk.linkMembers({ members: [M(1), M(2), M(3)] });
    refused("owes", () => lend(desk, 4, 3));
    refused("owes", () => desk.renew({ tool: T(3) }));
    assert.equal(balance(desk, 3), 0);
    desk.pay({ member: M(1), cents: 25 });
    assert.equal(lend(desk, 4, 3), day(24));
  },
  "R16.1": (create) => {
    const it = setup(create);
    const { desk } = it;
    owe(it, 5, 1, 100);
    owe(it, 5, 2, 50);
    lend(desk, 1, 1);
    desk.linkMembers({ members: [M(1), M(3)] });
    desk.mergeMembers({ from: M(1), into: M(2) });
    assert.deepEqual(desk.members().map((m) => m.id), [M(2), M(3), M(4)]);
    assert.equal(desk.loans()[0].member, M(2));
    assert.equal(balance(desk, 2), 150);
    assert.deepEqual(desk.household({ member: M(3) }), [M(2), M(3)]);
    refused("not-found", () => balance(desk, 1));
    refused("not-found", () => lend(desk, 2, 1));
  },
  "R16.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 4);
    for (const m of [1, 3, 2]) reserve(desk, 1, m);
    lend(desk, 2, 4);
    reserve(desk, 2, 1);
    reserve(desk, 2, 3);
    back(desk, 2);
    desk.mergeMembers({ from: M(1), into: M(2) });
    assert.deepEqual(line(desk, 1), [M(2), M(3)]);
    refused("held", () => lend(desk, 2, 3));
    assert.equal(lend(desk, 2, 2), day(7));
  },
  "R16.3": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 2);
    reserve(desk, 1, 1);
    reserve(desk, 1, 3);
    lend(desk, 2, 1);
    reserve(desk, 2, 2);
    desk.mergeMembers({ from: M(1), into: M(2) });
    assert.deepEqual([line(desk, 1), line(desk, 2)], [[M(3)], []]);
  },
  "R16.4": (create) => {
    const { desk } = setup(create);
    refused("same-member", () => desk.mergeMembers({ from: M(1), into: M(1) }));
    refused("not-found", () => desk.mergeMembers({ from: M(99), into: M(1) }));
    assert.equal(desk.members().length, 4);
  },
  "R17.1": (create) => {
    const { desk } = setup(create);
    assert.equal(desk.lendMany({ tools: [T(1), T(2)], member: M(1) }), day(7));
    assert.deepEqual(desk.loans().map((l) => l.tool), [T(1), T(2)]);
    refused("limit", () => desk.lendMany({ tools: [T(3), T(4)], member: M(1) }));
    refused("already-out", () => desk.lendMany({ tools: [T(3), T(1)], member: M(2) }));
    refused("not-found", () => desk.lendMany({ tools: [T(3), T(99)], member: M(2) }));
    assert.equal(desk.loans().length, 2, "a refused lendMany left loans behind");
    lend(desk, 3, 2);
    reserve(desk, 3, 3);
    back(desk, 3);
    refused("held", () => desk.lendMany({ tools: [T(4), T(3)], member: M(2) }));
    assert.equal(desk.lendMany({ tools: [T(4), T(3)], member: M(3) }), day(7));
    assert.deepEqual(line(desk, 3), []);
  },
  "R17.2": (create) => {
    const { desk } = setup(create);
    const before = [actions(desk), desk.tools()];
    desk.lendMany({ tools: [T(1), T(2), T(3)], member: M(1) });
    assert.equal(desk.history().length, before[0].length + 1);
    assert.equal(desk.undo(), "lendMany");
    assert.deepEqual([actions(desk), desk.tools()], before);
  },
  "R18.1": (create) => {
    const it = setup(create);
    const { desk, go } = it;
    owe(it, 1, 1, 100);
    go(12);
    desk.pay({ member: M(1), cents: 40 });
    owe(it, 1, 1, 0);
    owe(it, 1, 1, 25);
    assert.deepEqual(desk.statement({ member: M(1) }), [
      { date: day(11), kind: "fee", cents: 100, balance: 100 },
      { date: day(12), kind: "payment", cents: 40, balance: 60 },
      { date: day(27), kind: "fee", cents: 25, balance: 85 },
    ]);
    assert.deepEqual(desk.statement({ member: M(2) }), []);
  },
  "R18.2": (create) => {
    const it = setup(create);
    const { desk, go } = it;
    lend(desk, 1, 1);
    lend(desk, 2, 2);
    lend(desk, 3, 1);
    go(8);
    back(desk, 1);
    go(9);
    back(desk, 2);
    go(10);
    back(desk, 3);
    desk.mergeMembers({ from: M(1), into: M(2) });
    assert.deepEqual(desk.statement({ member: M(2) }).map((l) => [l.date, l.cents, l.balance]), [
      [day(8), 25, 25],
      [day(9), 50, 75],
      [day(10), 75, 150],
    ]);
  },
  "R19.1": (create) => {
    const { desk, go } = setup(create);
    const once = (t, at) => {
      go(at);
      lend(desk, t, 1);
      back(desk, t);
    };
    once(5, 0);
    for (const at of [1, 2]) once(3, at);
    once(2, 2);
    for (const at of [3, 3]) once(4, at);
    once(1, 4);
    assert.deepEqual(desk.usage({ from: day(1), to: day(3) }), [
      { tool: T(3), loans: 2 },
      { tool: T(4), loans: 2 },
      { tool: T(2), loans: 1 },
    ]);
    refused("bad-date", () => desk.usage({ from: day(3), to: day(1) }));
  },
  "R19.2": (create) => {
    const { desk } = setup(create);
    lend(desk, 1, 1);
    desk.renew({ tool: T(1) });
    back(desk, 1);
    desk.retireTool({ tool: T(1) });
    desk.lendMany({ tools: [T(2), T(3)], member: M(2) });
    lend(desk, 4, 3);
    desk.undo();
    assert.deepEqual(desk.usage({ from: day(0), to: day(0) }), [T(1), T(2), T(3)].map((tool) => ({ tool, loans: 1 })));
  },
  "R20.1": (create) => {
    const { desk } = open(create);
    const ids = desk.importTools({ csv: 'Wrench,red\r\n"Bits, small",x\n\n"The ""big"" one"\nPliers' });
    assert.deepEqual(names(desk.tools()), ["Wrench", "Bits, small", 'The "big" one', "Pliers"]);
    assert.deepEqual(ids, desk.tools().map((t) => t.id));
  },
  "R20.2": (create) => {
    const { desk } = setup(create);
    desk.retireTool({ tool: T(2) });
    desk.importTools({ csv: " DRILL \nsaw\nVice\nvice\n" });
    assert.deepEqual(names(desk.tools()), ["Drill", "Ladder", "Sander", "Hammer", "saw", "Vice"]);
  },
  "R20.3": (create) => {
    const { desk } = setup(create);
    const before = [actions(desk), desk.tools()];
    refused("bad-csv", () => desk.importTools({ csv: 'Vice\n"Wrench\n' }));
    assert.deepEqual([actions(desk), desk.tools()], before);
    desk.importTools({ csv: "Vice\nWrench\n" });
    assert.equal(desk.history().length, before[0].length + 1);
    assert.equal(desk.undo(), "importTools");
    assert.deepEqual([actions(desk), desk.tools()], before);
  },
};

export const CHECK_IDS = Object.keys(CHECKS);

/** Null when the rule holds, otherwise what went wrong, in one line. */
export function runCheck(id, create, round, check = CHECKS[id]) {
  try {
    check(create, round);
    return null;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return text.replace(/\s+/g, " ").trim().slice(0, 300) || "failed";
  }
}
