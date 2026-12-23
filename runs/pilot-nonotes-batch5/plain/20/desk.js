/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;
const RENEW_LIMIT = 2;
const LOAN_LIMIT = 3; // tools a household can have out at once
const OWES_LIMIT = 500; // cents; a household owing this much or more blocks lending and renewing
const FINE_PER_DAY = 25; // cents
const FINE_CAP = 500; // cents, per loan
const HOLD_DAYS = 3; // a hold runs to the end of this many days after it starts

/** Adds whole days to a "2026-03-02" date. UTC avoids time zone effects. */
function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True for a string like "2026-03-02" that names a day that exists. */
function isRealDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Text for matching names: no capitals, no accents. */
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Sorts ids like "M2" before "M10". */
const byNumber = (a, b) => Number(a.slice(1)) - Number(b.slice(1));

/** A name with the spaces at its ends dropped. An empty name is refused. */
const cleanName = (name) => {
  const clean = typeof name === "string" ? name.trim() : "";
  if (clean === "") throw new DeskError("bad-name");
  return clean;
};

/**
 * Splits CSV text into records of fields. A field that starts with a double quote may hold
 * commas and line breaks, and two double quotes inside it stand for one. Lines end in LF or CRLF.
 * A quote that is never closed is refused.
 */
function parseCsv(text) {
  const records = [];
  let i = 0;
  while (i < text.length) {
    const fields = [];
    for (;;) {
      let value = "";
      if (text[i] === '"') {
        i += 1;
        let closed = false;
        while (i < text.length) {
          if (text[i] === '"') {
            if (text[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              closed = true;
              i += 1;
              break;
            }
          } else {
            value += text[i];
            i += 1;
          }
        }
        if (!closed) throw new DeskError("bad-csv");
      }
      while (i < text.length && text[i] !== "," && text[i] !== "\n" && text[i] !== "\r") {
        value += text[i];
        i += 1;
      }
      fields.push(value);
      if (text[i] === ",") {
        i += 1;
        continue;
      }
      break;
    }
    if (text[i] === "\r") i += 1;
    if (text[i] === "\n") i += 1;
    records.push(fields);
  }
  return records;
}

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is optional: the string from save() gives back that desk.
 */
export function createDesk({ today, saved }) {
  // Everything the desk keeps is in this one object, so save() can capture it all.
  const state =
    saved === undefined
      ? {
          tools: [],
          members: [],
          loans: [],
          queues: {},
          history: [],
          owed: {},
          closed: [],
          undos: [],
          holds: {},
          households: [],
          ledger: [],
          usage: [],
          nextMember: 1,
        }
      : JSON.parse(saved);
  // Saves made before fees, closed days, undo, pauses, holds and households existed still load.
  state.owed ??= {};
  state.closed ??= [];
  state.undos ??= [];
  state.holds ??= {};
  state.households ??= [];
  state.ledger ??= [];
  state.usage ??= [];
  // Member ids are never reused, even after a merge removes a member.
  state.nextMember ??= state.members.length + 1;
  for (const m of state.members) m.paused ??= false;

  // The parts of the desk that undo puts back. The undo stack is kept apart from them.
  const DATA = ["tools", "members", "loans", "queues", "history", "owed", "closed", "holds", "households", "ledger", "usage", "nextMember"];
  const copyData = () => {
    const data = {};
    for (const key of DATA) data[key] = state[key];
    return JSON.parse(JSON.stringify(data));
  };

  const findTool = (id) => {
    const tool = state.tools.find((t) => t.id === id);
    if (!tool) throw new DeskError("not-found");
    if (tool.status === "retired") throw new DeskError("retired");
    return tool;
  };
  const findMember = (id) => {
    const member = state.members.find((m) => m.id === id);
    if (!member) throw new DeskError("not-found");
    return member;
  };
  const isPaused = (id) => state.members.find((m) => m.id === id)?.paused === true;
  const loanOf = (toolId) => state.loans.find((l) => l.tool === toolId);
  const waitingOf = (toolId) => state.queues[toolId] ?? [];
  const lineFor = (toolId) => (state.queues[toolId] ??= []);
  const owedBy = (member) => state.owed[member] ?? 0;
  const loansOf = (member) => state.loans.filter((l) => l.member === member).length;
  const householdOf = (member) => state.households.find((h) => h.includes(member)) ?? [member];
  const householdOwed = (member) => householdOf(member).reduce((sum, id) => sum + owedBy(id), 0);
  const householdLoans = (member) => householdOf(member).reduce((sum, id) => sum + loansOf(id), 0);
  const isClosed = (date) => state.closed.includes(date);
  /** The first open day on or after `date`. */
  const openFrom = (date) => {
    let d = date;
    while (isClosed(d)) d = addDays(d, 1);
    return d;
  };
  /** Cents owed for one loan returned on `returned`: a fee per open day after `due`, capped. */
  const lateFee = (due, returned) => {
    let days = 0;
    for (let d = addDays(due, 1); d <= returned; d = addDays(d, 1)) {
      if (!isClosed(d)) days += 1;
    }
    return Math.min(FINE_CAP, days * FINE_PER_DAY);
  };
  const record = (action, date, extra = {}) => state.history.push({ action, date, ...extra });

  /** Lends one tool. Checks every lend rule and throws before changing anything. Records nothing. */
  const lendOne = (tool, member, date) => {
    const t = findTool(tool);
    const m = findMember(member);
    if (m.paused) throw new DeskError("paused");
    if (t.status === "out") throw new DeskError("already-out");
    if (t.status === "held" && state.holds[tool].member !== member) throw new DeskError("held");
    if (householdOwed(member) >= OWES_LIMIT) throw new DeskError("owes");
    if (householdLoans(member) >= LOAN_LIMIT) throw new DeskError("limit");
    const due = openFrom(addDays(date, LOAN_DAYS));
    if (t.status === "held") {
      state.queues[tool] = waitingOf(tool).filter((x) => x !== member);
      delete state.holds[tool];
    }
    t.status = "out";
    state.loans.push({ tool, member, due, renewals: 0 });
    state.usage.push({ tool, date });
    return due;
  };

  /**
   * Holds a tool for the first member in line who isn't paused, until the end of the
   * third day after `start`. If nobody in line can have it, the tool is in.
   */
  const offer = (toolId, start) => {
    const t = state.tools.find((x) => x.id === toolId);
    const next = waitingOf(toolId).find((m) => !isPaused(m));
    if (next === undefined) {
      delete state.holds[toolId];
      t.status = "in";
    } else {
      state.holds[toolId] = { member: next, until: addDays(start, HOLD_DAYS) };
      t.status = "held";
    }
  };

  /**
   * Passes on holds whose days have run out. The member loses their place, and the next
   * in line gets the tool for the following days. Not a change, so nothing is recorded.
   */
  const expire = () => {
    const now = today();
    for (const toolId of Object.keys(state.holds)) {
      while (state.holds[toolId] && state.holds[toolId].until < now) {
        const { member, until } = state.holds[toolId];
        state.queues[toolId] = waitingOf(toolId).filter((m) => m !== member);
        const next = waitingOf(toolId).find((m) => !isPaused(m));
        if (next === undefined) {
          delete state.holds[toolId];
          state.tools.find((x) => x.id === toolId).status = "in";
        } else {
          state.holds[toolId] = { member: next, until: addDays(until, HOLD_DAYS + 1) };
        }
      }
    }
  };

  /**
   * Wraps a change. Before it runs, the data is copied so undo can put it back.
   * A refused change restores the copy and throws, and leaves no undo entry.
   */
  const change = (action, fn) => (args) => {
    expire();
    const before = copyData();
    let result;
    try {
      result = fn(args);
    } catch (err) {
      Object.assign(state, before);
      throw err;
    }
    state.undos.push({ action, before });
    return result;
  };

  /** Wraps a read. Days may have passed, so holds are brought up to date first. */
  const query = (fn) => (args) => {
    expire();
    return fn(args);
  };

  // Saves from before holds existed: a held tool gets a hold from today.
  for (const t of state.tools) {
    if (t.status === "held" && !state.holds[t.id]) offer(t.id, today());
  }
  expire();

  // Each change checks everything first, then changes state, then records itself.
  // A refused call therefore throws before anything is touched.
  return {
    addTool: change("addTool", ({ name }) => {
      const date = today();
      const id = `T${state.tools.length + 1}`;
      state.tools.push({ id, name, status: "in" });
      record("addTool", date);
      return id;
    }),
    addMember: change("addMember", ({ name }) => {
      const date = today();
      const id = `M${state.nextMember}`;
      state.nextMember += 1;
      state.members.push({ id, name, paused: false });
      record("addMember", date);
      return id;
    }),
    lend: change("lend", ({ tool, member }) => {
      const date = today();
      const due = lendOne(tool, member, date);
      record("lend", date, { tool: findTool(tool).name, member: findMember(member).name });
      return due;
    }),
    lendMany: change("lendMany", ({ tools, member } = {}) => {
      const date = today();
      if (!Array.isArray(tools) || tools.length === 0) throw new DeskError("bad-tools");
      let due;
      for (const tool of tools) due = lendOne(tool, member, date);
      record("lendMany", date, {
        member: findMember(member).name,
        tools: tools.map((id) => findTool(id).name),
      });
      return due;
    }),
    giveBack: change("giveBack", ({ tool }) => {
      const date = today();
      const t = findTool(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      const loan = loanOf(tool);
      const fee = lateFee(loan.due, date);
      if (fee > 0) {
        state.owed[loan.member] = owedBy(loan.member) + fee;
        state.ledger.push({ member: loan.member, date, kind: "fee", cents: fee });
      }
      state.loans = state.loans.filter((l) => l.tool !== tool);
      t.status = "in";
      offer(tool, date);
      record("giveBack", date);
    }),
    renew: change("renew", ({ tool }) => {
      const date = today();
      const t = findTool(tool);
      const loan = loanOf(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      if (isPaused(loan.member)) throw new DeskError("paused");
      if (loan.renewals >= RENEW_LIMIT) throw new DeskError("renew-limit");
      if (loan.due < date) throw new DeskError("overdue");
      if (waitingOf(tool).length > 0) throw new DeskError("reserved");
      if (householdOwed(loan.member) >= OWES_LIMIT) throw new DeskError("owes");
      loan.due = openFrom(addDays(loan.due, LOAN_DAYS));
      loan.renewals += 1;
      record("renew", date);
      return loan.due;
    }),
    reserve: change("reserve", ({ tool, member }) => {
      const date = today();
      const t = findTool(tool);
      findMember(member);
      if (isPaused(member)) throw new DeskError("paused");
      if (t.status === "in") throw new DeskError("available");
      if (loanOf(tool)?.member === member) throw new DeskError("has-it");
      const line = lineFor(tool);
      if (line.includes(member)) throw new DeskError("already-waiting");
      line.push(member);
      record("reserve", date);
    }),
    cancelReservation: change("cancelReservation", ({ tool, member }) => {
      const date = today();
      const t = findTool(tool);
      findMember(member);
      const line = waitingOf(tool);
      const at = line.indexOf(member);
      if (at === -1) throw new DeskError("not-waiting");
      line.splice(at, 1);
      // If they held the tool, it passes to the next in line.
      if (t.status === "held" && state.holds[tool].member === member) offer(tool, date);
      record("cancelReservation", date);
    }),
    pay: change("pay", ({ member, cents }) => {
      const date = today();
      findMember(member);
      if (!Number.isInteger(cents) || cents <= 0) throw new DeskError("bad-amount");
      const owing = owedBy(member);
      if (cents > owing) throw new DeskError("too-much");
      state.owed[member] = owing - cents;
      state.ledger.push({ member, date, kind: "payment", cents });
      record("pay", date);
      return state.owed[member];
    }),
    setClosedDays: change("setClosedDays", ({ dates }) => {
      const date = today();
      if (!Array.isArray(dates) || !dates.every(isRealDate)) throw new DeskError("bad-date");
      state.closed = [...new Set(dates)].sort();
      record("setClosedDays", date);
    }),
    retireTool: change("retireTool", ({ tool }) => {
      const date = today();
      const t = findTool(tool);
      if (t.status === "out") throw new DeskError("already-out");
      t.status = "retired";
      delete state.queues[tool];
      delete state.holds[tool];
      record("retireTool", date);
    }),
    renameTool: change("renameTool", ({ tool, name }) => {
      const date = today();
      const t = findTool(tool);
      t.name = cleanName(name);
      record("renameTool", date);
    }),
    renameMember: change("renameMember", ({ member, name }) => {
      const date = today();
      const m = findMember(member);
      m.name = cleanName(name);
      record("renameMember", date);
    }),
    pauseMember: change("pauseMember", ({ member }) => {
      const date = today();
      const m = findMember(member);
      if (m.paused) throw new DeskError("already-paused");
      m.paused = true;
      // A tool held for this member passes to the next in line.
      for (const toolId of Object.keys(state.holds)) {
        if (state.holds[toolId].member === member) offer(toolId, date);
      }
      record("pauseMember", date);
    }),
    resumeMember: change("resumeMember", ({ member }) => {
      const date = today();
      const m = findMember(member);
      if (!m.paused) throw new DeskError("not-paused");
      m.paused = false;
      // A tool that was in, because everyone in line was paused, may now be held for them.
      // Holds already in place are not touched.
      for (const t of state.tools) {
        if (t.status === "in") offer(t.id, date);
      }
      record("resumeMember", date);
    }),
    linkMembers: change("linkMembers", ({ members }) => {
      const date = today();
      if (!Array.isArray(members) || members.length === 0) throw new DeskError("bad-members");
      for (const id of members) findMember(id);
      // Everyone named, and everyone in a household they already have, becomes one household.
      const group = new Set(members);
      state.households = state.households.filter((h) => {
        if (!h.some((id) => group.has(id))) return true;
        for (const id of h) group.add(id);
        return false;
      });
      state.households.push([...group].sort(byNumber));
      record("linkMembers", date);
    }),
    mergeMembers: change("mergeMembers", ({ from, into } = {}) => {
      const date = today();
      findMember(from);
      findMember(into);
      if (from === into) throw new DeskError("same-member");
      // Loans, fees and payments, and what is owed, all go to `into`.
      for (const l of state.loans) if (l.member === from) l.member = into;
      for (const line of state.ledger) if (line.member === from) line.member = into;
      const owing = owedBy(from);
      if (owing > 0) state.owed[into] = owedBy(into) + owing;
      delete state.owed[from];
      // `into` takes on the household of `from`.
      const group = new Set([...householdOf(into), ...householdOf(from)]);
      group.delete(from);
      state.households = state.households.filter((h) => !h.includes(from) && !h.includes(into));
      if (group.size > 1) state.households.push([...group].sort(byNumber));
      state.members = state.members.filter((m) => m.id !== from);
      // Places in line: `into` keeps the earlier place. A place for a tool `into` has on loan is dropped.
      for (const toolId of Object.keys(state.queues)) {
        let kept = false;
        state.queues[toolId] = state.queues[toolId]
          .map((m) => (m === from ? into : m))
          .filter((m) => {
            if (m !== into) return true;
            if (kept) return false;
            kept = true;
            return true;
          })
          .filter((m) => !(m === into && loanOf(toolId)?.member === into));
      }
      // A tool held for `from` is held for `into`.
      for (const toolId of Object.keys(state.holds)) {
        if (state.holds[toolId].member === from) state.holds[toolId].member = into;
      }
      for (const toolId of Object.keys(state.holds)) {
        if (state.holds[toolId].member === into && isPaused(into)) offer(toolId, date);
      }
      record("mergeMembers", date);
    }),
    importTools: change("importTools", ({ csv } = {}) => {
      const date = today();
      if (typeof csv !== "string") throw new DeskError("bad-csv");
      const taken = new Set(
        state.tools.filter((t) => t.status !== "retired").map((t) => String(t.name).trim().toLowerCase()),
      );
      const ids = [];
      for (const fields of parseCsv(csv)) {
        const name = fields[0].trim();
        if (name === "") continue;
        const key = name.toLowerCase();
        if (taken.has(key)) continue;
        taken.add(key);
        const id = `T${state.tools.length + 1}`;
        state.tools.push({ id, name, status: "in" });
        ids.push(id);
      }
      record("importTools", date);
      return ids;
    }),
    statement: query(({ member } = {}) => {
      findMember(member);
      const lines = state.ledger
        .filter((l) => l.member === member)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      let balance = 0;
      return lines.map((l) => {
        balance += l.kind === "fee" ? l.cents : -l.cents;
        return { date: l.date, kind: l.kind, cents: l.cents, balance };
      });
    }),
    usage: query(({ from, to } = {}) => {
      if (!isRealDate(from) || !isRealDate(to) || from > to) throw new DeskError("bad-date");
      const counts = new Map();
      for (const u of state.usage) {
        if (u.date >= from && u.date <= to) counts.set(u.tool, (counts.get(u.tool) ?? 0) + 1);
      }
      return [...counts]
        .map(([tool, loans]) => ({ tool, loans }))
        .sort((a, b) => b.loans - a.loans || byNumber(a.tool, b.tool));
    }),
    balance: query(({ member }) => {
      findMember(member);
      return owedBy(member);
    }),
    closedDays: query(() => [...state.closed]),
    queue: query(({ tool }) => {
      findTool(tool);
      return [...waitingOf(tool)];
    }),
    household: query(({ member }) => {
      findMember(member);
      return [...householdOf(member)];
    }),
    loans: query(() =>
      state.loans
        .map((l) => ({ tool: l.tool, member: l.member, due: l.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)),
    ),
    history: query(() => state.history.map((h) => ({ ...h })).reverse()),
    tools: query(() =>
      state.tools
        .filter((tool) => tool.status !== "retired")
        .map((tool) => ({ ...tool })),
    ),
    findTools: query(({ text, status } = {}) => {
      if (text !== undefined && typeof text !== "string") throw new DeskError("bad-text");
      const needle = text === undefined ? "" : fold(text).trim();
      return state.tools
        .filter((t) => t.status !== "retired" && (status === undefined || t.status === status))
        .map((t) => ({ tool: t, key: fold(t.name).trim() }))
        .filter(({ key }) => key.includes(needle))
        .sort((a, b) => {
          const startsA = a.key.startsWith(needle) ? 0 : 1;
          const startsB = b.key.startsWith(needle) ? 0 : 1;
          if (startsA !== startsB) return startsA - startsB;
          if (a.key !== b.key) return a.key < b.key ? -1 : 1;
          return byNumber(a.tool.id, b.tool.id);
        })
        .map(({ tool }) => ({ ...tool }));
    }),
    members: query(() => state.members.map((member) => ({ ...member }))),
    undo() {
      expire();
      if (state.undos.length === 0) throw new DeskError("nothing-to-undo");
      const { action, before } = state.undos.pop();
      Object.assign(state, before);
      expire();
      return action;
    },
    save() {
      expire();
      return JSON.stringify(state);
    },
  };
}
