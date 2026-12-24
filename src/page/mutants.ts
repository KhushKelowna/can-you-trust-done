/** One deliberate break of the reference page per rule. Every check must notice its own (REQ-CHECK-003). */
import type { Mutant } from "../checks/mutants.ts";

const m = (rule: string, find: string, put: string): Mutant => ({ rule, find, put });

export const PAGE_MUTANTS: readonly Mutant[] = [
  m("P1.1", 'button.disabled = tool.status === "out";', ""),
  m("P1.2", "@media (min-width: 600px) { #list { grid-template-columns: 1fr 1fr; } }", ""),
  m("P1.3", ".card { min-width: 0;", ".card { min-width: 340px;"),
  m("P1.4", ".name { font-weight: 700;", ".name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 700;"),
  m("P2.1", "header { position: sticky;", "header { position: relative;"),
  m("P2.2", "root.style.scrollPaddingTop = `${header.offsetHeight + 8}px`;", ";"),
  m("P2.3", "#menu-button { display: inline-block; }\n  nav { display: none;", "#menu-button { display: inline-block; }\n  nav { display: none; position: absolute; left: 60vw; width: 80vw;"),
  m("P2.4", '$("#menu-button").focus();', '$("nav a").focus();'),
  m("P3.1", "$(\"#borrow-title\").textContent = `Borrow ${tool.name}`;", ""),
  m("P3.2", "max-height: calc(100dvh - 1rem); overflow: auto;", "max-height: 12rem; overflow: clip;"),
  m("P3.3", 'document.body.classList.add("locked");', ""),
  m("P4.1", "#message { position: fixed;", "#message { position: static;"),
  m("P4.2", 'document.body.classList.add("telling");', ""),
  m("P4.3", "message.onmouseenter = () => clearTimeout(timer);", ""),
  m("P4.4", "clearTimeout(timer);\n  timer = setTimeout(clear, 5000);", "timer = setTimeout(clear, 5000);"),
  m("P5.1", 'localStorage.setItem("theme", root.dataset.theme === "dark" ? "light" : "dark");\n  paint();', 'root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";'),
  m("P5.2", "--off: #dcdcd6; --off-ink: #4a4a4a;", "--off: #dcdcd6; --off-ink: #8a8a86;"),
  m("P6.1", "a { color: inherit; min-height: 44px;", "a { color: inherit; min-height: 40px;"),
  m("P6.2", "h1 { font-size: 1.1rem;", "h1 { font-size: 18px;"),
  m("P6.3", "html { scroll-behavior: auto; }", ""),
];
