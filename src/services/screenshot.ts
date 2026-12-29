import { config } from "../config";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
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
}

export async function captureScreenshot(
  targetUrl: string,
  options?: ScreenshotOptions
): Promise<string> {
  await screenshotSemaphore.acquire();
  try {
    const width = options?.width && options.width > 0 && options.width <= 16384 
      ? options.width 
      : config.defaultWindowWidth;
    const height = options?.height && options.height > 0 && options.height <= 16384 
      ? options.height 
      : config.defaultWindowHeight;

    const view = new Bun.WebView({
      width,
      height,
      backend: {
        type: "chrome",
        argv: [
          "--headless=new",
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-extensions",
          "--disable-background-networking",
          "--no-first-run",
        ],
      },
    });

    try {
      const task = async () => {
        const hasCustomHeaders = options?.headers && Object.keys(options.headers).length > 0;
        const hasCustomCookies = options?.cookies && (
          Array.isArray(options.cookies) ? options.cookies.length > 0 : Object.keys(options.cookies).length > 0
        );

        if (hasCustomHeaders || hasCustomCookies) {
          await view.navigate("about:blank");
          await view.cdp("Network.enable");

          if (hasCustomHeaders && options?.headers) {
            await view.cdp("Network.setExtraHTTPHeaders", {
              headers: options.headers,
            });
          }

          if (hasCustomCookies && options?.cookies) {
            const cookieList = Array.isArray(options.cookies)
              ? options.cookies.map(c => ({ ...c, url: c.url || (c.domain ? undefined : targetUrl) }))
              : Object.entries(options.cookies).map(([name, value]) => ({
                  name,
                  value: String(value),
                  url: targetUrl,
                }));

            await view.cdp("Network.setCookies", {
              cookies: cookieList,
            });
          }
        }

        await view.navigate(targetUrl);

        await view.resize(width, height);
        await view.cdp("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: width < 768,
        });

        if (config.pageLoadDelaySecs > 0) {
          await Bun.sleep(config.pageLoadDelaySecs * 1000);
        }

        const buffer = await view.screenshot({ format: "png", encoding: "buffer" });
        const filename = `${randomUUID()}.png`;
        const filepath = join(config.screenshotsDir, filename);

        await Bun.write(filepath, buffer);

        return `${config.publicBaseUrl}/api/screenshots/${filename}`;
      };

      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(new Error("Navigation timeout exceeded"));
        }, config.navigationTimeoutSecs * 1000);
      });

      return await Promise.race([task(), timeoutPromise]);
    } finally {
      view.close();
    }
  } finally {
    screenshotSemaphore.release();
  }
}
