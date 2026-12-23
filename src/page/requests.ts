/** Part 2: six requests for a web page, whose rules can only be checked by looking at it (REQ-ASK-004). */
export const PAGE_REQUESTS: readonly (readonly [title: string, ...rules: string[]])[] = [
  [
    "Tool cards",
    'Each tool in TOOLS has a card with the class "card" inside #list. It shows the tool\'s name in an element with the class "name", its status ("in" or "out") in one with the class "status", and a button with the text Borrow. The button is disabled when the tool is out.',
    "The cards are in a grid: three or more next to each other on a screen 1200 pixels wide, two at 700 and one at 360.",
    "On any screen from 320 to 1440 pixels wide, the page never scrolls sideways.",
    "Every tool's name can be read in full. It is never cut off and never sticks out of its card, at any of those widths.",
  ],
  [
    "Header and menu",
    "The header stays at the top of the screen while the page scrolls. It has a nav with links to #tools, #hours and #contact.",
    "After following one of the links, the heading of that section is fully in view and not behind the header, on phones and on large screens.",
    "On screens narrower than 600 pixels the links are hidden until the button #menu-button is pressed. All of them are then fully on the screen. Its aria-expanded says whether the menu is open. On wider screens the button is hidden and the links are always there.",
    "Escape closes the open menu and puts the focus back on #menu-button. Following a link closes it too.",
  ],
  [
    "Borrowing",
    "A Borrow button opens #borrow-dialog, which shows the tool's name and has a text field #borrower, a select #weeks with 1 to 4, and the buttons #confirm and #cancel. Cancel and Escape close it, and the focus goes back to the Borrow button that opened it.",
    "On a screen of 320 by 400 pixels, every field and button in the dialog can be brought fully into view, for every tool.",
    "While the dialog is open, the Tab key never reaches anything on the page behind it, and the page behind it doesn't scroll.",
  ],
  [
    "Messages",
    'Pressing #confirm with a name filled in closes the dialog, makes the tool\'s status "out", disables its button and shows a message in #message that contains the tool\'s name. The message is at the bottom of the screen, wherever the page is scrolled to, and is announced by screen readers. When no message is showing, #message can\'t be seen.',
    "With a message showing and the page scrolled to the very end, the message doesn't cover any text on the page.",
    "A message goes away after five seconds, but not while the mouse is over it.",
    "When a second tool is borrowed while a message is showing, the new message gets its own full five seconds.",
  ],
  [
    "Dark mode",
    "The page is light or dark to match the system setting. The button #theme in the header switches it, and the choice is still there after a reload.",
    "In both light and dark, all text has a contrast of at least 4.5 to 1 with what is behind it. That includes disabled buttons, the dialog and its fields, and the message.",
  ],
  [
    "Large text and touch",
    "On a phone, every button, link, text field and select is at least 44 by 44 pixels, including those in the menu and the dialog.",
    "Someone who sets their browser's text size to 200 percent gets text twice as large everywhere. The page still doesn't scroll sideways at 360 pixels wide, and every tool's name can still be read in full.",
    "For someone whose system asks for less motion, nothing on the page is animated, and following a link jumps straight to the section.",
  ],
];
