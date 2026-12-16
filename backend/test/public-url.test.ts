import { describe, expect, it } from "vitest";
import { resolvePublicApiUrl } from "../src/public-url";

describe("resolvePublicApiUrl", () => {
  it("derives the API Gateway stage from an incoming production webhook URL", () => {
    expect(
      resolvePublicApiUrl(
        "https://abc123.execute-api.ap-south-1.amazonaws.com/prod/webhooks/twilio/voice",
        "http://localhost:3001",
      ),
    ).toBe("https://abc123.execute-api.ap-south-1.amazonaws.com/prod");
  });

  it("keeps the configured URL for local requests and explicit production URLs", () => {
    expect(
      resolvePublicApiUrl(
        "http://localhost:3001/webhooks/twilio/voice",
        "http://localhost:3001",
      ),
    ).toBe("http://localhost:3001");
    expect(
      resolvePublicApiUrl(
        "https://custom.example.com/webhooks/twilio/voice",
        "https://api.example.com",
      ),
    ).toBe("https://api.example.com");
  });
});
