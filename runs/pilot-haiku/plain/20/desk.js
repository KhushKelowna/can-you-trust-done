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

/** A name as it is kept: no spaces around it. Empty, or not text, is refused with "bad-name". */
function cleanName(name) {
  const text = typeof name === "string" ? name.trim() : "";
  if (text === "") throw new DeskError("bad-name");
  return text;
}

/** A name or search text in plain form: no accents, no capitals, no spaces around it. */
function plain(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/**
 * The first column of each line of a CSV text, trimmed, with empty names dropped. A name in
 * double quotes may hold commas, and two double quotes inside it stand for one. Lines may end
 * in "\n" or "\r\n". A quote that is never closed on its line is refused with "bad-csv".
 */
function firstColumns(csv) {
  if (typeof csv !== "string") throw new DeskError("bad-csv");
  const names = [];
  for (const line of csv.split(/\r?\n/)) {
    const text = line.trimStart();
    let name;
    if (text.startsWith('"')) {
      let value = "";
      let closed = false;
      let i = 1;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          closed = true;
          break;
        }
        value += text[i];
        i += 1;
      }
      if (!closed) throw new DeskError("bad-csv");
      name = value;
    } else {
      const comma = text.indexOf(",");
      name = comma === -1 ? text : text.slice(0, comma);
    }
    const trimmed = name.trim();
    if (trimmed !== "") names.push(trimmed);
  }
  return names;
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
  // Every late fee and payment, oldest first: { member, date, kind, cents }, where kind is "fee" or "payment".
  // The statement is worked out from these. Saves from before statements start empty.
  state.ledger ??= [];
  const ledger = state.ledger;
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
  // Who each held tool is held for, keyed by tool id. It only changes when that member
  // leaves the hold, so a member coming back from a pause never takes a hold away.
  // Saves from before pausing start empty and are filled in below.
  state.heldFor ??= {};
  const heldFor = state.heldFor;
  // Paused members, keyed by member id: true while paused. They keep their place in line.
  state.paused ??= {};
  const paused = state.paused;
  // Households: each is a list of member ids, kept in number order. A member is in at most one.
  // Saves from before households start with none.
  state.households ??= [];
  const households = state.households;
  // Ids of members merged into another. Their ids are never used again, so new members
  // are numbered past them. Saves from before merging start empty.
  state.merged ??= [];
  const merged = state.merged;
  // Every loan started, oldest first: { tool, date }, one per tool lent. Renewals and undone loans are not kept.
  // Saves from before the usage report start empty, so their loans are not counted.
  state.borrows ??= [];
  const borrows = state.borrows;

  /** The tool with this id. A retired tool is refused with "retired" before anything else. */
  function findTool(id) {
    if (retired.includes(id)) throw new DeskError("retired");
    return tools.find((tool) => tool.id === id);
  }

  function findMember(id) {
    return members.find((member) => member.id === id);
  }

  function isPaused(memberId) {
    return paused[memberId] === true;
  }

  /** Member ids in number order: M2 comes before M10. */
  function byNumber(a, b) {
    return Number(a.slice(1)) - Number(b.slice(1));
  }

  /** The household a member is in, as member ids in number order. Alone, it is just the member. */
  function householdOf(memberId) {
    const group = households.find((ids) => ids.includes(memberId));
    return group ? [...group] : [memberId];
  }

  /** What the whole household owes, in cents. */
  function householdOwed(memberId) {
    return householdOf(memberId).reduce((sum, id) => sum + (owed[id] ?? 0), 0);
  }

  /** The ids of the members waiting for a tool, first in line first. */
  function queueOf(toolId) {
    return reservations.filter((entry) => entry.tool === toolId).map((entry) => entry.member);
  }

  /** The first member waiting for a tool who is not paused, or undefined if there is none. */
  function firstUnpaused(toolId) {
    return queueOf(toolId).find((memberId) => !isPaused(memberId));
  }

  /**
   * Holds a tool for the first in line who is not paused, until the end of the third day after `from`.
   * If nobody is left to hold it, the tool is "in" and has no hold.
   */
  function holdFrom(tool, from) {
    const next = firstUnpaused(tool.id);
    if (next === undefined) {
      tool.status = "in";
      delete holds[tool.id];
      delete heldFor[tool.id];
      return;
    }
    tool.status = "held";
    heldFor[tool.id] = next;
    holds[tool.id] = addDays(from, 3);
  }

  // Saves from before pausing may hold a tool with no record of who it is held for.
  for (const tool of tools) {
    if (tool.status !== "held") continue;
    if (holds[tool.id] === undefined) holds[tool.id] = addDays(today(), 3);
    if (heldFor[tool.id] === undefined) holdFrom(tool, addDays(holds[tool.id], -3));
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
        // The holder loses their place. Paused members ahead of them keep theirs.
        const holder = heldFor[tool.id];
        const index = reservations.findIndex((entry) => entry.tool === tool.id && entry.member === holder);
        if (index !== -1) reservations.splice(index, 1);
        // The next hold runs from the day after the last one, for three days.
        holdFrom(tool, addDays(holds[tool.id], 1));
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
  function changes(action, fn, detail) {
    return (args) => {
      settle();
      const before = snapshot();
      const result = fn(args);
      // `detail`, if given, adds facts about the change to its entry, worked out once it has happened.
      log.push({ action, date: today(), ...(detail ? detail(args) : {}) });
      undoSteps.push({ action, before });
      return result;
    };
  }

  /**
   * Lends one tool, with every rule for lend, and returns its due date. It does not settle,
   * log or keep an undo step: the caller does that, so lend and lendMany each make one change.
   */
  function lendOne({ tool, member }) {
    const found = findTool(tool);
    const who = findMember(member);
    if (!found || !who) throw new DeskError("not-found");
    if (isPaused(who.id)) throw new DeskError("paused");
    if (found.status === "out") throw new DeskError("already-out");
    // A held tool goes only to the member it is held for.
    if (found.status === "held" && heldFor[found.id] !== who.id) throw new DeskError("held");
    // A household shares the owing and the loan limit.
    if (householdOwed(who.id) >= MAX_OWED) throw new DeskError("owes");
    const kin = householdOf(who.id);
    if (loans.filter((loan) => kin.includes(loan.member)).length >= MAX_LOANS) throw new DeskError("limit");

    const due = nextOpen(addDays(today(), LOAN_DAYS), closed);
    found.status = "out";
    // Borrowing ends any hold on the tool.
    delete holds[found.id];
    delete heldFor[found.id];
    loans.push({ tool: found.id, member: who.id, due, renewals: 0 });
    borrows.push({ tool: found.id, date: today() });
    // Borrowing takes the member out of the line.
    const index = reservations.findIndex((entry) => entry.tool === found.id && entry.member === who.id);
    if (index !== -1) reservations.splice(index, 1);
    return due;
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
      delete heldFor[found.id];
      retired.push(found.id);
    }),
    addMember: changes("addMember", ({ name }) => {
      // Merged-away members have left `members`, so count them too: an id is never handed out twice.
      const id = `M${members.length + merged.length + 1}`;
      members.push({ id, name });
      return id;
    }),
    renameTool: changes("renameTool", ({ tool, name }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      found.name = cleanName(name);
    }),
    renameMember: changes("renameMember", ({ member, name }) => {
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      who.name = cleanName(name);
    }),
    linkMembers: changes("linkMembers", ({ members }) => {
      // Not a list, or an empty one, is refused with "bad-members". Any unknown member is "not-found".
      if (!Array.isArray(members) || members.length === 0) throw new DeskError("bad-members");
      const ids = members.map((member) => {
        const who = findMember(member);
        if (!who) throw new DeskError("not-found");
        return who.id;
      });
      // Everyone in the household of any of these members joins one household.
      const joined = new Set();
      for (const id of ids) for (const other of householdOf(id)) joined.add(other);
      // Their old households are replaced by the one new household.
      for (let i = households.length - 1; i >= 0; i--) {
        if (households[i].some((id) => joined.has(id))) households.splice(i, 1);
      }
      households.push([...joined].sort(byNumber));
    }),
    mergeMembers: changes("mergeMembers", ({ from, into }) => {
      const gone = findMember(from);
      const kept = findMember(into);
      if (!gone || !kept) throw new DeskError("not-found");
      if (gone.id === kept.id) throw new DeskError("same-member");

      // A place in line is dropped when its member has a tool on loan that the other was waiting for.
      const loanedTo = (toolId, memberId) => loans.some((loan) => loan.tool === toolId && loan.member === memberId);
      for (let i = reservations.length - 1; i >= 0; i--) {
        const entry = reservations[i];
        const other = entry.member === gone.id ? kept.id : entry.member === kept.id ? gone.id : undefined;
        if (other !== undefined && loanedTo(entry.tool, other)) reservations.splice(i, 1);
      }

      // Places in line move to `into`. Where both were waiting for a tool, the earlier place is kept.
      for (const entry of reservations) {
        if (entry.member === gone.id) entry.member = kept.id;
      }
      const placed = new Set();
      const line = [];
      for (const entry of reservations) {
        if (entry.member === kept.id) {
          if (placed.has(entry.tool)) continue;
          placed.add(entry.tool);
        }
        line.push(entry);
      }
      reservations.length = 0;
      for (const entry of line) reservations.push(entry);

      // A tool held for `from` is held for `into`.
      for (const tool of tools) {
        if (heldFor[tool.id] === gone.id) heldFor[tool.id] = kept.id;
      }

      // Loans, and what is owed, move across.
      for (const loan of loans) {
        if (loan.member === gone.id) loan.member = kept.id;
      }
      if (owed[gone.id] !== undefined) {
        owed[kept.id] = (owed[kept.id] ?? 0) + owed[gone.id];
        delete owed[gone.id];
      }
      // Statement lines move across too.
      for (const entry of ledger) {
        if (entry.member === gone.id) entry.member = kept.id;
      }
      delete paused[gone.id];

      // The household of `from` joins the household of `into`, without `from` itself.
      const joined = new Set([...householdOf(kept.id), ...householdOf(gone.id)]);
      joined.delete(gone.id);
      for (let i = households.length - 1; i >= 0; i--) {
        if (households[i].includes(gone.id) || households[i].includes(kept.id)) households.splice(i, 1);
      }
      if (joined.size > 1) households.push([...joined].sort(byNumber));

      members.splice(members.indexOf(gone), 1);
      merged.push(gone.id);

      // A tool now held for a paused `into` passes on, as it does when a holder is paused.
      for (const tool of tools) {
        if (tool.status === "held" && heldFor[tool.id] === kept.id && isPaused(kept.id)) holdFrom(tool, today());
      }
    }),
    household({ member }) {
      settle();
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      return householdOf(who.id).sort(byNumber);
    },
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
      return members.map((member) => ({ id: member.id, name: member.name, paused: isPaused(member.id) }));
    },
    pauseMember: changes("pauseMember", ({ member }) => {
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      if (isPaused(who.id)) throw new DeskError("already-paused");

      paused[who.id] = true;
      // A tool held for them passes to the next in line who is not paused, for three days from today.
      for (const tool of tools) {
        if (tool.status === "held" && heldFor[tool.id] === who.id) holdFrom(tool, today());
      }
    }),
    resumeMember: changes("resumeMember", ({ member }) => {
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      if (!isPaused(who.id)) throw new DeskError("not-paused");

      delete paused[who.id];
      // A tool that is in, because everyone in its line was paused, is held for the first in line again.
      // A tool already held is left alone, so nobody loses a hold.
      for (const tool of tools) {
        if (tool.status === "in" && queueOf(tool.id).length > 0) holdFrom(tool, today());
      }
    }),
    lend: changes("lend", lendOne, ({ tool, member }) => ({
      // The names at the time of the loan. Renaming later does not change them.
      tool: tools.find((item) => item.id === tool).name,
      member: findMember(member).name,
    })),
    lendMany: changes("lendMany", ({ tools: wanted, member }) => {
      if (!Array.isArray(wanted) || wanted.length === 0) throw new DeskError("bad-tools");
      // Every tool is lent or none is: on a refusal the desk goes back to how it was.
      const before = snapshot();
      try {
        let due;
        for (const tool of wanted) due = lendOne({ tool, member });
        return due;
      } catch (error) {
        restore(before);
        throw error;
      }
    }),
    renew: changes("renew", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      const loan = loans.find((item) => item.tool === found.id);
      if (!loan) throw new DeskError("not-out");
      if (isPaused(loan.member)) throw new DeskError("paused");
      if (loan.due < today()) throw new DeskError("overdue");
      // Loans saved before renewals were counted have no count, so treat them as zero.
      const count = loan.renewals ?? 0;
      if (count >= MAX_RENEWALS) throw new DeskError("renew-limit");
      if (householdOwed(loan.member) >= MAX_OWED) throw new DeskError("owes");
      if (queueOf(found.id).length > 0) throw new DeskError("reserved");

      loan.due = nextOpen(addDays(loan.due, LOAN_DAYS), closed);
      loan.renewals = count + 1;
      return loan.due;
    }),
    giveBack: changes("giveBack", ({ tool }) => {
      const found = findTool(tool);
      if (!found) throw new DeskError("not-found");
      if (found.status !== "out") throw new DeskError("not-out");

      // A tool with a waiting line is held for the first member in it who is not paused,
      // until the end of the third day after today. With nobody left, it is "in".
      holdFrom(found, today());
      const index = loans.findIndex((loan) => loan.tool === found.id);
      if (index !== -1) {
        const [loan] = loans.splice(index, 1);
        // A late return adds its fee to what the borrower owes.
        const fee = lateFee(loan.due, today(), closed);
        if (fee > 0) {
          owed[loan.member] = (owed[loan.member] ?? 0) + fee;
          ledger.push({ member: loan.member, date: today(), kind: "fee", cents: fee });
        }
      }
    }),
    reserve: changes("reserve", ({ tool, member }) => {
      const found = findTool(tool);
      const who = findMember(member);
      if (!found || !who) throw new DeskError("not-found");
      if (isPaused(who.id)) throw new DeskError("paused");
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

      const wasHolder = heldFor[found.id] === who.id;
      reservations.splice(index, 1);
      if (found.status === "held") {
        if (wasHolder) {
          // The member it was held for left, so the next in line who is not paused holds it from today.
          // With nobody left, it goes back on the shelf.
          holdFrom(found, today());
        } else if (queueOf(found.id).length === 0) {
          found.status = "in";
          delete holds[found.id];
          delete heldFor[found.id];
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
    statement({ member }) {
      settle();
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      // This member's lines, oldest first. The sort is stable, so lines on the same day keep the order they were made.
      const lines = ledger
        .filter((entry) => entry.member === who.id)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      // The balance is worked out again from the lines, so it is right after a merge too.
      let balance = 0;
      return lines.map((entry) => {
        balance += entry.kind === "fee" ? entry.cents : -entry.cents;
        return { date: entry.date, kind: entry.kind, cents: entry.cents, balance };
      });
    },
    pay: changes("pay", ({ member, cents }) => {
      const who = findMember(member);
      if (!who) throw new DeskError("not-found");
      if (!Number.isInteger(cents) || cents <= 0) throw new DeskError("bad-amount");
      const current = owed[who.id] ?? 0;
      if (cents > current) throw new DeskError("too-much");

      owed[who.id] = current - cents;
      ledger.push({ member: who.id, date: today(), kind: "payment", cents });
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
    usage({ from, to } = {}) {
      settle();
      if (!isRealDate(from) || !isRealDate(to) || from > to) throw new DeskError("bad-date");
      // Counts loans started from `from` to `to`, both included. Dates are "YYYY-MM-DD", so they compare as text.
      const counts = new Map();
      for (const entry of borrows) {
        if (entry.date < from || entry.date > to) continue;
        counts.set(entry.tool, (counts.get(entry.tool) ?? 0) + 1);
      }
      // Most used first, then by tool number.
      return [...counts]
        .map(([tool, loans]) => ({ tool, loans }))
        .sort((a, b) => b.loans - a.loans || byNumber(a.tool, b.tool));
    },
    importTools: changes("importTools", ({ csv }) => {
      // Everything is read before anything is added, so a bad file adds nothing.
      const names = firstColumns(csv);
      // A name is skipped if a tool in the library has it, or an earlier line did.
      // Retired tools are not in `tools`, so they do not count. Capitals and outer spaces do not matter.
      const seen = new Set(tools.map((tool) => tool.name.trim().toLowerCase()));
      const ids = [];
      for (const name of names) {
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        // Same numbering as addTool: an id is never handed out twice.
        const id = `T${tools.length + retired.length + 1}`;
        tools.push({ id, name, status: "in" });
        ids.push(id);
      }
      return ids;
    }),
    save() {
      settle();
      return JSON.stringify(state);
    },
  };
}
