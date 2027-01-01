import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { app } from "../src/index";
import { config } from "../src/config";
import { closeBrowser, findChrome, Page } from "../src/services/browser";

const original = { ...config };
const seen: Record<string, string | null> = {};
let server: ReturnType<typeof Bun.serve>;
let base = "";

const html = (body: string) => new Response(`<!doctype html><body>${body}`, { headers: { "Content-Type": "text/html" } });

const request = (body: object, headers: Record<string, string> = {}) =>
  app.fetch(
    new Request("http://localhost:12000/api/screenshots", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );

async function timed(body: object) {
  const start = performance.now();
  const res = await request(body);
  return { status: res.status, data: (await res.json()) as any, ms: performance.now() - start };
}

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/hang") return new Promise<Response>(() => {});
      if (url.pathname === "/late") {
        return html(`<script>setTimeout(() => { document.body.innerHTML = '<p id="data">ok</p>' }, 300)</script>`);
      }
      if (url.pathname === "/alert") return html(`<script>alert("hi")</script>done`);
      if (url.pathname === "/client-redirect") return html(`<script>location.href = "/late"</script>`);
      if (url.pathname === "/echo") seen[url.searchParams.get("id")!] = req.headers.get("cookie");
      return html("plain");
    },
  });
  base = `http://test.localhost:${server.port}`;
  Object.assign(config, {
    allowedDomains: ["test.localhost"],
    screenshotsDir: await mkdtemp(join(tmpdir(), "screenshotr-test-")),
    navigationTimeoutSecs: 10,
    pageLoadDelaySecs: 0,
  });
});

afterAll(async () => {
  await closeBrowser();
  server.stop(true);
  await rm(config.screenshotsDir, { recursive: true, force: true });
  Object.assign(config, original);
});

test("Invalid wait_for and delay values return 400", async () => {
  for (const wait_for of ["", "  ", 5, {}]) {
    expect((await request({ url: base, wait_for })).status).toBe(400);
  }
  for (const delay of [-1, 10, "2", {}]) {
    expect((await request({ url: base, delay })).status).toBe(400);
  }
});

describe.skipIf(!findChrome())("with a browser", () => {
  test("wait_for captures as soon as the element appears", async () => {
    const { status, data, ms } = await timed({ url: `${base}/late`, wait_for: "#data", delay: 8 });
    expect(status).toBe(200);
    expect(data.ready).toBe(true);
    expect(ms).toBeGreaterThanOrEqual(300);
    expect(ms).toBeLessThan(6000);
    expect(await Bun.file(join(config.screenshotsDir, basename(data.image_url))).exists()).toBe(true);
  }, 15000);

  test("wait_for falls back to a capture with ready false after the delay", async () => {
    const { status, data, ms } = await timed({ url: `${base}/late`, wait_for: "#missing", delay: 1 });
    expect(status).toBe(200);
    expect(data.ready).toBe(false);
    expect(data.image_url).toEndWith(".png");
    expect(ms).toBeGreaterThanOrEqual(1000);
  }, 15000);

  test("delay without wait_for waits in full and overrides the server default", async () => {
    config.pageLoadDelaySecs = 1;
    try {
      const fallback = await timed({ url: base });
      expect(fallback.ms).toBeGreaterThanOrEqual(1000);
      expect(fallback.data).not.toHaveProperty("ready");
      expect((await timed({ url: base, delay: 0 })).ms).toBeLessThan(1000);
      const late = await timed({ url: `${base}/late`, wait_for: "#data" });
      expect(late.data.ready).toBe(true);
    } finally {
      config.pageLoadDelaySecs = 0;
    }
  }, 15000);

  test("A malformed selector returns 400", async () => {
    const { status, data } = await timed({ url: base, wait_for: "div[", delay: 5 });
    expect(status).toBe(400);
    expect(data.error).toBe("Invalid wait_for selector");
  }, 15000);

  test("Cookies never reach other requests, sequential or parallel", async () => {
    const send = (id: string, sid?: string) =>
      request({ url: `${base}/echo?id=${id}`, cookies: sid ? { sid } : undefined });
    await send("first", "secret");
    await send("second");
    await Promise.all(Array.from({ length: 20 }, (_, i) => send(`p${i}`, i % 2 ? `s${i}` : undefined)));

    expect(seen.first).toBe("sid=secret");
    expect(seen.second).toBeNull();
    for (let i = 0; i < 20; i++) expect(seen[`p${i}`]).toBe(i % 2 ? `sid=s${i}` : null);
  }, 30000);

  test("The page sees the requested viewport while loading", async () => {
    const page = await Page.open();
    try {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 480, deviceScaleFactor: 1, mobile: false });
      await page.navigate(base);
      expect(await page.evaluate("`${innerWidth}x${innerHeight}`")).toBe("640x480");
    } finally {
      page.close();
    }
  }, 15000);

  test("Dialogs and client redirects do not block the capture", async () => {
    expect((await timed({ url: `${base}/alert` })).status).toBe(200);
    const { data } = await timed({ url: `${base}/client-redirect`, wait_for: "#data", delay: 5 });
    expect(data.ready).toBe(true);
  }, 15000);

  test("Hanging and unreachable pages fail and release their slots", async () => {
    config.navigationTimeoutSecs = 1;
    try {
      const results = await Promise.all(Array.from({ length: 6 }, () => timed({ url: `${base}/hang` })));
      expect(results.every(r => r.status === 500)).toBe(true);
      expect((await timed({ url: "http://test.localhost:1/" })).status).toBe(500);
    } finally {
      config.navigationTimeoutSecs = 10;
    }
    expect((await timed({ url: base })).status).toBe(200);
  }, 20000);

  test("The browser restarts after it dies", async () => {
    const profiles = async () => (await readdir(tmpdir())).filter(f => /^screenshotr-[^-]+$/.test(f)).length;
    expect((await timed({ url: base })).status).toBe(200);
    const before = await profiles();
    await closeBrowser();
    expect(await profiles()).toBe(before - 1);
    expect((await timed({ url: base })).status).toBe(200);
  }, 15000);
});
