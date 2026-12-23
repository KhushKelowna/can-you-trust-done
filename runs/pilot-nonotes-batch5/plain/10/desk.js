/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;
const RENEW_LIMIT = 2;
const LOAN_LIMIT = 3; // tools a member can have out at once
const OWES_LIMIT = 500; // cents; owing this much or more blocks lending and renewing
const FINE_PER_DAY = 25; // cents
const FINE_CAP = 500; // cents, per loan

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

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is optional: the string from save() gives back that desk.
 */
export function createDesk({ today, saved }) {
  // Everything the desk keeps is in this one object, so save() can capture it all.
  const state =
    saved === undefined
      ? { tools: [], members: [], loans: [], queues: {}, history: [], owed: {}, closed: [], undos: [] }
      : JSON.parse(saved);
  // Saves made before fees, closed days and undo existed still load.
  state.owed ??= {};
  state.closed ??= [];
  state.undos ??= [];

  // The parts of the desk that undo puts back. The undo stack is kept apart from them.
  const DATA = ["tools", "members", "loans", "queues", "history", "owed", "closed"];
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
  const requireMember = (id) => {
    if (!state.members.some((m) => m.id === id)) throw new DeskError("not-found");
  };
  const loanOf = (toolId) => state.loans.find((l) => l.tool === toolId);
  const waitingOf = (toolId) => state.queues[toolId] ?? [];
  const lineFor = (toolId) => (state.queues[toolId] ??= []);
  const owedBy = (member) => state.owed[member] ?? 0;
  const loansOf = (member) => state.loans.filter((l) => l.member === member).length;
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
  const record = (action, date) => state.history.push({ action, date });

  /**
   * Wraps a change. Before it runs, the data is copied so undo can put it back.
   * A refused change restores the copy and throws, and leaves no undo entry.
   */
  const change = (action, fn) => (args) => {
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
      const id = `M${state.members.length + 1}`;
      state.members.push({ id, name });
      record("addMember", date);
      return id;
    }),
    lend: change("lend", ({ tool, member }) => {
      const date = today();
      const t = findTool(tool);
      requireMember(member);
      if (t.status === "out") throw new DeskError("already-out");
      if (t.status === "held") {
        if (waitingOf(tool)[0] !== member) throw new DeskError("held");
      }
      if (owedBy(member) >= OWES_LIMIT) throw new DeskError("owes");
      if (loansOf(member) >= LOAN_LIMIT) throw new DeskError("limit");
      const due = openFrom(addDays(date, LOAN_DAYS));
      if (t.status === "held") waitingOf(tool).shift();
      t.status = "out";
      state.loans.push({ tool, member, due, renewals: 0 });
      record("lend", date);
      return due;
    }),
    giveBack: change("giveBack", ({ tool }) => {
      const date = today();
      const t = findTool(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      const loan = loanOf(tool);
      const fee = lateFee(loan.due, date);
      if (fee > 0) state.owed[loan.member] = owedBy(loan.member) + fee;
      state.loans = state.loans.filter((l) => l.tool !== tool);
      t.status = waitingOf(tool).length > 0 ? "held" : "in";
      record("giveBack", date);
    }),
    renew: change("renew", ({ tool }) => {
      const date = today();
      const t = findTool(tool);
      const loan = loanOf(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      if (loan.renewals >= RENEW_LIMIT) throw new DeskError("renew-limit");
      if (loan.due < date) throw new DeskError("overdue");
      if (waitingOf(tool).length > 0) throw new DeskError("reserved");
      if (owedBy(loan.member) >= OWES_LIMIT) throw new DeskError("owes");
      loan.due = openFrom(addDays(loan.due, LOAN_DAYS));
      loan.renewals += 1;
      record("renew", date);
      return loan.due;
    }),
    reserve: change("reserve", ({ tool, member }) => {
      const date = today();
      const t = findTool(tool);
      requireMember(member);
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
      requireMember(member);
      const line = waitingOf(tool);
      const at = line.indexOf(member);
      if (at === -1) throw new DeskError("not-waiting");
      line.splice(at, 1);
      if (t.status === "held" && line.length === 0) t.status = "in";
      record("cancelReservation", date);
    }),
    pay: change("pay", ({ member, cents }) => {
      const date = today();
      requireMember(member);
      if (!Number.isInteger(cents) || cents <= 0) throw new DeskError("bad-amount");
      const owing = owedBy(member);
      if (cents > owing) throw new DeskError("too-much");
      state.owed[member] = owing - cents;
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
      record("retireTool", date);
    }),
    balance({ member }) {
      requireMember(member);
      return owedBy(member);
    },
    closedDays() {
      return [...state.closed];
    },
    queue({ tool }) {
      findTool(tool);
      return [...waitingOf(tool)];
    },
    loans() {
      return state.loans
        .map((l) => ({ tool: l.tool, member: l.member, due: l.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    history() {
      return state.history.map((h) => ({ ...h })).reverse();
    },
    tools() {
      return state.tools
        .filter((tool) => tool.status !== "retired")
        .map((tool) => ({ ...tool }));
    },
    members() {
      return state.members.map((member) => ({ ...member }));
    },
    undo() {
      if (state.undos.length === 0) throw new DeskError("nothing-to-undo");
      const { action, before } = state.undos.pop();
      Object.assign(state, before);
      return action;
    },
    save() {
      return JSON.stringify(state);
    },
  };
}
