/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;

/** Adds whole days to a "YYYY-MM-DD" date and returns the result in the same form. */
function addDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is an optional string from save(); without it the desk starts empty.
 */
export function createDesk({ today, saved }) {
  // All of the desk's state lives in `state`, so save() keeps every part of it.
  // Anything added to the desk later must be stored in here too.
  const state = saved === undefined
    ? { tools: [], members: [], loans: [], log: [] }
    : JSON.parse(saved);
  const tools = state.tools;
  // Open loans, kept in the order they were made: { tool, member, due }.
  const loans = state.loans;
  const members = state.members;
  // Every change made, oldest first: { action, date }.
  const log = state.log;

  function findTool(id) {
    return tools.find((tool) => tool.id === id);
  }

  function findMember(id) {
    return members.find((member) => member.id === id);
  }

  /**
   * Wraps a function that changes the desk. The change is logged only if the
   * call returns normally, so a refused call (which throws) leaves no entry.
   */
  function changes(action, fn) {
    return (args) => {
      const result = fn(args);
      log.push({ action, date: today() });
      return result;
    };
  }

  return {
    addTool: changes("addTool", ({ name }) => {
      const id = `T${tools.length + 1}`;
      tools.push({ id, name, status: "in" });
      return id;
    }),
    addMember: changes("addMember", ({ name }) => {
      const id = `M${members.length + 1}`;
      members.push({ id, name });
      return id;
    }),
    tools() {
      return tools.map((tool) => ({ ...tool }));
    },
    members() {
      return members.map((member) => ({ ...member }));
    },
    lend: changes("lend", ({ tool, member }) => {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      if (found.status === "out") throw new DeskError("already-out");

      const due = addDays(today(), LOAN_DAYS);
      found.status = "out";
      loans.push({ tool: found.id, member: who.id, due });
      return due;
    }),
    giveBack: changes("giveBack", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      found.status = "in";
      const index = loans.findIndex((loan) => loan.tool === found.id);
      if (index !== -1) loans.splice(index, 1);
    }),
    loans() {
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      return loans
        .map((loan) => ({ ...loan }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    history() {
      // Newest first.
      return log.map((entry) => ({ ...entry })).reverse();
    },
    save() {
      return JSON.stringify(state);
    },
  };
}
