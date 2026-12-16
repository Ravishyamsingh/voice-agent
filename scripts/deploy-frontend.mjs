import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "frontend", "dist");
const stackName = process.env.STACK_NAME ?? "rapida-frontdesk";
const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;

if (!existsSync(dist)) {
  console.error("frontend/dist is missing. Run `npm run build:frontend` first.");
  process.exit(1);
}

function aws(args) {
  const fullArgs = [...args, ...(region ? ["--region", region] : [])];
  return execFileSync("aws", fullArgs, { encoding: "utf8" }).trim();
}

function output(key) {
  return aws([
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    stackName,
    "--query",
    `Stacks[0].Outputs[?OutputKey=='${key}'].OutputValue`,
    "--output",
    "text",
  ]);
}

try {
  const bucket = output("FrontendBucket");
  const distributionId = output("FrontendDistributionId");

  if (!bucket || bucket === "None") {
    throw new Error("FrontendBucket output was not found on the stack.");
  }

  aws(["s3", "sync", dist, `s3://${bucket}`, "--delete"]);
  console.log(`Uploaded frontend to s3://${bucket}`);

  if (distributionId && distributionId !== "None") {
    aws([
      "cloudfront",
      "create-invalidation",
      "--distribution-id",
      distributionId,
      "--paths",
      "/*",
    ]);
    console.log(`Invalidated CloudFront distribution ${distributionId}`);
  }

  console.log(`Frontend URL: ${output("FrontendUrl")}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
