import { existsSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

let loaded = false;

/**
 * Loads `.env.local` first and `.env` second without overriding already-set
 * process environment variables, matching Next.js precedence for CLI scripts.
 */
export function loadLocalEnv(cwd: string = process.cwd()): void {
  if (loaded) return;
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.resolve(cwd, filename);
    if (existsSync(filePath)) {
      dotenv.config({ path: filePath, override: false });
    }
  }
  loaded = true;
}
