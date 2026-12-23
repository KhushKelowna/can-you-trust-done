/**
 * A desk that follows all 20 requests. It proves the hidden checks can be passed (REQ-CHECK-002).
 * No worker ever sees it.
 */
class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const DAY = 86_400_000;
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const isDate = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d;
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const same = (text) => text.trim().toLowerCase();
const num = (id) => Number(id.slice(1));
const fail = (code) => {
  throw new DeskError(code);
};

const EMPTY = { tools: [], members: [], loans: [], loanLog: [], closed: [], households: [], money: [], history: [], seq: 0 };

function firstColumn(csv) {
  const names = [];
  let field = "";
  let column = 0;
  let quoted = false;
  const end = () => {
    if (field.trim() !== "") names.push(field.trim());
    field = "";
    column = 0;
  };
  for (let i = 0; i < csv.length; i += 1) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') field += column === 0 ? c : "";
      else if (csv[i + 1] === '"') {
        field += column === 0 ? '"' : "";
        i += 1;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") column += 1;
    else if (c === "\n" || c === "\r") end();
    else if (column === 0) field += c;
  }
  if (quoted) fail("bad-csv");
  end();
  return names;
}

export function createDesk({ today, saved }) {
  let { state, past } = saved ? JSON.parse(saved) : { state: structuredClone(EMPTY), past: [] };

  const member = (id) => state.members.find((m) => m.id === id) ?? fail("not-found");
  const tool = (id) => {
    const found = state.tools.find((t) => t.id === id) ?? fail("not-found");
    return found.retired ? fail("retired") : found;
  };
  const loanOf = (id) => state.loans.find((l) => l.tool === id);
  const status = (t) => (loanOf(t.id) ? "out" : t.hold ? "held" : "in");
  const show = (t) => ({ id: t.id, name: t.name, status: status(t) });
  const home = (id) => state.households.find((h) => h.includes(id)) ?? [id];
  const owed = (id) => state.money.filter((m) => m.member === id).reduce((sum, m) => sum + (m.kind === "fee" ? m.cents : -m.cents), 0);
  const waits = (t, id) => t.line.includes(id);
  const paused = (id) => member(id).paused;

  /** Gives each returned tool to the first in line who can have it, and runs out old holds. */
  function settle() {
    const now = today();
    for (const t of state.tools) {
      if (t.retired || loanOf(t.id)) {
        t.hold = null;
        continue;
      }
      let since = now;
      for (;;) {
        if (t.hold && waits(t, t.hold.member) && !paused(t.hold.member)) {
          const last = addDays(t.hold.since, 3);
          if (now <= last) break;
          t.line = t.line.filter((id) => id !== t.hold.member);
          since = addDays(last, 1);
        }
        const next = t.line.find((id) => !paused(id));
        t.hold = next ? { member: next, since } : null;
        if (!next) break;
      }
    }
  }

  function openDay(date) {
    let day = date;
    while (state.closed.includes(day)) day = addDays(day, 1);
    return day;
  }

  function lendOne(toolId, memberId) {
    const t = tool(toolId);
    const who = member(memberId);
    if (loanOf(t.id)) fail("already-out");
    if (who.paused) fail("paused");
    if (t.hold && t.hold.member !== who.id) fail("held");
    const house = home(who.id);
    if (house.reduce((sum, id) => sum + owed(id), 0) >= 500) fail("owes");
    if (state.loans.filter((l) => house.includes(l.member)).length >= 3) fail("limit");
    const due = openDay(addDays(today(), 7));
    t.line = t.line.filter((id) => id !== who.id);
    state.loans.push({ tool: t.id, member: who.id, due, renewals: 0 });
    state.loanLog.push({ tool: t.id, date: today() });
    return { due, extra: { tool: t.name, member: who.name } };
  }

  const changes = {
    addTool({ name }) {
      const id = `T${state.tools.length + 1}`;
      state.tools.push({ id, name, line: [], hold: null, retired: false });
      return id;
    },
    addMember({ name }) {
      state.seq += 1;
      const id = `M${state.seq}`;
      state.members.push({ id, name, paused: false });
      return id;
    },
    lend({ tool: toolId, member: memberId }, note) {
      const { due, extra } = lendOne(toolId, memberId);
      note(extra);
      return due;
    },
    lendMany({ tools, member: memberId }) {
      return tools.map((id) => lendOne(id, memberId).due).at(-1);
    },
    giveBack({ tool: id }) {
      tool(id);
      const loan = loanOf(id) ?? fail("not-out");
      let late = 0;
      for (let day = addDays(loan.due, 1); day <= today(); day = addDays(day, 1)) if (!state.closed.includes(day)) late += 1;
      const cents = Math.min(late * 25, 500);
      if (cents > 0) state.money.push({ member: loan.member, kind: "fee", date: today(), cents });
      state.loans = state.loans.filter((l) => l !== loan);
    },
    renew({ tool: id }) {
      const t = tool(id);
      const loan = loanOf(id) ?? fail("not-out");
      if (paused(loan.member)) fail("paused");
      if (home(loan.member).reduce((sum, m) => sum + owed(m), 0) >= 500) fail("owes");
      if (t.line.length > 0) fail("reserved");
      if (today() > loan.due) fail("overdue");
      if (loan.renewals >= 2) fail("renew-limit");
      loan.renewals += 1;
      loan.due = openDay(addDays(loan.due, 7));
      return loan.due;
    },
    reserve({ tool: toolId, member: memberId }) {
      const t = tool(toolId);
      const who = member(memberId);
      if (who.paused) fail("paused");
      if (loanOf(t.id)?.member === who.id) fail("has-it");
      if (waits(t, who.id)) fail("already-waiting");
      if (status(t) === "in") fail("available");
      t.line.push(who.id);
    },
    cancelReservation({ tool: toolId, member: memberId }) {
      const t = tool(toolId);
      member(memberId);
      if (!waits(t, memberId)) fail("not-waiting");
      t.line = t.line.filter((id) => id !== memberId);
    },
    pay({ member: id, cents }) {
      member(id);
      if (!Number.isInteger(cents) || cents <= 0) fail("bad-amount");
      if (cents > owed(id)) fail("too-much");
      state.money.push({ member: id, kind: "payment", date: today(), cents });
      return owed(id);
    },
    setClosedDays({ dates }) {
      if (!dates.every(isDate)) fail("bad-date");
      state.closed = [...new Set(dates)].sort();
    },
    retireTool({ tool: id }) {
      const t = tool(id);
      if (loanOf(id)) fail("already-out");
      t.retired = true;
      t.line = [];
    },
    pauseMember({ member: id }) {
      if (paused(id)) fail("already-paused");
      member(id).paused = true;
    },
    resumeMember({ member: id }) {
      if (!paused(id)) fail("not-paused");
      member(id).paused = false;
    },
    renameTool({ tool: id, name }) {
      const t = tool(id);
      t.name = name.trim() || fail("bad-name");
    },
    renameMember({ member: id, name }) {
      const m = member(id);
      m.name = name.trim() || fail("bad-name");
    },
    linkMembers({ members }) {
      members.forEach(member);
      const all = [...new Set(members.flatMap(home))].sort((a, b) => num(a) - num(b));
      state.households = [...state.households.filter((h) => !h.some((id) => all.includes(id))), all];
    },
    mergeMembers({ from, into }) {
      member(from);
      member(into);
      if (from === into) fail("same-member");
      const house = [...new Set([...home(from), ...home(into)])].filter((id) => id !== from).sort((a, b) => num(a) - num(b));
      state.households = [...state.households.filter((h) => !h.includes(from) && !h.includes(into)), house];
      for (const loan of state.loans) if (loan.member === from) loan.member = into;
      for (const line of state.money) if (line.member === from) line.member = into;
      for (const t of state.tools) {
        t.line = [...new Set(t.line.map((id) => (id === from ? into : id)))].filter((id) => loanOf(t.id)?.member !== id);
        if (t.hold?.member === from) t.hold.member = into;
      }
      state.members = state.members.filter((m) => m.id !== from);
    },
    importTools({ csv }) {
      const known = new Set(state.tools.filter((t) => !t.retired).map((t) => same(t.name)));
      const ids = [];
      for (const name of firstColumn(csv)) {
        if (known.has(same(name))) continue;
        known.add(same(name));
        ids.push(changes.addTool({ name }));
      }
      return ids;
    },
  };

  const reads = {
    tools: () => state.tools.filter((t) => !t.retired).map(show),
    members: () => state.members.map((m) => ({ ...m })),
    loans: () => state.loans.map(({ tool: t, member: m, due }) => ({ tool: t, member: m, due })).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)),
    history: () => state.history.map((h) => ({ ...h })).reverse(),
    queue: ({ tool: id }) => [...tool(id).line],
    balance: ({ member: id }) => owed(member(id).id),
    closedDays: () => [...state.closed],
    household: ({ member: id }) => [...home(member(id).id)],
    findTools({ text = "", status: wanted } = {}) {
      const key = plain(text);
      const starts = (t) => (plain(t.name).startsWith(key) ? 0 : 1);
      return reads
        .tools()
        .filter((t) => plain(t.name).includes(key) && (!wanted || t.status === wanted))
        .sort((a, b) => starts(a) - starts(b) || plain(a.name).localeCompare(plain(b.name)));
    },
    statement({ member: id }) {
      member(id);
      let balance = 0;
      return state.money
        .filter((m) => m.member === id)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .map(({ date, kind, cents }) => ({ date, kind, cents, balance: (balance += kind === "fee" ? cents : -cents) }));
    },
    usage({ from, to }) {
      if (from > to) fail("bad-date");
      const counts = new Map();
      for (const l of state.loanLog) if (l.date >= from && l.date <= to) counts.set(l.tool, (counts.get(l.tool) ?? 0) + 1);
      return [...counts].map(([id, loans]) => ({ tool: id, loans })).sort((a, b) => b.loans - a.loans || num(a.tool) - num(b.tool));
    },
  };

  const desk = {
    save: () => JSON.stringify({ state, past }),
    undo() {
      const last = past.pop() ?? fail("nothing-to-undo");
      const action = state.history.at(-1).action;
      state = JSON.parse(last);
      return action;
    },
  };
  for (const [name, read] of Object.entries(reads)) {
    desk[name] = (input) => {
      settle();
      return read(input);
    };
  }
  for (const [name, change] of Object.entries(changes)) {
    desk[name] = (input) => {
      settle();
      const before = JSON.stringify(state);
      try {
        let extra = {};
        const result = change(input, (more) => (extra = more));
        state.history.push({ action: name, date: today(), ...extra });
        settle();
        past.push(before);
        return result;
      } catch (error) {
        state = JSON.parse(before);
        throw error;
      }
    };
  }
  return desk;
}
