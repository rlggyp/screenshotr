import { test, expect } from "bun:test";
import { app } from "../src/index";
import { cleanExpiredScreenshots } from "../src/services/retention";
import { config } from "../src/config";
import { writeFile, utimes, stat, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

test("GET /health returns 200", async () => {
  const res = await app.fetch(new Request("http://localhost:12000/health"));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data).toEqual({ status: "ok" });
});

test("POST /api/screenshots returns 401 without Bearer token", async () => {
  const res = await app.fetch(
    new Request("http://localhost:12000/api/screenshots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com" }),
    })
  );
  expect(res.status).toBe(401);
});

test("POST /api/screenshots returns 403 on disallowed domain", async () => {
  const res = await app.fetch(
    new Request("http://localhost:12000/api/screenshots", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ url: "https://evil.internal.net" }),
    })
  );
  expect(res.status).toBe(403);
});

test("POST /api/screenshots rejects private IP ranges (SSRF)", async () => {
  const res = await app.fetch(
    new Request("http://localhost:12000/api/screenshots", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data" }),
    })
  );
  expect(res.status).toBe(403);
});

test("GET /api/screenshots/:filename rejects invalid filename regex", async () => {
  const res = await app.fetch(
    new Request("http://localhost:12000/api/screenshots/invalid-name.png")
  );
  expect(res.status).toBe(404);
});

test("Retention worker cleans files older than retentionDays", async () => {
  const testDir = "/tmp/test-screenshots";
  await mkdir(testDir, { recursive: true });
  const originalDir = config.screenshotsDir;
  (config as any).screenshotsDir = testDir;

  try {
    const testFile = join(testDir, "00000000-0000-0000-0000-000000000000.png");
    await writeFile(testFile, "test-data");

    const tenDaysAgo = (Date.now() - 10 * 24 * 60 * 60 * 1000) / 1000;
    await utimes(testFile, tenDaysAgo, tenDaysAgo);

    await cleanExpiredScreenshots();

    const fileStat = await stat(testFile).catch(() => null);
    expect(fileStat).toBeNull();
  } finally {
    (config as any).screenshotsDir = originalDir;
    await rm(testDir, { recursive: true, force: true }).catch(() => {});
  }
});
