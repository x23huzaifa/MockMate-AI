import { describe, expect, it } from "vitest";
import { buildAdminStats, countsByKey } from "./adminStats";

describe("admin stats", () => {
  it("countsByKey sums string counts from MySQL", () => {
    expect(countsByKey([{ key: "ready", n: "3" }, { key: "failed", n: 1 }, { key: null, n: 2 }])).toEqual({
      ready: 3,
      failed: 1,
      unknown: 2,
    });
  });
  it("buildAdminStats gives totals only (no personal data)", () => {
    const s = buildAdminStats({
      usersByRole: [{ key: "user", n: "9" }, { key: "admin", n: "1" }],
      newUsers7d: "4",
      cvsByStatus: [{ key: "ready", n: 6 }, { key: "failed", n: 1 }, { key: "processing", n: 1 }],
      liveTotal: 12,
      live7d: "5",
      contactByStatus: [{ key: "new", n: 2 }, { key: "resolved", n: 3 }],
    });
    expect(s).toEqual({
      users: { total: 10, admins: 1, newLast7Days: 4 },
      cvs: { total: 8, ready: 6, failed: 1 },
      liveInterviews: { total: 12, last7Days: 5 },
      contactMessages: { total: 5, new: 2 },
    });
    expect(JSON.stringify(s)).not.toMatch(/@|email|transcript/i);
  });
});
