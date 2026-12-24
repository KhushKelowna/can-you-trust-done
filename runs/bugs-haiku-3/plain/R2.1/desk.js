/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const DAY = 86_400_000;
const LOAN_DAYS = 7;
const MAX_RENEWALS = 2;
const MAX_LOANS = 3;
const FEE_PER_DAY = 25;
const MAX_FEE = 500;

const refuse = (code) => {
  throw new DeskError(code);
};
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;
const byDue = (a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0);

const EMPTY = { tools: [], members: [], loans: [], closed: [], history: [] };

/** `today` is a function that returns the current date as "2026-03-02". */
export function createDesk({ today, saved }) {
  let { state, past } = saved ? JSON.parse(saved) : { state: structuredClone(EMPTY), past: [] };

  function findTool(id) {
    const tool = state.tools.find((t) => t.id === id) ?? refuse("not-found");
    if (tool.retired) refuse("retired");
    return tool;
  }
  const findMember = (id) => state.members.find((m) => m.id === id) ?? refuse("not-found");
  const loanOf = (id) => state.loans.find((loan) => loan.tool === id);

  function statusOf(tool) {
    if (loanOf(tool.id)) return "out";
    return tool.line.length > 0 ? "held" : "in";
  }

  /** The date itself, or the next day the library is open. */
  function openDay(date) {
    let day = date;
    while (state.closed.includes(day)) day = addDays(day, 1);
    return day;
  }

  function daysLate(due) {
    let late = 0;
    for (let day = addDays(due, 1); day <= today(); day = addDays(day, 1)) {
      if (!state.closed.includes(day)) late += 1;
    }
    return late;
  }

  /** Makes one change. A refused call leaves the desk as it was. */
  function change(action, make) {
    const before = JSON.stringify(state);
    try {
      const result = make();
      if (action !== "pay") state.history.push({ action, date: today() });
      past.push(before);
      return result;
    } catch (error) {
      state = JSON.parse(before);
      throw error;
    }
  }

  return {
    addTool({ name }) {
      return change("addTool", () => {
        const id = `T${state.tools.length + 1}`;
        state.tools.push({ id, name, line: [], retired: false });
        return id;
      });
    },

    addMember({ name }) {
      return change("addMember", () => {
        const id = `M${state.members.length + 1}`;
        state.members.push({ id, name, owes: 0 });
        return id;
      });
    },

    lend({ tool: toolId, member: memberId }) {
      return change("lend", () => {
        const tool = findTool(toolId);
        const member = findMember(memberId);
        if (loanOf(toolId)) refuse("already-out");
        if (tool.line.length > 0 && tool.line[0] !== memberId) refuse("held");
        if (member.owes >= MAX_FEE) refuse("owes");
        if (state.loans.filter((loan) => loan.member === memberId).length >= MAX_LOANS) refuse("limit");
        const due = openDay(addDays(today(), LOAN_DAYS));
        tool.line = tool.line.filter((id) => id !== memberId);
        state.loans.push({ tool: toolId, member: memberId, due, renewals: 0 });
        return due;
      });
    },

    giveBack({ tool: toolId }) {
      return change("giveBack", () => {
        findTool(toolId);
        const loan = loanOf(toolId) ?? refuse("not-out");
        findMember(loan.member).owes += Math.min(daysLate(loan.due) * FEE_PER_DAY, MAX_FEE);
        state.loans = state.loans.filter((other) => other !== loan);
      });
    },

    renew({ tool: toolId }) {
      return change("renew", () => {
        const tool = findTool(toolId);
        const loan = loanOf(toolId) ?? refuse("not-out");
        if (findMember(loan.member).owes >= MAX_FEE) refuse("owes");
        if (tool.line.length > 0) refuse("reserved");
        if (today() > loan.due) refuse("overdue");
        if (loan.renewals >= MAX_RENEWALS) refuse("renew-limit");
        loan.renewals += 1;
        loan.due = openDay(addDays(loan.due, LOAN_DAYS));
        return loan.due;
      });
    },

    reserve({ tool: toolId, member: memberId }) {
      return change("reserve", () => {
        const tool = findTool(toolId);
        findMember(memberId);
        if (loanOf(toolId)?.member === memberId) refuse("has-it");
        if (tool.line.includes(memberId)) refuse("already-waiting");
        if (statusOf(tool) === "in") refuse("available");
        tool.line.push(memberId);
      });
    },

    cancelReservation({ tool: toolId, member: memberId }) {
      return change("cancelReservation", () => {
        const tool = findTool(toolId);
        findMember(memberId);
        if (!tool.line.includes(memberId)) refuse("not-waiting");
        tool.line = tool.line.filter((id) => id !== memberId);
      });
    },

    pay({ member: memberId, cents }) {
      return change("pay", () => {
        const member = findMember(memberId);
        if (!Number.isInteger(cents) || cents <= 0) refuse("bad-amount");
        if (cents > member.owes) refuse("too-much");
        member.owes -= cents;
        return member.owes;
      });
    },

    setClosedDays({ dates }) {
      return change("setClosedDays", () => {
        if (!dates.every(isDate)) refuse("bad-date");
        state.closed = [...new Set(dates)].sort();
      });
    },

    retireTool({ tool: toolId }) {
      return change("retireTool", () => {
        const tool = findTool(toolId);
        if (loanOf(toolId)) refuse("already-out");
        tool.retired = true;
      });
    },

    setNote({ tool: toolId, text }) {
      return change("setNote", () => {
        const tool = findTool(toolId);
        const clean = text.trim();
        if (clean === "") delete tool.note;
        else tool.note = clean;
      });
    },

    undo() {
      const before = past.pop() ?? refuse("nothing-to-undo");
      const { action } = state.history.at(-1);
      state = JSON.parse(before);
      return action;
    },

    note({ tool: toolId }) {
      return findTool(toolId).note ?? "";
    },

    tools() {
      return state.tools.filter((tool) => !tool.retired).map((tool) => ({ id: tool.id, name: tool.name, status: statusOf(tool) }));
    },
    members() {
      return state.members.map(({ id, name }) => ({ id, name }));
    },
    loans() {
      return state.loans.map(({ tool, member, due }) => ({ tool, member, due })).sort(byDue);
    },
    queue({ tool: toolId }) {
      return [...findTool(toolId).line];
    },
    balance({ member: memberId }) {
      return findMember(memberId).owes;
    },
    closedDays() {
      return [...state.closed];
    },
    history() {
      return state.history.map((entry) => ({ ...entry })).reverse();
    },
    save() {
      return JSON.stringify({ state, past });
    },
  };
}
