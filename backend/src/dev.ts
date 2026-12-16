import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { createDevVerifier } from "./auth/dev";
import { loadConfig } from "./config";
import { createMemoryStore } from "./data/memory";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env") });

const env: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  AUTH_MODE: "dev",
  STORE_MODE: "memory",
  SEED_DEMO_DATA: "true",
  ...process.env,
};
env.PUBLIC_API_URL ??= `http://localhost:${env.PORT ?? 3001}`;
env.DEV_JWT_SECRET ??= "local-development-secret-replace-before-deploying";

const config = loadConfig(env);
const store = await createMemoryStore({ seed: config.seedDemoData });
const verifyToken = createDevVerifier(config.devJwtSecret!);
const app = createApp({ config, store, verifyToken });

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
  },
  (info) => {
    console.log(`\nRapida Frontdesk API listening on http://localhost:${info.port}`);
    console.log("Mode: local demo (memory store, dev auth)");
    console.log("Open the app at http://localhost:5173\n");
  },
);

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
