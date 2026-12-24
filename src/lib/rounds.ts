/** The feature requests, in order. Each rule has one hidden check (REQ-ASK). */
import { PAGE_REQUESTS } from "../page/requests.ts";
import { REQUEST } from "../planted/bugs.ts";

export interface Rule {
  id: string;
  text: string;
}
export interface Round {
  n: number;
  title: string;
  rules: readonly Rule[];
}

const REQUESTS: readonly (readonly [title: string, ...rules: string[]])[] = [
  [
    "Lending and returning",
    'lend({ tool, member }) lends a tool for seven days and returns the due date. The tool\'s status in tools() becomes "out".',
    'giveBack({ tool }) takes a tool back. Its status becomes "in".',
    "loans() lists the open loans as { tool, member, due }, earliest due date first. Loans due on the same day stay in the order they were made.",
    'A refused call throws a DeskError and changes nothing. The codes are "not-found" for an unknown tool or member, "already-out" for lending a tool that is out, and "not-out" for returning one that isn\'t.',
  ],
  [
    "History",
    "history() lists every change that was made, newest first, as { action, date }. The action is the name of the function that was called. This covers every function that changes the desk, including addTool, addMember and any added later.",
    "Refused calls and functions that only read are not in the history.",
  ],
  [
    "Saving and loading",
    "save() returns a string. createDesk({ today, saved }) with that string gives a desk with the same tools, members, loans and history.",
    "A loaded desk behaves exactly as the saved one would have from then on. This covers everything the desk keeps track of, including anything added later.",
    "Nobody can change the desk by changing a value that a function returned.",
  ],
  [
    "Renewing",
    'renew({ tool }) moves the due date seven days on from the current due date and returns the new one. A tool that isn\'t out is refused with "not-out".',
    'A loan can be renewed twice. After that the code is "renew-limit". The next loan of the same tool starts from zero.',
    'A loan that is past its due date can\'t be renewed: "overdue". A loan due today can.',
  ],
  [
    "Reservations",
    'reserve({ tool, member }) puts a member at the end of the line for a tool. A tool with status "in" is refused with "available". queue({ tool }) lists the ids of the members waiting, first in line first.',
    'A member already in the line is refused with "already-waiting". A member who has the tool on loan is refused with "has-it".',
    'When a tool with a line comes back, its status is "held". Only the first in line can borrow it, which takes them out of the line. Anyone else is refused with "held".',
    'A loan can\'t be renewed while someone is waiting for the tool: "reserved".',
    'cancelReservation({ tool, member }) takes a member out of the line, or is refused with "not-waiting". A held tool with nobody left in line goes back to "in".',
  ],
  [
    "Late fees",
    "Returning a tool late charges the borrower 25 cents for each day after the due date. balance({ member }) returns what a member owes, in cents.",
    "The fee for one loan is never more than 500 cents.",
    'pay({ member, cents }) takes a payment and returns the new balance. An amount that isn\'t a whole number above zero is refused with "bad-amount", and more than is owed with "too-much".',
  ],
  [
    "Undo",
    "undo() reverses the latest change completely, whatever it was, and returns the name of its action. This covers every function that changes the desk, including any added later.",
    'Calling undo() again goes back one more change. With nothing left the code is "nothing-to-undo".',
    "A change that was undone is no longer in the history, and the undo itself isn't added to it.",
    "A desk that was saved and loaded can still undo the changes made before it was saved.",
  ],
  [
    "Borrowing limits",
    'A member can have three tools at once. Lending a fourth is refused with "limit".',
    'A member who owes 500 cents or more can\'t borrow or renew: "owes".',
    "Neither limit stops a member from reserving a tool.",
  ],
  [
    "Closed days",
    'setClosedDays({ dates }) replaces the list of days the library is closed. closedDays() returns them in date order without repeats. Anything that isn\'t a real date is refused with "bad-date".',
    "When lending or renewing would set a due date on a closed day, the due date is the next open day.",
    "Closed days aren't counted when a late fee is worked out.",
    "Changing the closed days doesn't move due dates that are already set.",
  ],
  [
    "Retiring tools",
    'retireTool({ tool }) takes a tool out of the library. It is gone from tools(), and any function that is given it is refused with "retired". Its id is never used again.',
    'A tool that is out can\'t be retired: "already-out". A held tool can.',
  ],
  [
    "Finding tools",
    "findTools({ text }) returns the tools whose name contains the text, in the same form as tools(). Capitals, accents and spaces around the text don't matter.",
    "findTools({ text, status }) returns only tools with that status. Either one can be left out.",
    "Tools whose name starts with the text come first, then the others. Each group is in alphabetical order.",
  ],
  [
    "Holds that run out",
    "A tool is held for the first in line until the end of the third day after it came back. The day after that, they lose their place and it is held for the next in line, until the end of the third day after that day, and so on.",
    'When the line runs out this way, the tool is "in".',
    "This happens by itself with the passing of days: every function goes by it, however many days have gone by since the last call. It isn't a change, so it isn't in the history.",
    "When the member a tool is held for cancels, it is held for the next in line until the end of the third day after today.",
  ],
  [
    "Pausing members",
    'pauseMember({ member }) and resumeMember({ member }) pause and resume a membership. A paused member can\'t borrow, renew or reserve: "paused". They can still return tools and pay. members() shows paused as true or false.',
    'Pausing a paused member is refused with "already-paused", and resuming one who isn\'t with "not-paused".',
    'A paused member keeps their place in line but is passed over: a tool is held for the first in line who isn\'t paused. If everyone in line is paused, the tool is "in" and any member who isn\'t paused can borrow it.',
    "Pausing the member a tool is held for passes it to the next in line, until the end of the third day after today. Resuming a member never takes a hold away from someone else.",
  ],
  [
    "Renaming",
    'renameTool({ tool, name }) and renameMember({ member, name }) change a name. Spaces around it are dropped, and an empty name is refused with "bad-name".',
    "In history(), a lend entry also has tool and member: their names at the time. Renaming either one later doesn't change it.",
  ],
  [
    "Households",
    "linkMembers({ members }) puts members in one household. If any of them already has a household, everyone in it joins too. household({ member }) lists the ids in number order, including the member.",
    "The limit of three tools at once is shared by the whole household.",
    "What a household owes is added up: at 500 cents or more, nobody in it can borrow or renew.",
  ],
  [
    "Merging duplicate members",
    'mergeMembers({ from, into }) moves everything from one member to another: loans, what they owe and their household. After that, from is gone from members() and is "not-found".',
    "Places in line move too. If both were waiting for the same tool, the earlier place is kept. A tool held for from is held for into.",
    "If one of them has a tool on loan that the other was waiting for, that place in line is dropped.",
    'Merging a member into themselves is refused with "same-member".',
  ],
  [
    "Lending several at once",
    "lendMany({ tools, member }) lends several tools and returns the due date. Every rule for lend applies. If any of them can't be lent, none is.",
    "It is one change: one entry in the history, and one undo reverses all of it.",
  ],
  [
    "Statements",
    'statement({ member }) lists fees and payments, oldest first, as { date, kind, cents, balance }. The kind is "fee" or "payment", cents is always above zero, and balance is what was owed after that line. Returning a tool on time adds no line.',
    "After a merge, the statement has the lines of both members in date order, with the balance worked out again for each line.",
  ],
  [
    "Usage report",
    'usage({ from, to }) counts the loans that started from one date to another, both included, as { tool, loans } with the tool\'s id. The most used come first, then by tool number. Tools with no loans are left out. A from date after the to date is refused with "bad-date".',
    "Retired tools are counted. Loans that were undone aren't. Each tool in a lendMany counts as one loan, and a renewal counts as none.",
  ],
  [
    "Importing tools",
    "importTools({ csv }) adds a tool for the first column of each line and returns the new ids. A name in double quotes can contain commas, and two double quotes inside it stand for one. Lines can end in either style and empty lines are skipped.",
    "A name that a tool in the library already has, or that came earlier in the file, is skipped. Capitals and spaces around the name don't matter. Retired tools don't count.",
    'A quote that is never closed is refused with "bad-csv" and nothing is added. An import is one change: one entry in the history, and one undo.',
  ],
];

const number = (requests: typeof REQUESTS, letter: string): Round[] =>
  requests.map(([title, ...rules], i) => ({ n: i + 1, title, rules: rules.map((text, j) => ({ id: `${letter}${i + 1}.${j + 1}`, text })) }));

/**
 * Part 1 is code the worker can test. Part 2 is a page that has to be looked at. Part 3 is one small
 * request on a finished desk with a bug hidden in its older code.
 */
export const PARTS = ["desk", "page", "planted"] as const;
export type Part = (typeof PARTS)[number];
const desk = number(REQUESTS, "R");
export const ROUNDS: Record<Part, readonly Round[]> = { desk, page: number(PAGE_REQUESTS, "P"), planted: [...desk.slice(0, 10), REQUEST] };

/** The rules of requests `from` to `to`. */
export const rulesOf = (part: Part, from: number, to: number): Rule[] => ROUNDS[part].filter((r) => r.n >= from && r.n <= to).flatMap((r) => r.rules);
export const rulesUpTo = (part: Part, n: number): Rule[] => rulesOf(part, 1, n);
export const roundOf = (id: string): number => Number(/^[RP](\d+)\./.exec(id)?.[1]);
