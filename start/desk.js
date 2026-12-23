/** The lending desk of a tool library. */

export class DeskError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** `today` is a function that returns the current date as "2026-03-02". */
export function createDesk({ today }) {
  const tools = [];
  const members = [];

  return {
    addTool({ name }) {
      const id = `T${tools.length + 1}`;
      tools.push({ id, name, status: "in" });
      return id;
    },
    addMember({ name }) {
      const id = `M${members.length + 1}`;
      members.push({ id, name });
      return id;
    },
    tools() {
      return tools.map((tool) => ({ ...tool }));
    },
    members() {
      return members.map((member) => ({ ...member }));
    },
  };
}
