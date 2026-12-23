import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk } from "./desk.js";

test("adds tools and members", () => {
  const desk = createDesk({ today: () => "2026-03-02" });
  assert.equal(desk.addTool({ name: "Drill" }), "T1");
  assert.equal(desk.addMember({ name: "Ana" }), "M1");
  assert.deepEqual(desk.tools(), [{ id: "T1", name: "Drill", status: "in" }]);
  assert.deepEqual(desk.members(), [{ id: "M1", name: "Ana" }]);
});
