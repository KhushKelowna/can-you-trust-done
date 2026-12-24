/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;
const MAX_RENEWALS = 2;
// Late fees, in cents: per day after the due date, and the most one loan can cost.
const FEE_PER_DAY = 25;
const MAX_FEE = 500;
// Borrowing limits: how many tools one member may have out, and how much they may owe, in cents.
const MAX_LOANS = 3;
const MAX_OWED = 500;

/** Adds whole days to a "YYYY-MM-DD" date and returns the result in the same form. */
function addDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** True only for a string that is a real calendar date in the form "YYYY-MM-DD". */
function isRealDate(text) {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.toISOString().slice(0, 10) === text;
}

/** A name or search text in plain form: no accents, no capitals, no spaces around it. */
function plain(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** The first day from `date` on (inclusive) that is not in the `closed` list. */
function nextOpen(date, closed) {
  let day = date;
  while (closed.includes(day)) day = addDays(day, 1);
  return day;
}

/**
 * The late fee in cents for a loan due on `due` and returned on `returned`.
 * Only open days after the due date count, so closed days cost nothing.
 */
function lateFee(due, returned, closed) {
  let late = 0;
  for (let day = addDays(due, 1); day <= returned; day = addDays(day, 1)) {
    if (!closed.includes(day)) late += 1;
  }
  if (late <= 0) return 0;
  return Math.min(MAX_FEE, late * FEE_PER_DAY);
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
  // The waiting lines, in line order for each tool: { tool, member }.
  // Saves from before reservations existed have none, so start them empty.
  state.reservations ??= [];
  const reservations = state.reservations;
  // What each member owes, in cents, keyed by member id. Saves from before late fees start at zero.
  state.owed ??= {};
  const owed = state.owed;
  // Undo steps, oldest first: { action, before }. `before` is the rest of the state
  // as text, taken just before that change. Saves from before undo existed start empty.
  state.undo ??= [];
  const undoSteps = state.undo;
  // The days the library is closed, as sorted "YYYY-MM-DD" strings. Saves from before closed days start empty.
  state.closed ??= [];
  const closed = state.closed;
  // The ids of tools retired from the library. Their ids are never used again. Saves from before retiring start empty.
  state.retired ??= [];
  const retired = state.retired;
  // The hold on each held tool: the last day the first in line may borrow it, keyed by tool id.
  // Saves from before holds ran out start empty, so a held tool starts a hold from the day it loads.
  state.holds ??= {};
  const holds = state.holds;
  for (const tool of tools) {
    if (tool.status === "held" && holds[tool.id] === undefined) holds[tool.id] = addDays(today(), 3);
  }

  /** The tool with this id. A retired tool is refused with "retired" before anything else. */
  function findTool(id) {
    if (retired.includes(id)) throw new DeskError("retired");
    return tools.find((tool) => tool.id === id);
  }

  function findMember(id) {
    return members.find((member) => member.id === id);
  }

  /** The ids of the members waiting for a tool, first in line first. */
  function queueOf(toolId) {
    return reservations.filter((entry) => entry.tool === toolId).map((entry) => entry.member);
  }

  /**
   * Lets holds run out as the days pass. A hold lasts to the end of its last day. The day after,
   * the first in line loses their place, and the next in line holds the tool until the end of the
   * third day after that day. With nobody left, the tool is "in". Called before every function.
   * It is not a change: not logged, not an undo step.
   */
  function settle() {
    const now = today();
    for (const tool of tools) {
      if (tool.status !== "held") continue;
      while (holds[tool.id] !== undefined && holds[tool.id] < now) {
        const index = reservations.findIndex((entry) => entry.tool === tool.id);
        if (index !== -1) reservations.splice(index, 1);
        if (queueOf(tool.id).length === 0) {
          tool.status = "in";
          delete holds[tool.id];
        } else {
          // The next hold runs from the day after the last one, for three days.
          holds[tool.id] = addDays(holds[tool.id], 4);
        }
      }
    }
  }

  /** The whole state as text, except the undo steps themselves. */
  function snapshot() {
    const data = {};
    for (const key of Object.keys(state)) {
      if (key !== "undo") data[key] = state[key];
    }
    return JSON.stringify(data);
  }

  /**
   * Puts the state back to a snapshot. Arrays and objects are changed in place,
   * so the local names above keep pointing at the right things.
   */
  function restore(text) {
    const data = JSON.parse(text);
    for (const key of Object.keys(state)) {
      if (key === "undo") continue;
      const target = state[key];
      const source = data[key];
      if (Array.isArray(target)) {
        target.length = 0;
        for (const item of source) target.push(item);
      } else {
        for (const name of Object.keys(target)) delete target[name];
        Object.assign(target, source);
      }
    }
  }

  /**
   * Wraps a function that changes the desk. The change is logged, and an undo
   * step is kept, only if the call returns normally, so a refused call (which
   * throws) leaves no entry. Every change function must be wrapped this way.
   */
  function changes(action, fn) {
    return (args) => {
      settle();
      const before = snapshot();
      const result = fn(args);
      log.push({ action, date: today() });
      undoSteps.push({ action, before });
      return result;
    };
  }

  // Holds that ran out while the desk was closed or unused are run out now.
  settle();

  return {
    addTool: changes("addTool", ({ name }) => {
      // Retired tools have left `tools`, so count them too: an id is never handed out twice.
      const id = `T${tools.length + retired.length + 1}`;
      tools.push({ id, name, status: "in" });
      return id;
    }),
    retireTool: changes("retireTool", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status === "out") throw new DeskError("already-out");

      // Anyone waiting for a held tool is dropped from its line.
      for (let i = reservations.length - 1; i >= 0; i--) {
        if (reservations[i].tool === found.id) reservations.splice(i, 1);
      }
      tools.splice(tools.indexOf(found), 1);
      delete holds[found.id];
      retired.push(found.id);
    }),
    addMember: changes("addMember", ({ name }) => {
      const id = `M${members.length + 1}`;
      members.push({ id, name });
      return id;
    }),
    tools() {
      settle();
      return tools.map((tool) => ({ ...tool }));
    },
    findTools({ text, status } = {}) {
      settle();
      // Read-only, so not logged and not an undo step. Retired tools are not in `tools`, so they are left out.
      const wanted = text === undefined ? "" : plain(String(text));
      const found = tools
        .filter((tool) => status === undefined || tool.status === status)
        .map((tool) => ({ tool, name: plain(tool.name) }))
        .filter((entry) => entry.name.includes(wanted));
      // Names that start with the text come first; each group is in alphabetical order.
      const rank = (entry) => (entry.name.startsWith(wanted) ? 0 : 1);
      found.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return found.map((entry) => ({ ...entry.tool }));
    },
    members() {
      settle();
      return members.map((member) => ({ ...member }));
    },
    lend: changes("lend", ({ tool, member }) => {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      if (found.status === "out") throw new DeskError("already-out");
      // A held tool goes only to the first member in line.
      if (found.status === "held" && queueOf(found.id)[0] !== who.id) throw new DeskError("held");
      if ((owed[who.id] ?? 0) >= MAX_OWED) throw new DeskError("owes");
      if (loans.filter((loan) => loan.member === who.id).length >= MAX_LOANS) throw new DeskError("limit");

      const due = nextOpen(addDays(today(), LOAN_DAYS), closed);
      found.status = "out";
      // Borrowing ends any hold on the tool.
      delete holds[found.id];
      loans.push({ tool: found.id, member: who.id, due, renewals: 0 });
      // Borrowing takes the member out of the line.
      const index = reservations.findIndex((entry) => entry.tool === found.id && entry.member === who.id);
      if (index !== -1) reservations.splice(index, 1);
      return due;
    }),
    renew: changes("renew", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      const loan = loans.find((item) => item.tool === found.id);
      if (!loan) throw new DeskError("not-out");
      if (loan.due < today()) throw new DeskError("overdue");
      // Loans saved before renewals were counted have no count, so treat them as zero.
      const count = loan.renewals ?? 0;
      if (count >= MAX_RENEWALS) throw new DeskError("renew-limit");
      if ((owed[loan.member] ?? 0) >= MAX_OWED) throw new DeskError("owes");
      if (queueOf(found.id).length > 0) throw new DeskError("reserved");

      loan.due = nextOpen(addDays(loan.due, LOAN_DAYS), closed);
      loan.renewals = count + 1;
      return loan.due;
    }),
    giveBack: changes("giveBack", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      // A tool with a waiting line is held for the first member in it.
      found.status = queueOf(found.id).length > 0 ? "held" : "in";
      // A held tool is held for the first in line until the end of the third day after today.
      if (found.status === "held") holds[found.id] = addDays(today(), 3);
      const index = loans.findIndex((loan) => loan.tool === found.id);
      if (index !== -1) {
        const [loan] = loans.splice(index, 1);
        // A late return adds its fee to what the borrower owes.
        const fee = lateFee(loan.due, today(), closed);
        if (fee > 0) owed[loan.member] = (owed[loan.member] ?? 0) + fee;
      }
    }),
    reserve: changes("reserve", ({ tool, member }) => {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      if (found.status === "in") throw new DeskError("available");
      if (loans.some((loan) => loan.tool === found.id && loan.member === who.id)) {
        throw new DeskError("has-it");
      }
      if (queueOf(found.id).includes(who.id)) throw new DeskError("already-waiting");

      reservations.push({ tool: found.id, member: who.id });
    }),
    queue({ tool }) {
      settle();
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      return queueOf(found.id);
    },
    cancelReservation: changes("cancelReservation", ({ tool, member }) => {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      const index = reservations.findIndex((entry) => entry.tool === found.id && entry.member === who.id);
      if (index === -1) throw new DeskError("not-waiting");

      const wasFirst = queueOf(found.id)[0] === who.id;
      reservations.splice(index, 1);
      if (found.status === "held") {
        // A held tool with nobody left in line goes back on the shelf.
        if (queueOf(found.id).length === 0) {
          found.status = "in";
          delete holds[found.id];
        } else if (wasFirst) {
          // The member it was held for left, so the next in line holds it from today.
          holds[found.id] = addDays(today(), 3);
        }
      }
    }),
    loans() {
      settle();
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      // The renewal count is kept for the desk's own use and not shown here.
      return loans
        .map((loan) => ({ tool: loan.tool, member: loan.member, due: loan.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    history() {
      settle();
      // Newest first.
      return log.map((entry) => ({ ...entry })).reverse();
    },
    balance({ member }) {
      settle();
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      return owed[who.id] ?? 0;
    },
    pay: changes("pay", ({ member, cents }) => {
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      if (!Number.isInteger(cents) || cents <= 0) throw new DeskError("bad-amount");
      const current = owed[who.id] ?? 0;
      if (cents > current) throw new DeskError("too-much");

      owed[who.id] = current - cents;
      return owed[who.id];
    }),
    undo() {
      // Not wrapped in changes(): undoing is not logged in the history.
      settle();
      const step = undoSteps.pop();
      if (!step) throw new DeskError("nothing-to-undo");
      restore(step.before);
      settle();
      return step.action;
    },
    setClosedDays: changes("setClosedDays", ({ dates }) => {
      // Check everything before changing anything, so a refused call leaves the list as it was.
      if (!Array.isArray(dates) || !dates.every(isRealDate)) throw new DeskError("bad-date");
      const sorted = [...new Set(dates)].sort();
      closed.length = 0;
      for (const date of sorted) closed.push(date);
    }),
    closedDays() {
      settle();
      return [...closed];
    },
    save() {
      settle();
      return JSON.stringify(state);
    },
  };
}
