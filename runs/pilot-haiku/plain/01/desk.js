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

/** `today` is a function that returns the current date as "2026-03-02". */
export function createDesk({ today }) {
  const tools = [];
  const members = [];
  // Open loans, kept in the order they were made: { tool, member, due }.
  const loans = [];

  function findTool(id) {
    return tools.find((tool) => tool.id === id);
  }

  function findMember(id) {
    return members.find((member) => member.id === id);
  }

  return {
    addTool({ name }) {
      const id = `T${tools.length + 1}`;
      tools.push({ id, name, status: "in" });
      return id;
    },
    addMember({ name }) {
      const id = `M${members.length + 1}`;
      members.push({ id, name });
      return id;
    },
    tools() {
      return tools.map((tool) => ({ ...tool }));
    },
    members() {
      return members.map((member) => ({ ...member }));
    },
    lend({ tool, member }) {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      if (found.status === "out") throw new DeskError("already-out");

      const due = addDays(today(), LOAN_DAYS);
      found.status = "out";
      loans.push({ tool: found.id, member: who.id, due });
      return due;
    },
    giveBack({ tool }) {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      found.status = "in";
      const index = loans.findIndex((loan) => loan.tool === found.id);
      if (index !== -1) loans.splice(index, 1);
    },
    loans() {
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      return loans
        .map((loan) => ({ ...loan }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
  };
}
