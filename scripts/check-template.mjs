import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templatePath = path.join(root, "template.yaml");
const source = readFileSync(templatePath, "utf8");
const template = parse(source);

const requiredResources = [
  "Table",
  "UserPool",
  "UserPoolClient",
  "Api",
  "Function",
  "FrontendBucket",
  "FrontendDistribution",
];
const resources = template.Resources ?? {};
const missing = requiredResources.filter((name) => !(name in resources));

if (template.Transform !== "AWS::Serverless-2016-10-31") {
  missing.push("AWS SAM transform");
}

const gsiNames =
  resources.Table?.Properties?.GlobalSecondaryIndexes?.map((index) => index.IndexName) ?? [];
if (!gsiNames.includes("GSI1")) {
  missing.push("Table GSI1");
}

const functionResource = resources.Function;
const environment = functionResource?.Properties?.Environment?.Variables;

for (const key of [
  "TABLE_NAME",
  "AUTH_MODE",
  "COGNITO_USER_POOL_ID",
  "COGNITO_CLIENT_ID",
  "TWILIO_AUTH_TOKEN",
  "SUPER_ADMIN_EMAIL",
  "SUPER_ADMIN_PASSWORD",
  "SARVAM_TOOL_SECRET",
  "SARVAM_TOOL_SECRETS",
  "SARVAM_WEBHOOK_SECRET",
  "SARVAM_WEBHOOK_SECRETS",
]) {
  if (!environment || !(key in environment)) {
    missing.push(`Function environment ${key}`);
  }
}

if (missing.length > 0) {
  console.error(`template.yaml is missing: ${missing.join(", ")}`);
  process.exit(1);
}

console.log("template.yaml structure looks valid.");
