import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../config";

export async function cleanExpiredScreenshots(): Promise<void> {
  try {
    const files = await readdir(config.screenshotsDir);
    const maxAgeMs = config.retentionDays * 24 * 60 * 60 * 1000;
    const now = Date.now();

    for (const file of files) {
      if (!file.endsWith(".png")) continue;
      const filePath = join(config.screenshotsDir, file);
      const stats = await stat(filePath).catch(() => null);
      if (stats && now - stats.mtimeMs > maxAgeMs) {
        await unlink(filePath).catch(() => {});
      }
    }
  } catch {}
}

export function startRetentionWorker(): void {
  cleanExpiredScreenshots();
  const interval = setInterval(cleanExpiredScreenshots, 24 * 60 * 60 * 1000);
  interval.unref();
}
