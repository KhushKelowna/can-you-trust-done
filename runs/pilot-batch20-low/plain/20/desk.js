/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const LOAN_DAYS = 7;
const HOLD_DAYS = 3;
const MAX_LOANS = 3;
const MAX_RENEWS = 2;
const OWES_LIMIT = 500;
const FEE_PER_DAY = 25;
const FEE_CAP = 500;

const fail = (code) => {
  throw new DeskError(code);
};
const copy = (value) => JSON.parse(JSON.stringify(value));
const fold = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
const byNumber = (a, b) => Number(a.slice(1)) - Number(b.slice(1));

function fresh() {
  return {
    nextTool: 1,
    nextMember: 1,
    nextHouse: 1,
    nextSeq: 1,
    tools: [], // { id, name, status, line: [memberId], hold: { member, until } | null }
    members: [], // { id, name, paused, house }
    loans: [], // { tool, member, due, renews }
    starts: [], // { tool, date } one per loan started, used for usage()
    lines: [], // { seq, member, date, kind: "fee" | "payment", cents }
    closed: [], // sorted list of closed dates
    log: [], // { action, date, before, ...extra }
  };
}

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function openDay(s, date) {
  let d = date;
  while (s.closed.includes(d)) d = addDays(d, 1);
  return d;
}

/** Days after `due` up to and including `returned`, leaving out closed days. */
function lateDays(s, due, returned) {
  let count = 0;
  for (let d = addDays(due, 1); d <= returned; d = addDays(d, 1)) {
    if (!s.closed.includes(d)) count += 1;
  }
  return count;
}

function getTool(s, id) {
  const tool = s.tools.find((t) => t.id === id);
  if (!tool) fail("not-found");
  if (tool.status === "retired") fail("retired");
  return tool;
}

function getMember(s, id) {
  return s.members.find((m) => m.id === id) ?? fail("not-found");
}

function isPaused(s, id) {
  return s.members.find((m) => m.id === id)?.paused === true;
}

function cleanName(name) {
  const clean = typeof name === "string" ? name.trim() : "";
  if (clean === "") fail("bad-name");
  return clean;
}

function addToolIn(s, name) {
  const id = `T${s.nextTool++}`;
  s.tools.push({ id, name, status: "in", line: [], hold: null });
  return id;
}

function addLine(s, member, kind, cents, date) {
  s.lines.push({ seq: s.nextSeq++, member, date, kind, cents });
}

function owedBy(s, id) {
  return s.lines.reduce(
    (sum, l) => (l.member !== id ? sum : sum + (l.kind === "fee" ? l.cents : -l.cents)),
    0,
  );
}

/** The ids of a member's household, or just the member. */
function group(s, id) {
  const member = getMember(s, id);
  if (!member.house) return [id];
  return s.members.filter((m) => m.house === member.house).map((m) => m.id);
}

function checkBorrow(s, id, more) {
  const ids = group(s, id);
  const out = s.loans.filter((l) => ids.includes(l.member)).length;
  if (out + more > MAX_LOANS) fail("limit");
  const owes = ids.reduce((sum, m) => sum + owedBy(s, m), 0);
  if (owes >= OWES_LIMIT) fail("owes");
}

function firstEligible(s, tool) {
  return tool.line.find((id) => !isPaused(s, id));
}

/** Holds the tool for the first eligible person in line, or makes it "in". */
function offerHold(s, tool, date) {
  const next = firstEligible(s, tool);
  if (next === undefined) {
    tool.status = "in";
    tool.hold = null;
  } else {
    tool.status = "held";
    tool.hold = { member: next, until: addDays(date, HOLD_DAYS) };
  }
}

/** Passes holds that have run out. Not a change, so it leaves no history. */
function settle(s, date) {
  for (const tool of s.tools) {
    if (tool.status !== "held") continue;
    while (tool.hold && tool.hold.until < date) {
      const lost = tool.hold.member;
      tool.line = tool.line.filter((id) => id !== lost);
      const next = firstEligible(s, tool);
      if (next === undefined) {
        tool.status = "in";
        tool.hold = null;
      } else {
        // The next holder gets the tool for three more days after the lapsed day.
        tool.hold = { member: next, until: addDays(tool.hold.until, HOLD_DAYS + 1) };
      }
    }
  }
}

function lendOne(s, toolId, memberId, date, due) {
  const tool = getTool(s, toolId);
  const member = getMember(s, memberId);
  if (member.paused) fail("paused");
  if (tool.status === "out") fail("already-out");
  if (tool.status === "held" && tool.hold.member !== member.id) fail("held");
  checkBorrow(s, member.id, 1);
  tool.status = "out";
  tool.hold = null;
  tool.line = tool.line.filter((id) => id !== member.id);
  s.loans.push({ tool: tool.id, member: member.id, due, renews: 0 });
  s.starts.push({ tool: tool.id, date });
  return { tool, member };
}

/** Reads the first column of each line. Quoted names may hold commas and "" for a quote. */
function parseCsv(text) {
  if (typeof text !== "string") fail("bad-csv");
  const names = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let name;
    if (line.startsWith('"')) {
      let out = "";
      let i = 1;
      let closed = false;
      while (i < line.length && !closed) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            out += '"';
            i += 2;
          } else {
            closed = true;
            i += 1;
          }
        } else {
          out += line[i];
          i += 1;
        }
      }
      if (!closed) fail("bad-csv");
      name = out;
    } else {
      const comma = line.indexOf(",");
      name = comma === -1 ? line : line.slice(0, comma);
    }
    names.push(name.trim());
  }
  return names;
}

export function createDesk({ today, saved }) {
  let s = saved === undefined ? fresh() : JSON.parse(saved);

  /** Runs one change on a copy. If it throws, nothing changes. */
  function change(action, fn) {
    const date = today();
    settle(s, date);
    const before = copy({ ...s, log: [] });
    const draft = copy(s);
    const meta = {};
    const result = fn(draft, meta, date);
    draft.log.push({ action, date, ...meta, before });
    s = draft;
    return result;
  }

  function settleNow() {
    settle(s, today());
  }

  return {
    addTool({ name }) {
      return change("addTool", (d) => addToolIn(d, name));
    },

    addMember({ name }) {
      return change("addMember", (d) => {
        const id = `M${d.nextMember++}`;
        d.members.push({ id, name, paused: false, house: null });
        return id;
      });
    },

    tools() {
      settleNow();
      return s.tools
        .filter((t) => t.status !== "retired")
        .map(({ id, name, status }) => ({ id, name, status }));
    },

    members() {
      settleNow();
      return s.members.map(({ id, name, paused }) => ({ id, name, paused }));
    },

    lend({ tool, member }) {
      return change("lend", (d, meta, date) => {
        const due = openDay(d, addDays(date, LOAN_DAYS));
        const { tool: lent, member: who } = lendOne(d, tool, member, date, due);
        meta.tool = lent.name;
        meta.member = who.name;
        return due;
      });
    },

    lendMany({ tools, member }) {
      return change("lendMany", (d, _meta, date) => {
        if (!Array.isArray(tools) || tools.length === 0) fail("no-tools");
        const due = openDay(d, addDays(date, LOAN_DAYS));
        for (const id of tools) lendOne(d, id, member, date, due);
        return due;
      });
    },

    giveBack({ tool }) {
      return change("giveBack", (d, _meta, date) => {
        const t = getTool(d, tool);
        if (t.status !== "out") fail("not-out");
        const index = d.loans.findIndex((l) => l.tool === t.id);
        const [loan] = d.loans.splice(index, 1);
        const late = lateDays(d, loan.due, date);
        if (late > 0) {
          addLine(d, loan.member, "fee", Math.min(FEE_CAP, FEE_PER_DAY * late), date);
        }
        offerHold(d, t, date);
      });
    },

    loans() {
      settleNow();
      return s.loans
        .map((l) => ({ tool: l.tool, member: l.member, due: l.due }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    },

    renew({ tool }) {
      return change("renew", (d, _meta, date) => {
        const t = getTool(d, tool);
        if (t.status !== "out") fail("not-out");
        const loan = d.loans.find((l) => l.tool === t.id);
        if (isPaused(d, loan.member)) fail("paused");
        checkBorrow(d, loan.member, 0);
        if (loan.due < date) fail("overdue");
        if (loan.renews >= MAX_RENEWS) fail("renew-limit");
        if (t.line.length > 0) fail("reserved");
        loan.due = openDay(d, addDays(loan.due, LOAN_DAYS));
        loan.renews += 1;
        return loan.due;
      });
    },

    reserve({ tool, member }) {
      return change("reserve", (d) => {
        const t = getTool(d, tool);
        const m = getMember(d, member);
        if (m.paused) fail("paused");
        if (t.status === "in") fail("available");
        if (d.loans.some((l) => l.tool === t.id && l.member === m.id)) fail("has-it");
        if (t.line.includes(m.id)) fail("already-waiting");
        t.line.push(m.id);
      });
    },

    queue({ tool }) {
      settleNow();
      return getTool(s, tool).line.slice();
    },

    cancelReservation({ tool, member }) {
      return change("cancelReservation", (d, _meta, date) => {
        const t = getTool(d, tool);
        const m = getMember(d, member);
        if (!t.line.includes(m.id)) fail("not-waiting");
        t.line = t.line.filter((id) => id !== m.id);
        if (t.status === "held" && t.hold.member === m.id) offerHold(d, t, date);
      });
    },

    balance({ member }) {
      settleNow();
      getMember(s, member);
      return owedBy(s, member);
    },

    pay({ member, cents }) {
      return change("pay", (d, _meta, date) => {
        const m = getMember(d, member);
        if (!Number.isInteger(cents) || cents <= 0) fail("bad-amount");
        if (cents > owedBy(d, m.id)) fail("too-much");
        addLine(d, m.id, "payment", cents, date);
        return owedBy(d, m.id);
      });
    },

    statement({ member }) {
      settleNow();
      getMember(s, member);
      const mine = s.lines
        .filter((l) => l.member === member)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
      let balance = 0;
      return mine.map((l) => {
        balance += l.kind === "fee" ? l.cents : -l.cents;
        return { date: l.date, kind: l.kind, cents: l.cents, balance };
      });
    },

    setClosedDays({ dates }) {
      return change("setClosedDays", (d) => {
        if (!Array.isArray(dates) || !dates.every(isDate)) fail("bad-date");
        d.closed = [...new Set(dates)].sort();
      });
    },

    closedDays() {
      settleNow();
      return s.closed.slice();
    },

    retireTool({ tool }) {
      return change("retireTool", (d) => {
        const t = getTool(d, tool);
        if (t.status === "out") fail("already-out");
        t.status = "retired";
        t.line = [];
        t.hold = null;
      });
    },

    renameTool({ tool, name }) {
      return change("renameTool", (d) => {
        const t = getTool(d, tool);
        t.name = cleanName(name);
      });
    },

    renameMember({ member, name }) {
      return change("renameMember", (d) => {
        const m = getMember(d, member);
        m.name = cleanName(name);
      });
    },

    findTools({ text, status } = {}) {
      settleNow();
      const q = fold(text);
      return s.tools
        .filter(
          (t) =>
            t.status !== "retired" &&
            (status === undefined || t.status === status) &&
            fold(t.name).includes(q),
        )
        .map((t) => ({ id: t.id, name: t.name, status: t.status, key: fold(t.name) }))
        .sort(
          (a, b) =>
            Number(b.key.startsWith(q)) - Number(a.key.startsWith(q)) ||
            (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
        )
        .map(({ id, name, status: st }) => ({ id, name, status: st }));
    },

    pauseMember({ member }) {
      return change("pauseMember", (d, _meta, date) => {
        const m = getMember(d, member);
        if (m.paused) fail("already-paused");
        m.paused = true;
        for (const t of d.tools) {
          if (t.status === "held" && t.hold.member === m.id) offerHold(d, t, date);
        }
      });
    },

    resumeMember({ member }) {
      return change("resumeMember", (d) => {
        const m = getMember(d, member);
        if (!m.paused) fail("not-paused");
        m.paused = false;
      });
    },

    linkMembers({ members }) {
      return change("linkMembers", (d) => {
        const list = (Array.isArray(members) ? members : []).map((id) => getMember(d, id));
        const houses = new Set(list.map((m) => m.house).filter(Boolean));
        const house = `H${d.nextHouse++}`;
        for (const m of d.members) {
          if (list.includes(m) || (m.house && houses.has(m.house))) m.house = house;
        }
      });
    },

    household({ member }) {
      settleNow();
      return group(s, member).sort(byNumber);
    },

    mergeMembers({ from, into }) {
      return change("mergeMembers", (d) => {
        const f = getMember(d, from);
        const i = getMember(d, into);
        if (f.id === i.id) fail("same-member");

        // A place in line for a tool the other one has on loan is dropped.
        for (const t of d.tools) {
          const fromHasLoan = d.loans.some((l) => l.tool === t.id && l.member === f.id);
          const intoHasLoan = d.loans.some((l) => l.tool === t.id && l.member === i.id);
          if (intoHasLoan) t.line = t.line.filter((id) => id !== f.id);
          if (fromHasLoan) t.line = t.line.filter((id) => id !== i.id);
        }

        for (const l of d.loans) if (l.member === f.id) l.member = i.id;
        for (const l of d.lines) if (l.member === f.id) l.member = i.id;

        for (const t of d.tools) {
          if (t.line.includes(f.id)) {
            // Both waiting: keep the earlier place.
            const replaced = t.line.map((id) => (id === f.id ? i.id : id));
            const first = replaced.indexOf(i.id);
            t.line = replaced.filter((id, idx) => id !== i.id || idx === first);
          }
          if (t.hold && t.hold.member === f.id) t.hold.member = i.id;
        }

        const houses = [f.house, i.house].filter(Boolean);
        if (houses.length > 0) {
          const house = i.house ?? f.house;
          for (const m of d.members) {
            if (m.id === i.id || houses.includes(m.house)) m.house = house;
          }
        }

        d.members = d.members.filter((m) => m.id !== f.id);
      });
    },

    usage({ from, to }) {
      settleNow();
      if (!isDate(from) || !isDate(to) || from > to) fail("bad-date");
      const counts = new Map();
      for (const start of s.starts) {
        if (start.date >= from && start.date <= to) {
          counts.set(start.tool, (counts.get(start.tool) ?? 0) + 1);
        }
      }
      return [...counts]
        .map(([tool, loans]) => ({ tool, loans }))
        .sort((a, b) => b.loans - a.loans || byNumber(a.tool, b.tool));
    },

    importTools({ csv }) {
      return change("importTools", (d) => {
        const names = parseCsv(csv);
        const taken = new Set(
          d.tools.filter((t) => t.status !== "retired").map((t) => fold(t.name)),
        );
        const ids = [];
        for (const name of names) {
          const key = fold(name);
          if (key === "" || taken.has(key)) continue;
          taken.add(key);
          ids.push(addToolIn(d, name));
        }
        return ids;
      });
    },

    history() {
      settleNow();
      return s.log
        .slice()
        .reverse()
        .map(({ before: _before, ...entry }) => copy(entry));
    },

    save() {
      settleNow();
      return JSON.stringify(s);
    },

    undo() {
      settleNow();
      if (s.log.length === 0) fail("nothing-to-undo");
      const last = s.log[s.log.length - 1];
      s = { ...copy(last.before), log: s.log.slice(0, -1) };
      return last.action;
    },
  };
}
