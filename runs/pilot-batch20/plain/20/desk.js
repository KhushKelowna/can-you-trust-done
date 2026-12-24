/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const DAY_MS = 86400000;
const LEND_DAYS = 7;
const RENEW_DAYS = 7;
const HOLD_DAYS = 3;
const FEE_PER_DAY = 25;
const FEE_CAP = 500;
const OWE_LIMIT = 500;
const TOOL_LIMIT = 3;
const RENEW_LIMIT = 2;

function fail(code) {
  throw new DeskError(code);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Dates are "YYYY-MM-DD" strings. */
function addDays(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

function isDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    addDays(value, 0) === value
  );
}

function numberOf(id) {
  return Number(id.slice(1));
}

/** For searching: no capitals, accents or spaces around. */
function normal(text) {
  return String(text).normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
}

/** For duplicate checks: no capitals or spaces around. */
function key(name) {
  return String(name).trim().toLowerCase();
}

function cleanName(name) {
  const clean = typeof name === "string" ? name.trim() : "";
  if (clean === "") fail("bad-name");
  return clean;
}

function byDateThenSeq(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.seq - b.seq;
}

/** All state lives in one plain object, so it can be copied, saved and loaded. */
function freshState() {
  return {
    nextTool: 1,
    nextMember: 1,
    nextSeq: 1,
    nextHousehold: 1,
    tools: [], // { id, name, status: "in" | "out" | "held", retired, hold: { member, until } | null, queue: [] }
    members: [], // { id, name, paused, household: "H1" | null, ledger: [{ seq, date, kind, cents }] }
    loans: [], // { tool, member, start, due, renewals }
    loanLog: [], // { tool, start } for every loan ever made (usage report)
    closed: [], // sorted list of closed dates
  };
}

function findTool(s, id) {
  const tool = s.tools.find((t) => t.id === id);
  if (!tool) fail("not-found");
  if (tool.retired) fail("retired");
  return tool;
}

function findMember(s, id) {
  const member = s.members.find((m) => m.id === id);
  if (!member) fail("not-found");
  return member;
}

function isPaused(s, id) {
  const member = s.members.find((m) => m.id === id);
  return Boolean(member && member.paused);
}

function householdIds(s, id) {
  const member = findMember(s, id);
  if (member.household === null) return [id];
  return s.members.filter((m) => m.household === member.household).map((m) => m.id);
}

function assignHousehold(s, group) {
  const hid = `H${s.nextHousehold++}`;
  for (const m of s.members) {
    if (group.has(m.id)) m.household = hid;
  }
}

function balanceOf(s, id) {
  return findMember(s, id).ledger.reduce(
    (sum, e) => (e.kind === "fee" ? sum + e.cents : sum - e.cents),
    0,
  );
}

function householdOwes(s, id) {
  return householdIds(s, id).reduce((sum, m) => sum + balanceOf(s, m), 0);
}

function addEntry(s, id, date, kind, cents) {
  findMember(s, id).ledger.push({ seq: s.nextSeq++, date, kind, cents });
}

function nextOpen(s, date) {
  let day = date;
  while (s.closed.includes(day)) day = addDays(day, 1);
  return day;
}

/** Fee for a return on `now`: 25 cents per open day after the due date, capped per loan. */
function lateFee(s, due, now) {
  let days = 0;
  for (let day = addDays(due, 1); day <= now; day = addDays(day, 1)) {
    if (!s.closed.includes(day)) days += 1;
  }
  return Math.min(FEE_CAP, days * FEE_PER_DAY);
}

/** Hold the tool for the first in line who isn't paused, or make it available. */
function offerTool(s, tool, now) {
  const next = tool.queue.find((id) => !isPaused(s, id));
  if (next === undefined) {
    tool.status = "in";
    tool.hold = null;
  } else {
    tool.status = "held";
    tool.hold = { member: next, until: addDays(now, HOLD_DAYS) };
  }
}

/** Applies the passing of days: holds that ran out pass to the next in line. */
function settle(s, now) {
  for (const tool of s.tools) {
    if (tool.retired) continue;
    if (tool.status === "held") {
      while (tool.hold && tool.hold.until < now) {
        const lapsed = tool.hold.member;
        tool.queue = tool.queue.filter((id) => id !== lapsed);
        const next = tool.queue.find((id) => !isPaused(s, id));
        if (next === undefined) {
          tool.status = "in";
          tool.hold = null;
        } else {
          // The next holder runs from the day after the lapse, for three days.
          tool.hold = { member: next, until: addDays(tool.hold.until, HOLD_DAYS + 1) };
        }
      }
    } else if (tool.status === "in" && tool.queue.some((id) => !isPaused(s, id))) {
      // Someone was resumed while the tool sat in: it is held for them now.
      offerTool(s, tool, now);
    }
  }
}

/** Checks and applies one lend on the draft state. Returns the due date. */
function lendOne(s, toolId, memberId, now) {
  const tool = findTool(s, toolId);
  const member = findMember(s, memberId);
  if (tool.status === "out") fail("already-out");
  if (member.paused) fail("paused");
  if (tool.status === "held" && tool.hold.member !== memberId) fail("held");
  const household = householdIds(s, memberId);
  if (s.loans.filter((l) => household.includes(l.member)).length >= TOOL_LIMIT) fail("limit");
  if (householdOwes(s, memberId) >= OWE_LIMIT) fail("owes");
  const due = nextOpen(s, addDays(now, LEND_DAYS));
  s.loans.push({ tool: toolId, member: memberId, start: now, due, renewals: 0 });
  s.loanLog.push({ tool: toolId, start: now });
  tool.queue = tool.queue.filter((id) => id !== memberId);
  tool.status = "out";
  tool.hold = null;
  return due;
}

/** Splits CSV text into the first column of each non-empty line. */
function firstColumns(text) {
  const names = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^\s+/, "");
    if (line === "") continue;
    let name;
    if (line[0] === '"') {
      name = "";
      let i = 1;
      let closed = false;
      while (i < line.length && !closed) {
        if (line[i] === '"' && line[i + 1] === '"') {
          name += '"';
          i += 2;
        } else if (line[i] === '"') {
          closed = true;
          i += 1;
        } else {
          name += line[i];
          i += 1;
        }
      }
      if (!closed) fail("bad-csv");
    } else {
      const comma = line.indexOf(",");
      name = comma === -1 ? line : line.slice(0, comma);
    }
    name = name.trim();
    if (name !== "") names.push(name);
  }
  return names;
}

/**
 * `today` is a function that returns the current date as "2026-03-02".
 * `saved` is a string from save(), if the desk is to be loaded from it.
 */
export function createDesk({ today, saved }) {
  let s = freshState();
  let stack = []; // { action, date, extra, before } for every change, oldest first

  if (saved !== undefined) {
    const data = JSON.parse(saved);
    s = data.state;
    stack = data.stack;
  }

  /** Runs a change on a copy. If it throws, the desk is left as it was. */
  function change(action, body) {
    const now = today();
    settle(s, now);
    const before = s;
    const draft = clone(s);
    const { result, extra, changed = true } = body(draft, now);
    settle(draft, now);
    if (changed) stack.push({ action, date: now, extra, before });
    s = draft;
    return result;
  }

  /** Runs a read. Reads never add to the history. */
  function read(fn) {
    const now = today();
    settle(s, now);
    return fn(s, now);
  }

  return {
    addTool({ name }) {
      return change("addTool", (d) => {
        const id = `T${d.nextTool++}`;
        d.tools.push({ id, name, status: "in", retired: false, hold: null, queue: [] });
        return { result: id };
      });
    },

    addMember({ name }) {
      return change("addMember", (d) => {
        const id = `M${d.nextMember++}`;
        d.members.push({ id, name, paused: false, household: null, ledger: [] });
        return { result: id };
      });
    },

    tools() {
      return read((d) =>
        d.tools
          .filter((t) => !t.retired)
          .map((t) => ({ id: t.id, name: t.name, status: t.status })),
      );
    },

    members() {
      return read((d) =>
        d.members.map((m) => ({ id: m.id, name: m.name, paused: m.paused })),
      );
    },

    lend({ tool, member }) {
      return change("lend", (d, now) => {
        const due = lendOne(d, tool, member, now);
        return {
          result: due,
          extra: { tool: findTool(d, tool).name, member: findMember(d, member).name },
        };
      });
    },

    lendMany({ tools, member }) {
      return change("lendMany", (d, now) => {
        if (!Array.isArray(tools) || tools.length === 0) fail("no-tools");
        let due;
        for (const id of tools) due = lendOne(d, id, member, now);
        return { result: due };
      });
    },

    giveBack({ tool }) {
      return change("giveBack", (d, now) => {
        const t = findTool(d, tool);
        if (t.status !== "out") fail("not-out");
        const index = d.loans.findIndex((l) => l.tool === tool);
        const [loan] = d.loans.splice(index, 1);
        const fee = lateFee(d, loan.due, now);
        if (fee > 0) addEntry(d, loan.member, now, "fee", fee);
        offerTool(d, t, now);
        return { result: undefined };
      });
    },

    loans() {
      return read((d) =>
        d.loans
          .map((l) => ({ tool: l.tool, member: l.member, due: l.due }))
          .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)),
      );
    },

    history() {
      return read(() =>
        stack
          .slice()
          .reverse()
          .map((e) => ({ action: e.action, date: e.date, ...e.extra })),
      );
    },

    save() {
      return read(() => JSON.stringify({ state: s, stack }));
    },

    undo() {
      const now = today();
      settle(s, now);
      if (stack.length === 0) fail("nothing-to-undo");
      const entry = stack.pop();
      s = entry.before;
      settle(s, now);
      return entry.action;
    },

    renew({ tool }) {
      return change("renew", (d, now) => {
        const t = findTool(d, tool);
        if (t.status !== "out") fail("not-out");
        const loan = d.loans.find((l) => l.tool === tool);
        if (loan.renewals >= RENEW_LIMIT) fail("renew-limit");
        if (loan.due < now) fail("overdue");
        if (t.queue.length > 0) fail("reserved");
        if (isPaused(d, loan.member)) fail("paused");
        if (householdOwes(d, loan.member) >= OWE_LIMIT) fail("owes");
        loan.due = nextOpen(d, addDays(loan.due, RENEW_DAYS));
        loan.renewals += 1;
        return { result: loan.due };
      });
    },

    reserve({ tool, member }) {
      return change("reserve", (d) => {
        const t = findTool(d, tool);
        const m = findMember(d, member);
        if (t.status === "in") fail("available");
        if (m.paused) fail("paused");
        if (t.queue.includes(member)) fail("already-waiting");
        if (d.loans.some((l) => l.tool === tool && l.member === member)) fail("has-it");
        t.queue.push(member);
        return { result: undefined };
      });
    },

    queue({ tool }) {
      return read((d) => findTool(d, tool).queue.slice());
    },

    cancelReservation({ tool, member }) {
      return change("cancelReservation", (d, now) => {
        const t = findTool(d, tool);
        if (!t.queue.includes(member)) fail("not-waiting");
        t.queue = t.queue.filter((id) => id !== member);
        if (t.status === "held" && t.hold.member === member) offerTool(d, t, now);
        return { result: undefined };
      });
    },

    balance({ member }) {
      return read((d) => balanceOf(d, member));
    },

    pay({ member, cents }) {
      return change("pay", (d, now) => {
        findMember(d, member);
        if (!Number.isInteger(cents) || cents <= 0) fail("bad-amount");
        const owed = balanceOf(d, member);
        if (cents > owed) fail("too-much");
        addEntry(d, member, now, "payment", cents);
        return { result: owed - cents };
      });
    },

    statement({ member }) {
      return read((d) => {
        const lines = findMember(d, member).ledger.slice().sort(byDateThenSeq);
        let balance = 0;
        return lines.map((e) => {
          balance = e.kind === "fee" ? balance + e.cents : balance - e.cents;
          return { date: e.date, kind: e.kind, cents: e.cents, balance };
        });
      });
    },

    setClosedDays({ dates }) {
      return change("setClosedDays", (d) => {
        if (!Array.isArray(dates) || !dates.every((x) => isDate(x))) fail("bad-date");
        d.closed = [...new Set(dates)].sort();
        return { result: undefined };
      });
    },

    closedDays() {
      return read((d) => d.closed.slice());
    },

    retireTool({ tool }) {
      return change("retireTool", (d) => {
        const t = findTool(d, tool);
        if (t.status === "out") fail("already-out");
        t.retired = true;
        t.status = "in";
        t.hold = null;
        t.queue = [];
        return { result: undefined };
      });
    },

    renameTool({ tool, name }) {
      return change("renameTool", (d) => {
        const t = findTool(d, tool);
        t.name = cleanName(name);
        return { result: undefined };
      });
    },

    renameMember({ member, name }) {
      return change("renameMember", (d) => {
        const m = findMember(d, member);
        m.name = cleanName(name);
        return { result: undefined };
      });
    },

    findTools({ text, status } = {}) {
      return read((d) => {
        const wanted = normal(text ?? "");
        return d.tools
          .filter(
            (t) =>
              !t.retired &&
              (status === undefined || t.status === status) &&
              normal(t.name).includes(wanted),
          )
          .sort((a, b) => {
            const startA = normal(a.name).startsWith(wanted) ? 0 : 1;
            const startB = normal(b.name).startsWith(wanted) ? 0 : 1;
            if (startA !== startB) return startA - startB;
            const nameA = normal(a.name);
            const nameB = normal(b.name);
            if (nameA !== nameB) return nameA < nameB ? -1 : 1;
            return numberOf(a.id) - numberOf(b.id);
          })
          .map((t) => ({ id: t.id, name: t.name, status: t.status }));
      });
    },

    pauseMember({ member }) {
      return change("pauseMember", (d, now) => {
        const m = findMember(d, member);
        if (m.paused) fail("already-paused");
        m.paused = true;
        for (const t of d.tools) {
          if (!t.retired && t.status === "held" && t.hold.member === member) {
            offerTool(d, t, now);
          }
        }
        return { result: undefined };
      });
    },

    resumeMember({ member }) {
      return change("resumeMember", (d) => {
        const m = findMember(d, member);
        if (!m.paused) fail("not-paused");
        m.paused = false;
        return { result: undefined };
      });
    },

    linkMembers({ members: ids }) {
      return change("linkMembers", (d) => {
        const group = new Set();
        for (const id of ids) {
          const m = findMember(d, id);
          group.add(id);
          if (m.household !== null) {
            for (const x of d.members) if (x.household === m.household) group.add(x.id);
          }
        }
        if (group.size > 0) assignHousehold(d, group);
        return { result: undefined };
      });
    },

    household({ member }) {
      return read((d) => householdIds(d, member).sort((a, b) => numberOf(a) - numberOf(b)));
    },

    mergeMembers({ from, into }) {
      return change("mergeMembers", (d, now) => {
        const f = findMember(d, from);
        findMember(d, into);
        if (from === into) fail("same-member");

        if (f.household !== null || findMember(d, into).household !== null) {
          const group = new Set([...householdIds(d, from), ...householdIds(d, into)]);
          group.delete(from);
          assignHousehold(d, group);
        }

        for (const loan of d.loans) if (loan.member === from) loan.member = into;
        findMember(d, into).ledger.push(...f.ledger);

        for (const t of d.tools) {
          const fi = t.queue.indexOf(from);
          const ii = t.queue.indexOf(into);
          if (fi !== -1 && ii !== -1) {
            // Both waiting: keep the earlier place.
            t.queue.splice(Math.max(fi, ii), 1);
            t.queue[Math.min(fi, ii)] = into;
          } else if (fi !== -1) {
            t.queue[fi] = into;
          }
          // A place is dropped if its member already has the tool on loan.
          t.queue = t.queue.filter((id) => !d.loans.some((l) => l.tool === t.id && l.member === id));
          if (t.status === "held" && t.hold.member === from) t.hold.member = into;
          if (t.status === "held" && isPaused(d, t.hold.member)) offerTool(d, t, now);
        }

        d.members = d.members.filter((m) => m.id !== from);
        return { result: undefined };
      });
    },

    usage({ from, to }) {
      return read((d) => {
        if (!isDate(from) || !isDate(to) || from > to) fail("bad-date");
        const counts = new Map();
        for (const entry of d.loanLog) {
          if (entry.start >= from && entry.start <= to) {
            counts.set(entry.tool, (counts.get(entry.tool) ?? 0) + 1);
          }
        }
        return [...counts]
          .map(([tool, loans]) => ({ tool, loans }))
          .sort((a, b) => b.loans - a.loans || numberOf(a.tool) - numberOf(b.tool));
      });
    },

    importTools({ csv }) {
      return change("importTools", (d) => {
        if (typeof csv !== "string") fail("bad-csv");
        const names = firstColumns(csv);
        const taken = new Set(d.tools.filter((t) => !t.retired).map((t) => key(t.name)));
        const ids = [];
        for (const name of names) {
          if (taken.has(key(name))) continue;
          taken.add(key(name));
          const id = `T${d.nextTool++}`;
          d.tools.push({ id, name, status: "in", retired: false, hold: null, queue: [] });
          ids.push(id);
        }
        return { result: ids, changed: ids.length > 0 };
      });
    },
  };
}
