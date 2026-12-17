import { cp, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Amplify Hosting sometimes falls back to its default build spec, which looks
// for the site output in `dist` at the repository root. The Vite app actually
// builds into `frontend/dist`. Mirror the output to the root `dist` folder so
// both Amplify artifact paths resolve.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, "frontend", "dist");
const target = join(root, "dist");

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(source))) {
  console.warn(`Frontend build output not found at ${source}; skipping dist mirror.`);
  process.exit(0);
}

await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true });
console.log(`Mirrored ${source} -> ${target}`);
