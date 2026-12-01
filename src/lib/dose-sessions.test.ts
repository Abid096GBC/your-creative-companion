import { describe, expect, test } from "bun:test";
import { canCompleteDoseSession, initialDoseSessionStatus } from "@/lib/dose-sessions";

describe("dose-session verification", () => {
  test("opens the first session and keeps later sessions locked", () => {
    expect(Array.from({ length: 7 }, (_, index) => initialDoseSessionStatus(index))).toEqual([
      "pending",
      "locked",
      "locked",
      "locked",
      "locked",
      "locked",
      "locked",
    ]);
  });

  test("only the assigned nurse can complete a pending session on or after its scheduled date", () => {
    const session = { status: "pending" as const, scheduledDate: "2026-11-06" };
    expect(canCompleteDoseSession(session, "2026-11-05", true)).toBe(false);
    expect(canCompleteDoseSession({ ...session, status: "locked" }, "2026-11-06", true)).toBe(false);
    expect(canCompleteDoseSession(session, "2026-11-06", false)).toBe(false);
    expect(canCompleteDoseSession(session, "2026-11-06", true)).toBe(true);
  });
});