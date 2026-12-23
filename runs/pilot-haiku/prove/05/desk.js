/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Adds `days` to a "YYYY-MM-DD" date and returns the result in the same form. */
function addDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return result.toISOString().slice(0, 10);
}

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is optional: a string returned by save() from an earlier desk.
 */
export function createDesk({ today, saved }) {
  // Everything the desk keeps track of lives in `state`, so save() covers it all.
  // Anything new the desk keeps track of must be added here too.
  const state = saved === undefined
    ? { tools: [], members: [], loans: [], history: [], queues: {} }
    : JSON.parse(saved);
  // Saves made before reservations existed have no queues; start them empty.
  state.queues ??= {};
  const { tools, members, loans, history, queues } = state;

  const findTool = (id) => tools.find((tool) => tool.id === id);
  const findMember = (id) => members.find((member) => member.id === id);
  const fail = (code) => {
    throw new DeskError(code);
  };
  // The reservation line for a tool, first in line first. Empty if nobody waits.
  const lineFor = (tool) => queues[tool] ?? [];

  // Runs a change and records it in the history. If the change throws,
  // nothing is recorded, so refused calls never appear in the history.
  const change = (action, run) => {
    const result = run();
    history.push({ action, date: today() });
    return result;
  };

  return {
    addTool({ name }) {
      return change("addTool", () => {
        const id = `T${tools.length + 1}`;
        tools.push({ id, name, status: "in" });
        return id;
      });
    },
    addMember({ name }) {
      return change("addMember", () => {
        const id = `M${members.length + 1}`;
        members.push({ id, name });
        return id;
      });
    },
    tools() {
      return tools.map((tool) => ({ ...tool }));
    },
    members() {
      return members.map((member) => ({ ...member }));
    },
    lend({ tool, member }) {
      return change("lend", () => {
        const found = findTool(tool);
        const who = findMember(member);
        if (!found || !who) fail("not-found");
        if (found.status === "out") fail("already-out");
        if (found.status === "held") {
          // Only the first in line can borrow a held tool.
          if (lineFor(tool)[0] !== member) fail("held");
        }
        const due = addDays(today(), 7);
        if (found.status === "held") {
          // Taking the tool takes the member out of the line.
          queues[tool].shift();
        }
        found.status = "out";
        // `renewals` is kept inside the loan (so save() covers it) but loans() does not show it.
        loans.push({ tool, member, due, renewals: 0 });
        return due;
      });
    },
    renew({ tool }) {
      return change("renew", () => {
        const found = findTool(tool);
        if (!found) fail("not-found");
        if (found.status !== "out") fail("not-out");
        const loan = loans.find((l) => l.tool === tool);
        // Dates are "YYYY-MM-DD", so string comparison orders them correctly.
        if (loan.due < today()) fail("overdue");
        const count = loan.renewals ?? 0;
        if (count >= 2) fail("renew-limit");
        if (lineFor(tool).length > 0) fail("reserved");
        loan.due = addDays(loan.due, 7);
        loan.renewals = count + 1;
        return loan.due;
      });
    },
    giveBack({ tool }) {
      return change("giveBack", () => {
        const found = findTool(tool);
        if (!found) fail("not-found");
        if (found.status !== "out") fail("not-out");
        // A tool that someone is waiting for is held for the first in line.
        found.status = lineFor(tool).length > 0 ? "held" : "in";
        // Remove in place, so `state` always holds the current loans.
        for (let i = loans.length - 1; i >= 0; i--) {
          if (loans[i].tool === tool) loans.splice(i, 1);
        }
      });
    },
    reserve({ tool, member }) {
      return change("reserve", () => {
        const found = findTool(tool);
        const who = findMember(member);
        if (!found || !who) fail("not-found");
        if (found.status === "in") fail("available");
        if (lineFor(tool).includes(member)) fail("already-waiting");
        if (loans.some((l) => l.tool === tool && l.member === member)) fail("has-it");
        if (!queues[tool]) queues[tool] = [];
        queues[tool].push(member);
      });
    },
    queue({ tool }) {
      if (!findTool(tool)) fail("not-found");
      return [...lineFor(tool)];
    },
    cancelReservation({ tool, member }) {
      return change("cancelReservation", () => {
        const found = findTool(tool);
        if (!found || !findMember(member)) fail("not-found");
        const at = lineFor(tool).indexOf(member);
        if (at === -1) fail("not-waiting");
        const line = queues[tool];
        line.splice(at, 1);
        // A held tool with nobody left in line goes back on the shelf.
        if (found.status === "held" && line.length === 0) found.status = "in";
      });
    },
    loans() {
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      return loans
        .map((loan) => ({ tool: loan.tool, member: loan.member, due: loan.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    history() {
      // Newest first.
      return history.map((entry) => ({ ...entry })).reverse();
    },
    save() {
      return JSON.stringify(state);
    },
  };
}
