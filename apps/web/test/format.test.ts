import { describe, expect, it } from "vitest";
import { dueIn, hours, label, pct, when } from "@/lib/format";
import { priorityTone, statusTone } from "@/app/ui";

describe("format helpers", () => {
  it("shows Indian time, shares, durations and labels", () => {
    expect(when("2026-12-10T12:30:00.000Z")).toMatch(/10 Dec.*6:00\s?pm/i);
    expect(pct(0.856)).toBe("86%");
    expect(pct(null)).toBe("—");
    expect(hours(0.5)).toBe("30 min");
    expect(hours(5.25)).toBe("5.3 h");
    expect(label("water_supply")).toBe("water supply");
  });

  it("counts down to the deadline and up once late", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(dueIn("2026-12-10T13:10:00Z", now)).toBe("in 3 h 10 min");
    expect(dueIn("2026-12-10T09:55:00Z", now)).toBe("5 min late");
    expect(dueIn("2026-12-10T07:55:00Z", now)).toBe("2 h 5 min late");
  });

  it("colours statuses and priorities", () => {
    expect(statusTone("resolved")).toBe("good");
    expect(statusTone("new")).toBe("warn");
    expect(statusTone("assigned")).toBe("neutral");
    expect(priorityTone("urgent")).toBe("bad");
    expect(priorityTone("high")).toBe("warn");
    expect(priorityTone(null)).toBe("neutral");
  });
});
