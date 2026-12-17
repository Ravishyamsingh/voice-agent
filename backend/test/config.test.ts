import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  AUTH_MODE: "cognito",
  STORE_MODE: "dynamo",
  AWS_REGION: "ap-south-1",
  TABLE_NAME: "rapida-frontdesk",
  COGNITO_USER_POOL_ID: "us-east-1_example",
  COGNITO_CLIENT_ID: "client-id",
};

describe("Cognito region configuration", () => {
  it("defaults COGNITO_REGION to AWS_REGION", () => {
    const config = loadConfig(baseEnv);
    expect(config.region).toBe("ap-south-1");
    expect(config.cognitoRegion).toBe("ap-south-1");
  });

  it("keeps Cognito in its own region when COGNITO_REGION is set", () => {
    const config = loadConfig({
      ...baseEnv,
      COGNITO_REGION: "us-east-1",
    });
    expect(config.region).toBe("ap-south-1");
    expect(config.cognitoRegion).toBe("us-east-1");
  });
});
