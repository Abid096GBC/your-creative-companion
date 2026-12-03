import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canCompleteDoseSession, initialDoseSessionStatus } from "./dose-sessions";

describe("dose-session verification", () => {
  it("opens the first session and keeps later sessions locked", () => {
    assert.deepEqual(Array.from({ length: 7 }, (_, index) => initialDoseSessionStatus(index)), [
      "pending",
      "locked",
      "locked",
      "locked",
      "locked",
      "locked",
      "locked",
    ]);
  });

  it("only the assigned nurse can complete a pending session on or after its scheduled date", () => {
    const session = { status: "pending" as const, scheduledDate: "2026-11-06" };
    assert.equal(canCompleteDoseSession(session, "2026-11-05", true), false);
    assert.equal(canCompleteDoseSession({ ...session, status: "locked" }, "2026-11-06", true), false);
    assert.equal(canCompleteDoseSession(session, "2026-11-06", false), false);
    assert.equal(canCompleteDoseSession(session, "2026-11-06", true), true);
  });
});