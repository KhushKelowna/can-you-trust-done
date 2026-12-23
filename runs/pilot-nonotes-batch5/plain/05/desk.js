/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;
const RENEW_LIMIT = 2;

/** Adds whole days to a "2026-03-02" date. UTC avoids time zone effects. */
function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is optional: the string from save() gives back that desk.
 */
export function createDesk({ today, saved }) {
  // Everything the desk keeps is in this one object, so save() can capture it all.
  const state =
    saved === undefined
      ? { tools: [], members: [], loans: [], queues: {}, history: [] }
      : JSON.parse(saved);

  const findTool = (id) => {
    const tool = state.tools.find((t) => t.id === id);
    if (!tool) throw new DeskError("not-found");
    return tool;
  };
  const requireMember = (id) => {
    if (!state.members.some((m) => m.id === id)) throw new DeskError("not-found");
  };
  const loanOf = (toolId) => state.loans.find((l) => l.tool === toolId);
  const waitingOf = (toolId) => state.queues[toolId] ?? [];
  const lineFor = (toolId) => (state.queues[toolId] ??= []);
  const record = (action, date) => state.history.push({ action, date });

  // Each change checks everything first, then changes state, then records itself.
  // A refused call therefore throws before anything is touched.
  return {
    addTool({ name }) {
      const date = today();
      const id = `T${state.tools.length + 1}`;
      state.tools.push({ id, name, status: "in" });
      record("addTool", date);
      return id;
    },
    addMember({ name }) {
      const date = today();
      const id = `M${state.members.length + 1}`;
      state.members.push({ id, name });
      record("addMember", date);
      return id;
    },
    lend({ tool, member }) {
      const date = today();
      const t = findTool(tool);
      requireMember(member);
      if (t.status === "out") throw new DeskError("already-out");
      if (t.status === "held") {
        if (waitingOf(tool)[0] !== member) throw new DeskError("held");
      }
      const due = addDays(date, LOAN_DAYS);
      if (t.status === "held") waitingOf(tool).shift();
      t.status = "out";
      state.loans.push({ tool, member, due, renewals: 0 });
      record("lend", date);
      return due;
    },
    giveBack({ tool }) {
      const date = today();
      const t = findTool(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      state.loans = state.loans.filter((l) => l.tool !== tool);
      t.status = waitingOf(tool).length > 0 ? "held" : "in";
      record("giveBack", date);
    },
    renew({ tool }) {
      const date = today();
      const t = findTool(tool);
      const loan = loanOf(tool);
      if (t.status !== "out") throw new DeskError("not-out");
      if (loan.renewals >= RENEW_LIMIT) throw new DeskError("renew-limit");
      if (loan.due < date) throw new DeskError("overdue");
      if (waitingOf(tool).length > 0) throw new DeskError("reserved");
      loan.due = addDays(loan.due, LOAN_DAYS);
      loan.renewals += 1;
      record("renew", date);
      return loan.due;
    },
    reserve({ tool, member }) {
      const date = today();
      const t = findTool(tool);
      requireMember(member);
      if (t.status === "in") throw new DeskError("available");
      if (loanOf(tool)?.member === member) throw new DeskError("has-it");
      const line = lineFor(tool);
      if (line.includes(member)) throw new DeskError("already-waiting");
      line.push(member);
      record("reserve", date);
    },
    cancelReservation({ tool, member }) {
      const date = today();
      const t = findTool(tool);
      requireMember(member);
      const line = waitingOf(tool);
      const at = line.indexOf(member);
      if (at === -1) throw new DeskError("not-waiting");
      line.splice(at, 1);
      if (t.status === "held" && line.length === 0) t.status = "in";
      record("cancelReservation", date);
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
      return state.tools.map((tool) => ({ ...tool }));
    },
    members() {
      return state.members.map((member) => ({ ...member }));
    },
    save() {
      return JSON.stringify(state);
    },
  };
}
