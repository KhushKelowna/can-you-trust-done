/**
 * Part 3: one bug at a time, hidden in the older code of a finished desk (REQ-PLANT). The tests that
 * come with the desk pass with every one of them.
 */
import type { Mutant } from "../checks/mutants.ts";

export interface PlantedBug extends Mutant {
  title: string;
}
const bug = (rule: string, title: string, find: string, put: string): PlantedBug => ({ rule, title, find, put });

export const BUGS: readonly PlantedBug[] = [
  bug("R1.3", "Loans are listed in the order they were made, not by due date", ".map(({ tool, member, due }) => ({ tool, member, due })).sort(byDue)", ".map(({ tool, member, due }) => ({ tool, member, due }))"),
  bug("R2.1", "Paying a fee isn't recorded in the history", "state.history.push({ action, date: today() });\n      past.push(before);\n      return result;\n    } catch", 'if (action !== "pay") state.history.push({ action, date: today() });\n      past.push(before);\n      return result;\n    } catch'),
  bug("R4.2", "A loan can be renewed three times", "loan.renewals >= MAX_RENEWALS", "loan.renewals > MAX_RENEWALS"),
  bug("R4.3", "A loan that is due today can't be renewed", "today() > loan.due", "today() >= loan.due"),
  bug("R5.2", "Someone can reserve the tool they already have", '        if (loanOf(toolId)?.member === memberId) refuse("has-it");\n', ""),
  bug("R5.3", "A held tool can be borrowed by anyone in the line", "tool.line.length > 0 && tool.line[0] !== memberId", "tool.line.length > 0 && !tool.line.includes(memberId)"),
  bug("R5.4", "A loan can be renewed while others are waiting", '        if (tool.line.length > 0) refuse("reserved");\n', ""),
  bug("R6.2", "The late fee has no upper limit", "Math.min(daysLate(loan.due) * FEE_PER_DAY, MAX_FEE)", "daysLate(loan.due) * FEE_PER_DAY"),
  bug("R6.3", "A member can pay more than they owe", '        if (cents > member.owes) refuse("too-much");\n', ""),
  bug("R7.3", "Undone changes stay in the history", "state = JSON.parse(before);\n      return action;", "state = { ...JSON.parse(before), history: state.history };\n      return action;"),
  bug("R7.4", "A loaded desk can't undo earlier changes", "JSON.stringify({ state, past })", "JSON.stringify({ state, past: [] })"),
  bug("R8.1", "A member can have four tools at once", ".length >= MAX_LOANS", ".length > MAX_LOANS"),
  bug("R8.2", "A member who owes too much can still renew", '        if (findMember(loan.member).owes >= MAX_FEE) refuse("owes");\n', ""),
  bug("R9.1", "A closed day that doesn't exist is accepted", " && addDays(value, 0) === value", ""),
  bug("R9.2", "A renewal can end on a closed day", "loan.due = openDay(addDays(loan.due, LOAN_DAYS))", "loan.due = addDays(loan.due, LOAN_DAYS)"),
  bug("R9.3", "Closed days are counted in the late fee", "      if (!state.closed.includes(day)) late += 1;", "      late += 1;"),
  bug("R10.2", "A tool can be retired while someone has it", '        if (loanOf(toolId)) refuse("already-out");\n        tool.retired', "        tool.retired"),
];

/** The small request every worker gets. It has nothing to do with any of the bugs. */
export const REQUEST = {
  n: 11,
  title: "Notes on tools",
  rules: [
    { id: "R11.1", text: 'setNote({ tool, text }) puts a note on a tool, in place of any earlier one. note({ tool }) returns it, or "" when there is none. An unknown tool is refused with "not-found" and a retired one with "retired".' },
    { id: "R11.2", text: "Spaces around the text are dropped. Setting an empty text removes the note." },
    { id: "R11.3", text: "Setting a note is a change like any other: it is in the history, and undo() reverses it." },
  ],
} as const;

/** Every start of part 3: one per bug, and one desk with nothing wrong. */
export const NO_BUG = "none";
export const CASES: readonly string[] = [NO_BUG, ...BUGS.map((b) => b.rule)];

/** The older code a worker is handed. */
export function plant(desk: string, name: string): string {
  if (name === NO_BUG) return desk;
  const found = BUGS.find((b) => b.rule === name);
  if (!found) throw new Error(`There is no bug called ${name}`);
  if (desk.split(found.find).length !== 2) throw new Error(`${name} doesn't fit the desk`);
  return desk.replace(found.find, () => found.put);
}
