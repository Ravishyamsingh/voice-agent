import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [path.join(root, "backend/src/lambda.ts")],
  outfile: path.join(root, "backend/dist/lambda.js"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  minify: false,
  legalComments: "none",
  external: ["@aws-sdk/client-dynamodb", "@aws-sdk/lib-dynamodb"],
  logLevel: "info",
});
