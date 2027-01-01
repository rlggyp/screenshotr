import { config } from "../config";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Page } from "./browser";
import { Semaphore } from "./semaphore";

const screenshotSemaphore = new Semaphore(config.maxConcurrentScreenshots);

export interface CookieParam {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  url?: string;
}

export interface ScreenshotOptions {
  width?: number;
  height?: number;
  headers?: Record<string, string>;
  cookies?: Record<string, string> | CookieParam[];
  waitFor?: string;
  delaySecs?: number;
}

export interface ScreenshotResult {
  imageUrl: string;
  ready?: boolean;
}

export class InvalidSelectorError extends Error {
  override name = "InvalidSelectorError";
}

const POLL_INTERVAL_MS = 25;
const MIN_CHECK_MS = 250;

const selectorExpression = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;

async function waitForSelector(page: Page, selector: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const expression = selectorExpression(selector);

  while (true) {
    const found = await Promise.race([
      page.evaluate(expression).catch(() => false),
      Bun.sleep(Math.max(deadline - Date.now(), MIN_CHECK_MS)).then(() => false),
    ]);
    if (found === true) return true;
    if (Date.now() >= deadline) return false;
    await Bun.sleep(Math.min(POLL_INTERVAL_MS, deadline - Date.now()));
  }
}

async function capturePage(page: Page, targetUrl: string, options: ScreenshotOptions): Promise<ScreenshotResult> {
  const width = options.width && options.width > 0 && options.width <= 16384
    ? options.width
    : config.defaultWindowWidth;
  const height = options.height && options.height > 0 && options.height <= 16384
    ? options.height
    : config.defaultWindowHeight;
  const delayMs = (options.delaySecs ?? config.pageLoadDelaySecs) * 1000;

  if (options.waitFor) {
    await page.evaluate(selectorExpression(options.waitFor)).catch(() => {
      throw new InvalidSelectorError("Invalid wait_for selector");
    });
  }

  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 768,
  });

  if (options.headers && Object.keys(options.headers).length > 0) {
    await page.send("Network.enable");
    await page.send("Network.setExtraHTTPHeaders", { headers: options.headers });
  }

  if (options.cookies) {
    const cookies = Array.isArray(options.cookies)
      ? options.cookies.map(c => ({ ...c, url: c.url || (c.domain ? undefined : targetUrl) }))
      : Object.entries(options.cookies).map(([name, value]) => ({
          name,
          value: String(value),
          url: targetUrl,
        }));
    if (cookies.length > 0) await page.send("Network.setCookies", { cookies });
  }

  await page.navigate(targetUrl);

  let ready: boolean | undefined;
  if (options.waitFor) {
    ready = await waitForSelector(page, options.waitFor, delayMs);
  } else if (delayMs > 0) {
    await Bun.sleep(delayMs);
  }

  const buffer = await page.screenshot();
  const filename = `${randomUUID()}.png`;
  await Bun.write(join(config.screenshotsDir, filename), buffer);

  return { imageUrl: `${config.publicBaseUrl}/api/screenshots/${filename}`, ready };
}

export async function captureScreenshot(
  targetUrl: string,
  options: ScreenshotOptions = {}
): Promise<ScreenshotResult> {
  await screenshotSemaphore.acquire();

  let page: Page | undefined;
  let timedOut = false;
  let timer: Timer | undefined;

  try {
    const task = async () => {
      page = await Page.open();
      if (timedOut) {
        page.close();
        throw new Error("Navigation timeout exceeded");
      }
      return capturePage(page, targetUrl, options);
    };

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error("Navigation timeout exceeded"));
      }, config.navigationTimeoutSecs * 1000);
    });

    return await Promise.race([task(), timeout]);
  } finally {
    clearTimeout(timer);
    page?.close();
    screenshotSemaphore.release();
  }
}
