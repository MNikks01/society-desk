import { describe, expect, it } from "vitest";
import { classifyByRules, messages, normalizePhone, parseVendorCommand, slaDue } from "../../src/modules/tickets/domain.js";

describe("keyword classifier", () => {
  it.each([
    ["Lift is stuck between 3rd and 4th floor, my mother is inside", "lift", "urgent"],
    ["Kitchen tap leaking since morning, B-402", "plumbing", "high"],
    ["paani nahi aa raha 2 ghante se", "water_supply", "high"],
    ["Sparking from the switch board in the bedroom", "electrical", "urgent"],
    ["bijli nahi hai, power cut in C wing", "electrical", "high"],
    ["Garbage not collected from 5th floor for two days", "housekeeping", "normal"],
    ["Loud music from the clubhouse party after 11pm", "noise", "low"],
    ["Someone parked in my slot again, car blocked", "parking", "normal"],
    ["Lots of cockroaches in the basement", "pest_control", "normal"],
    ["Stranger was roaming near the gate, guard was asleep", "security", "normal"],
    ["Please paint the lobby whenever possible", "other", "low"],
  ])("%s", (text, category, priority) => {
    expect(classifyByRules(text)).toMatchObject({ category, priority });
  });

  it("keeps the summary to one line of 120 characters", () => {
    const s = classifyByRules(`Leak   in the\nbathroom ${"very bad ".repeat(30)}`).summary;
    expect(s.length).toBe(120);
    expect(s).toMatch(/^Leak in the bathroom very bad/);
  });
});

describe("phones, SLAs and vendor commands", () => {
  it("normalises Indian mobiles to 91 + 10 digits", () => {
    expect(normalizePhone("+91 98765 43210")).toBe("919876543210");
    expect(normalizePhone("098765-43210")).toBe("919876543210");
    expect(normalizePhone("9876543210")).toBe("919876543210");
    expect(normalizePhone("447700900123")).toBe("447700900123");
    expect(normalizePhone("12345")).toBeUndefined();
  });

  it("sets the deadline from the priority", () => {
    const at = new Date("2026-12-10T10:00:00Z");
    expect(slaDue(at, "urgent").toISOString()).toBe("2026-12-10T12:00:00.000Z");
    expect(slaDue(at, "low").toISOString()).toBe("2026-12-13T10:00:00.000Z");
  });

  it("reads START and DONE replies, and nothing else", () => {
    expect(parseVendorCommand("DONE 12")).toEqual({ action: "done", ticketId: 12 });
    expect(parseVendorCommand(" done #7 ")).toEqual({ action: "done", ticketId: 7 });
    expect(parseVendorCommand("Started 3")).toEqual({ action: "start", ticketId: 3 });
    expect(parseVendorCommand("on it 3")).toEqual({ action: "start", ticketId: 3 });
    expect(parseVendorCommand("done")).toBeUndefined();
    expect(parseVendorCommand("tap is done leaking 3 times")).toBeUndefined();
  });

  it("tells the resident the deadline in Indian time and the vendor how to reply", () => {
    const c = { category: "plumbing" as const, priority: "high" as const, summary: "Kitchen tap leaking" };
    const due = new Date("2026-12-10T12:30:00Z");
    expect(messages.received(5, c, due, "Raju Plumbers")).toMatch(/#5 registered: Plumbing, high priority\. Raju Plumbers .* 6:00 pm/i);
    expect(messages.job(5, "B-402", c, due)).toContain("Reply START 5 when you begin and DONE 5 when it is fixed.");
  });
});
