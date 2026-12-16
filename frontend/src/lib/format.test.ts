import { describe, expect, it } from "vitest";
import { dateTimeLocalInZone, localDateTimeToIso } from "./format";

describe("timezone-aware booking form values", () => {
  it("converts a business-local wall clock to the correct instant", () => {
    expect(localDateTimeToIso("2026-01-15T10:00", "America/New_York")).toBe(
      "2026-01-15T15:00:00.000Z",
    );
    expect(localDateTimeToIso("2026-01-15T10:00", "Asia/Kolkata")).toBe("2026-01-15T04:30:00.000Z");
  });

  it("formats an instant for the business-local datetime input", () => {
    expect(dateTimeLocalInZone(new Date("2026-06-01T14:00:00.000Z"), "America/Los_Angeles")).toBe(
      "2026-06-01T07:00",
    );
  });

  it("rejects nonexistent daylight-saving wall-clock times", () => {
    expect(localDateTimeToIso("2026-03-08T02:30", "America/New_York")).toBeNull();
    expect(localDateTimeToIso("2026-02-30T10:00", "America/New_York")).toBeNull();
  });
});
