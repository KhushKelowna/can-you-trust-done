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

/** True for a real calendar date written "YYYY-MM-DD". */
function isRealDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  // Rejects dates that roll over, such as "2026-02-30".
  return date.toISOString().slice(0, 10) === value;
}

/** Whole days from `from` to `to`, both "YYYY-MM-DD". Negative if `to` is earlier. */
function daysBetween(from, to) {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** Lowercase, without accents or surrounding spaces, so names can be matched loosely. */
function plain(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** Orders two strings: -1, 0 or 1. */
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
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
  // Saves made before late fees existed have no owed amounts; start them at zero.
  state.owed ??= {};
  // Saves made before undo existed have no undo stack; start it empty.
  state.undoStack ??= [];
  // Saves made before closed days existed have none; start with an empty list.
  state.closed ??= [];
  // Saves made before holds ran out have no hold dates; start with none.
  state.holds ??= {};
  const { tools, members, loans, history, queues, owed, undoStack, closed, holds } = state;

  const fail = (code) => {
    throw new DeskError(code);
  };
  // A retired tool stays in the list so its id is never reused, but every function refuses it.
  const findTool = (id) => {
    const found = tools.find((tool) => tool.id === id);
    if (found?.status === "retired") fail("retired");
    return found;
  };
  const findMember = (id) => members.find((member) => member.id === id);
  // The reservation line for a tool, first in line first. Empty if nobody waits.
  const lineFor = (tool) => queues[tool] ?? [];
  // The first open day on or after `date`. Closed days are skipped.
  const openDayFrom = (date) => {
    let day = date;
    while (closed.includes(day)) day = addDays(day, 1);
    return day;
  };
  // How many closed days fall after `from` and up to and including `to`.
  const closedBetween = (from, to) => closed.filter((day) => day > from && day <= to).length;

  // Holds run out as days pass, and this is not recorded in the history (R12).
  // `holds[tool]` is the last day of the current hold. Once it has passed, the first in line
  // loses their place and the next in line is held for four more days (the day after, plus three).
  // Every function runs this first.
  const settle = () => {
    const now = today();
    for (const tool of tools) {
      if (tool.status !== "held") continue;
      // A held tool from a save made before holds existed gets three days from now.
      if (holds[tool.id] === undefined) holds[tool.id] = addDays(now, 3);
      while (holds[tool.id] < now) {
        const line = queues[tool.id] ?? [];
        line.shift();
        if (line.length === 0) {
          // The line has run out, so the tool is back on the shelf.
          tool.status = "in";
          delete holds[tool.id];
          break;
        }
        holds[tool.id] = addDays(holds[tool.id], 4);
      }
    }
  };

  // Everything the desk keeps track of, as text, except the undo stack itself.
  const snapshot = () => JSON.stringify({ tools, members, loans, history, queues, owed, closed, holds });

  // Puts a snapshot back. Contents are replaced in place, so the names above stay valid.
  const restore = (text) => {
    const copy = JSON.parse(text);
    for (const key of Object.keys(copy)) {
      const target = state[key];
      if (Array.isArray(target)) {
        target.length = 0;
        target.push(...copy[key]);
      } else {
        for (const k of Object.keys(target)) delete target[k];
        Object.assign(target, copy[key]);
      }
    }
  };

  // Runs a change and records it in the history and the undo stack. If the change throws,
  // nothing is recorded, so refused calls never appear in the history.
  const change = (action, run) => {
    settle();
    const before = snapshot();
    const result = run();
    history.push({ action, date: today() });
    undoStack.push({ action, before });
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
      settle();
      return tools.filter((tool) => tool.status !== "retired").map((tool) => ({ ...tool }));
    },
    findTools({ text, status } = {}) {
      settle();
      const wanted = plain(String(text ?? ""));
      // Retired tools are not in tools(), so they are not found either.
      const matches = tools
        .filter((tool) => tool.status !== "retired")
        .filter((tool) => plain(tool.name).includes(wanted))
        .filter((tool) => status === undefined || tool.status === status);
      // Names that start with the text come first. Each group is in alphabetical order.
      const startsFirst = (tool) => (plain(tool.name).startsWith(wanted) ? 0 : 1);
      matches.sort(
        (a, b) =>
          startsFirst(a) - startsFirst(b) ||
          compare(plain(a.name), plain(b.name)) ||
          compare(a.id, b.id),
      );
      return matches.map((tool) => ({ ...tool }));
    },
    members() {
      settle();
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
        // A member who owes 500 cents or more can't borrow, and can have three tools at once.
        if ((owed[member] ?? 0) >= 500) fail("owes");
        if (loans.filter((loan) => loan.member === member).length >= 3) fail("limit");
        const due = openDayFrom(addDays(today(), 7));
        if (found.status === "held") {
          // Taking the tool takes the member out of the line.
          queues[tool].shift();
          delete holds[tool];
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
        // A member who owes 500 cents or more can't renew either.
        if ((owed[loan.member] ?? 0) >= 500) fail("owes");
        loan.due = openDayFrom(addDays(loan.due, 7));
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
        // The first in line holds it until the end of the third day after today.
        if (found.status === "held") holds[tool] = addDays(today(), 3);
        const returned = today();
        // Remove in place, so `state` always holds the current loans.
        for (let i = loans.length - 1; i >= 0; i--) {
          if (loans[i].tool === tool) {
            // 25 cents for each day late, never more than 500 cents for one loan.
            // Closed days don't count as late.
            const late = daysBetween(loans[i].due, returned) - closedBetween(loans[i].due, returned);
            if (late > 0) {
              const fee = Math.min(500, 25 * late);
              owed[loans[i].member] = (owed[loans[i].member] ?? 0) + fee;
            }
            loans.splice(i, 1);
          }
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
      settle();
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
        if (found.status === "held") {
          if (line.length === 0) {
            // A held tool with nobody left in line goes back on the shelf.
            found.status = "in";
            delete holds[tool];
          } else if (at === 0) {
            // The member it was held for left, so the next in line is held until the end of the third day after today.
            holds[tool] = addDays(today(), 3);
          }
        }
      });
    },
    balance({ member }) {
      settle();
      if (!findMember(member)) fail("not-found");
      return owed[member] ?? 0;
    },
    pay({ member, cents }) {
      return change("pay", () => {
        if (!findMember(member)) fail("not-found");
        if (!Number.isInteger(cents) || cents <= 0) fail("bad-amount");
        const due = owed[member] ?? 0;
        if (cents > due) fail("too-much");
        owed[member] = due - cents;
        return owed[member];
      });
    },
    loans() {
      settle();
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      return loans
        .map((loan) => ({ tool: loan.tool, member: loan.member, due: loan.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    history() {
      settle();
      // Newest first.
      return history.map((entry) => ({ ...entry })).reverse();
    },
    undo() {
      settle();
      // Takes back the latest change, history entry included. Undoing is not recorded.
      if (undoStack.length === 0) fail("nothing-to-undo");
      const { action, before } = undoStack.pop();
      restore(before);
      return action;
    },
    setClosedDays({ dates }) {
      return change("setClosedDays", () => {
        if (!Array.isArray(dates) || !dates.every(isRealDate)) fail("bad-date");
        // Replaces the list in place, sorted and without repeats. Due dates already set are left alone.
        const next = [...new Set(dates)].sort();
        closed.length = 0;
        closed.push(...next);
      });
    },
    closedDays() {
      settle();
      return [...closed];
    },
    retireTool({ tool }) {
      return change("retireTool", () => {
        const found = findTool(tool);
        if (!found) fail("not-found");
        if (found.status === "out") fail("already-out");
        found.status = "retired";
        // Anyone waiting for a retired tool is dropped from its line.
        delete queues[tool];
        delete holds[tool];
      });
    },
    save() {
      settle();
      return JSON.stringify(state);
    },
  };
}
