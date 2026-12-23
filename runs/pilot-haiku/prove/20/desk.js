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

/**
 * The first column of each line of a CSV text, in order. A name in double quotes can hold commas,
 * and two double quotes inside quotes stand for one ". Lines end in \n or \r\n. Empty lines and empty
 * names are skipped. A quote that is never closed on its line throws "bad-csv" (R20.1, R20.3).
 */
function firstColumns(csv) {
  const names = [];
  for (const line of csv.split(/\r?\n/)) {
    const text = line.replace(/^\s+/, "");
    let name;
    if (text.startsWith('"')) {
      let out = "";
      let closed = false;
      for (let i = 1; i < text.length && !closed; i++) {
        if (text[i] !== '"') {
          out += text[i];
        } else if (text[i + 1] === '"') {
          out += '"';
          i++;
        } else {
          closed = true;
        }
      }
      if (!closed) throw new DeskError("bad-csv");
      name = out;
    } else {
      const comma = text.indexOf(",");
      name = comma === -1 ? text : text.slice(0, comma);
    }
    name = name.trim();
    if (name !== "") names.push(name);
  }
  return names;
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
  // Saves made before pausing existed have no record of who a held tool is held for; settle works it out.
  state.heldFor ??= {};
  // Saves made before households existed have none; start with an empty list of households.
  state.households ??= [];
  // Member ids are never reused, even after a merge removes one (R16.1). Saves made before merging
  // had no removals, so their ids run 1 to members.length.
  state.counters ??= {};
  state.counters.member ??= state.members.length;
  // Saves made before statements existed have no lines; start with none. Each line is
  // { member, date, kind, cents }, with kind "fee" or "payment" (R18.1).
  state.ledger ??= [];
  // Saves made before the usage report existed have no record of loan starts, so loans made before are not counted.
  // Each record is { tool, date }, one for each loan that started (R19.1).
  state.started ??= [];
  const { tools, members, loans, history, queues, owed, undoStack, closed, holds, heldFor, households, counters, ledger, started } = state;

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

  // The ids of the household a member belongs to. Someone with no household is on their own (R15.1).
  const householdOf = (member) => households.find((group) => group.includes(member)) ?? [member];
  // What the whole household owes, added up (R15.3).
  const householdOwes = (member) => householdOf(member).reduce((sum, id) => sum + (owed[id] ?? 0), 0);
  // How many loans the whole household has open. The three-tool limit is shared (R15.2).
  const householdLoans = (member) => {
    const ids = householdOf(member);
    return loans.filter((loan) => ids.includes(loan.member)).length;
  };

  // A paused member keeps their place in line but is passed over (R13).
  const pausedMember = (member) => findMember(member)?.paused === true;
  // Takes a member out of a tool's line, if they are in it. Paused members are left where they are.
  const leaveLine = (tool, member) => {
    const line = queues[tool];
    const at = line ? line.indexOf(member) : -1;
    if (at !== -1) line.splice(at, 1);
  };
  // Holds a tool for the first in line who isn't paused, until the day `until`.
  // If nobody in line can take it, the tool is "in" and the hold is cleared.
  const holdForNext = (found, until) => {
    const next = lineFor(found.id).find((member) => !pausedMember(member));
    if (next === undefined) {
      found.status = "in";
      delete holds[found.id];
      delete heldFor[found.id];
    } else {
      found.status = "held";
      heldFor[found.id] = next;
      holds[found.id] = until;
    }
  };

  // Holds run out as days pass, and this is not recorded in the history (R12).
  // `holds[tool]` is the last day of the current hold. Once it has passed, the member it is
  // held for loses their place and the next in line who isn't paused is held for four more days
  // (the day after, plus three). Every function runs this first.
  const settle = () => {
    const now = today();
    for (const tool of tools) {
      if (tool.status !== "held") continue;
      // A held tool from a save made before holds existed gets a three-day hold from now.
      if (holds[tool.id] === undefined || heldFor[tool.id] === undefined) {
        holdForNext(tool, addDays(now, 3));
        continue;
      }
      while (tool.status === "held" && holds[tool.id] < now) {
        leaveLine(tool.id, heldFor[tool.id]);
        holdForNext(tool, addDays(holds[tool.id], 4));
      }
    }
  };

  // Everything the desk keeps track of, as text, except the undo stack itself.
  const snapshot = () => JSON.stringify({ tools, members, loans, history, queues, owed, closed, holds, heldFor, households, counters, ledger, started });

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
  // `details`, if given, adds fields to the history entry (such as names at the time). It is read after the change runs.
  const change = (action, run, details = () => ({})) => {
    settle();
    const before = snapshot();
    let result;
    try {
      result = run();
    } catch (error) {
      // A refused change may have part-done itself, so put everything back (R1.4, R17.1).
      restore(before);
      throw error;
    }
    history.push({ action, date: today(), ...details() });
    undoStack.push({ action, before });
    return result;
  };

  // Lends one tool to a member, with every check lend has. It changes the desk, so callers run it
  // inside change(), which puts everything back if any tool is refused.
  const lendOne = (tool, member) => {
    const found = findTool(tool);
    const who = findMember(member);
    if (!found || !who) fail("not-found");
    if (who.paused) fail("paused");
    if (found.status === "out") fail("already-out");
    // Only the member a tool is held for can borrow it.
    if (found.status === "held" && heldFor[tool] !== member) fail("held");
    // A household that owes 500 cents or more can't borrow, and can have three tools at once between them.
    if (householdOwes(member) >= 500) fail("owes");
    if (householdLoans(member) >= 3) fail("limit");
    const due = openDayFrom(addDays(today(), 7));
    if (found.status === "held") {
      // Taking the tool takes the member out of the line.
      leaveLine(tool, member);
      delete holds[tool];
      delete heldFor[tool];
    }
    found.status = "out";
    // `renewals` is kept inside the loan (so save() covers it) but loans() does not show it.
    loans.push({ tool, member, due, renewals: 0 });
    // Every loan that starts is counted in the usage report, on the day it starts (R19.1).
    started.push({ tool, date: today() });
    return { due, toolName: found.name, memberName: who.name };
  };

  return {
    addTool({ name }) {
      return change("addTool", () => {
        const id = `T${tools.length + 1}`;
        tools.push({ id, name, status: "in" });
        return id;
      });
    },
    importTools({ csv }) {
      // One change: one history entry, and one undo takes back the whole import (R20.3).
      return change("importTools", () => {
        if (typeof csv !== "string") fail("bad-csv");
        const names = firstColumns(csv);
        // Names of tools in the library, ignoring spaces around them and capitals. Retired tools
        // don't count (R20.2). Names added earlier in this file are added to this set as we go.
        const taken = new Set(
          tools
            .filter((tool) => tool.status !== "retired")
            .map((tool) => tool.name.trim().toLowerCase()),
        );
        const ids = [];
        for (const name of names) {
          const key = name.toLowerCase();
          if (taken.has(key)) continue;
          taken.add(key);
          const id = `T${tools.length + 1}`;
          tools.push({ id, name, status: "in" });
          ids.push(id);
        }
        return ids;
      });
    },
    addMember({ name }) {
      return change("addMember", () => {
        counters.member += 1;
        const id = `M${counters.member}`;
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
      return members.map((member) => ({ ...member, paused: member.paused === true }));
    },
    lend({ tool, member }) {
      // The names at the time of this lend, kept in its history entry (R14.2).
      let names;
      return change("lend", () => {
        const lent = lendOne(tool, member);
        names = { tool: lent.toolName, member: lent.memberName };
        return lent.due;
      }, () => names);
    },
    lendMany({ tools: ids, member }) {
      // One change: one history entry, and one undo takes back every loan (R17.2).
      return change("lendMany", () => {
        // Nothing to lend is refused. A tool that can't be lent stops the whole lend (R17.1).
        if (!Array.isArray(ids) || ids.length === 0) fail("bad-tools");
        let due;
        for (const tool of ids) due = lendOne(tool, member).due;
        return due;
      });
    },
    renew({ tool }) {
      return change("renew", () => {
        const found = findTool(tool);
        if (!found) fail("not-found");
        if (found.status !== "out") fail("not-out");
        const loan = loans.find((l) => l.tool === tool);
        if (pausedMember(loan.member)) fail("paused");
        // Dates are "YYYY-MM-DD", so string comparison orders them correctly.
        if (loan.due < today()) fail("overdue");
        const count = loan.renewals ?? 0;
        if (count >= 2) fail("renew-limit");
        if (lineFor(tool).length > 0) fail("reserved");
        // A household that owes 500 cents or more can't renew either.
        if (householdOwes(loan.member) >= 500) fail("owes");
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
        // A tool that someone is waiting for is held for the first in line who isn't paused,
        // until the end of the third day after today. With nobody to hold it for, it is "in".
        found.status = "in";
        holdForNext(found, addDays(today(), 3));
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
              ledger.push({ member: loans[i].member, date: returned, kind: "fee", cents: fee });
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
        if (who.paused) fail("paused");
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
        // Only a hold for the member who cancels moves on. A hold for someone else stays put.
        const wasHeldFor = found.status === "held" && heldFor[tool] === member;
        queues[tool].splice(at, 1);
        if (wasHeldFor) {
          // The next in line who isn't paused is held until the end of the third day after today,
          // or the tool goes back on the shelf if nobody is left to take it.
          holdForNext(found, addDays(today(), 3));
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
        ledger.push({ member, date: today(), kind: "payment", cents });
        return owed[member];
      });
    },
    statement({ member }) {
      settle();
      if (!findMember(member)) fail("not-found");
      // This member's lines, oldest first. Sorting is stable, so lines on the same day keep their order.
      const lines = ledger.filter((line) => line.member === member);
      lines.sort((a, b) => compare(a.date, b.date));
      // The balance is worked out again from the first line, so it stays right after a merge (R18.2).
      let balance = 0;
      return lines.map((line) => {
        balance += line.kind === "fee" ? line.cents : -line.cents;
        return { date: line.date, kind: line.kind, cents: line.cents, balance };
      });
    },
    loans() {
      settle();
      // Array.prototype.sort is stable, so loans due the same day keep their order.
      return loans
        .map((loan) => ({ tool: loan.tool, member: loan.member, due: loan.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },
    usage({ from, to }) {
      settle();
      if (!isRealDate(from) || !isRealDate(to) || from > to) fail("bad-date");
      // Counts loans that started from `from` to `to`, both included. Retired tools count too (R19.2).
      // Renewals are not in `started`, so they count none. Undone loans are not in it either.
      const counts = new Map();
      for (const start of started) {
        if (start.date < from || start.date > to) continue;
        counts.set(start.tool, (counts.get(start.tool) ?? 0) + 1);
      }
      // Most used first, then by tool number, so T2 comes before T10.
      const numberOf = (id) => Number(id.slice(1));
      return [...counts]
        .map(([tool, count]) => ({ tool, loans: count }))
        .sort((a, b) => b.loans - a.loans || numberOf(a.tool) - numberOf(b.tool));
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
        delete heldFor[tool];
      });
    },
    pauseMember({ member }) {
      return change("pauseMember", () => {
        const who = findMember(member);
        if (!who) fail("not-found");
        if (who.paused) fail("already-paused");
        who.paused = true;
        // A tool held for this member passes to the next in line who isn't paused,
        // until the end of the third day after today. The member keeps their place in line.
        for (const found of tools) {
          if (found.status === "held" && heldFor[found.id] === member) {
            holdForNext(found, addDays(today(), 3));
          }
        }
      });
    },
    resumeMember({ member }) {
      return change("resumeMember", () => {
        const who = findMember(member);
        if (!who) fail("not-found");
        if (!who.paused) fail("not-paused");
        who.paused = false;
        // A tool that is in, with this member waiting for it, is now held for them. A hold that
        // is already set is never taken away from someone else.
        for (const found of tools) {
          if (found.status === "in" && lineFor(found.id).includes(member)) {
            holdForNext(found, addDays(today(), 3));
          }
        }
      });
    },
    mergeMembers({ from, into }) {
      return change("mergeMembers", () => {
        if (!findMember(from) || !findMember(into)) fail("not-found");
        if (from === into) fail("same-member");
        const now = today();
        // A member who has a tool on loan drops the other member's place in line for it (R16.3).
        for (const found of tools) {
          const holder = loans.find((l) => l.tool === found.id)?.member;
          if (holder !== from && holder !== into) continue;
          leaveLine(found.id, holder === from ? into : from);
        }
        // Places in line move to `into`. If both were waiting, the earlier place is kept (R16.2).
        const changedLines = [];
        for (const found of tools) {
          const line = queues[found.id];
          const fromAt = line ? line.indexOf(from) : -1;
          if (fromAt === -1) continue;
          const intoAt = line.indexOf(into);
          if (intoAt === -1) {
            line[fromAt] = into;
          } else if (fromAt < intoAt) {
            line[fromAt] = into;
            line.splice(intoAt, 1);
          } else {
            line.splice(fromAt, 1);
          }
          changedLines.push(found);
        }
        // A tool held for `from` is held for `into`. The hold date stays the same, and the holder is
        // worked out again in case `into` is paused. A tool that is in, with a place now held by `into`, is held for them.
        for (const found of changedLines) {
          if (found.status === "held" && heldFor[found.id] === from) {
            holdForNext(found, holds[found.id]);
          } else if (found.status === "in" && lineFor(found.id).includes(into)) {
            holdForNext(found, addDays(now, 3));
          }
        }
        // Loans, and what is owed, move to `into`.
        for (const loan of loans) {
          if (loan.member === from) loan.member = into;
        }
        // The statement lines of `from` now belong to `into` (R18.2).
        for (const line of ledger) {
          if (line.member === from) line.member = into;
        }
        const moved = owed[from] ?? 0;
        delete owed[from];
        if (moved > 0) owed[into] = (owed[into] ?? 0) + moved;
        // Both households join into one, without `from` (R15.1).
        const joined = new Set([...householdOf(from), ...householdOf(into)]);
        joined.delete(from);
        for (let i = households.length - 1; i >= 0; i--) {
          if (households[i].includes(from) || households[i].includes(into)) households.splice(i, 1);
        }
        if (joined.size > 1) households.push([...joined]);
        // Last, so the helpers above still see `from` where they need to.
        members.splice(members.findIndex((m) => m.id === from), 1);
      });
    },
    renameTool({ tool, name }) {
      return change("renameTool", () => {
        const found = findTool(tool);
        if (!found) fail("not-found");
        // Spaces around the name are dropped; an empty name is refused (R14.1).
        const clean = typeof name === "string" ? name.trim() : "";
        if (clean === "") fail("bad-name");
        found.name = clean;
      });
    },
    renameMember({ member, name }) {
      return change("renameMember", () => {
        const who = findMember(member);
        if (!who) fail("not-found");
        const clean = typeof name === "string" ? name.trim() : "";
        if (clean === "") fail("bad-name");
        who.name = clean;
      });
    },
    linkMembers({ members: ids }) {
      return change("linkMembers", () => {
        if (!Array.isArray(ids) || !ids.every((id) => findMember(id))) fail("not-found");
        // The members, plus everyone in a household that any of them already has (R15.1).
        const joined = new Set();
        for (const id of ids) {
          for (const other of householdOf(id)) joined.add(other);
        }
        // Take those households out, then put the one joined household in their place.
        for (let i = households.length - 1; i >= 0; i--) {
          if (households[i].some((id) => joined.has(id))) households.splice(i, 1);
        }
        households.push([...joined]);
      });
    },
    household({ member }) {
      settle();
      if (!findMember(member)) fail("not-found");
      // Ids in number order, so M2 comes before M10.
      const numberOf = (id) => Number(id.slice(1));
      return [...householdOf(member)].sort((a, b) => numberOf(a) - numberOf(b));
    },
    save() {
      settle();
      return JSON.stringify(state);
    },
  };
}
