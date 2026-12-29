import { Hono } from "hono";
import { basename, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { config } from "./config";
import { authMiddleware } from "./middleware/auth";
import { loggerMiddleware } from "./middleware/logger";
import {
  idempotencyMiddleware,
  setCachedResponse,
  setPendingResponse,
  deleteCachedResponse,
} from "./middleware/idempotency";
import { isAllowedUrl } from "./services/ssrf";
import { captureScreenshot, type ScreenshotOptions } from "./services/screenshot";
import { startRetentionWorker } from "./services/retention";
import { log, sanitizeUrl } from "./services/logger";

export const app = new Hono();

app.use("*", loggerMiddleware);
app.onError((_, c) => c.json({ error: "Internal server error" }, 500));

app.get("/health", c => c.json({ status: "ok" }));

const UUID_PNG_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;

const handleScreenshot = async (c: any) => {
  let body: {
    url?: string;
    width?: number;
    height?: number;
    headers?: Record<string, string>;
    cookies?: Record<string, string> | ScreenshotOptions["cookies"];
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  if (!body?.url || typeof body.url !== "string") {
    return c.json({ error: "Invalid request body" }, 400);
  }

  c.set("target_url", sanitizeUrl(body.url));

  if (!isAllowedUrl(body.url)) {
    return c.json({ error: "URL not allowed" }, 403);
  }

  const idempotencyKey = c.req.header("Idempotency-Key");

  try {
    const captureTask = captureScreenshot(body.url, {
      width: typeof body.width === "number" ? body.width : undefined,
      height: typeof body.height === "number" ? body.height : undefined,
      headers: body.headers && typeof body.headers === "object" ? body.headers : undefined,
      cookies: body.cookies && typeof body.cookies === "object" ? body.cookies : undefined,
    }).then(imageUrl => ({ image_url: imageUrl }));

    if (idempotencyKey) {
      setPendingResponse(idempotencyKey, captureTask);
    }

    const responsePayload = await captureTask;
    c.set("image", basename(responsePayload.image_url));

    if (idempotencyKey) {
      setCachedResponse(idempotencyKey, responsePayload);
    }

    return c.json(responsePayload);
  } catch (err: any) {
    if (idempotencyKey) {
      deleteCachedResponse(idempotencyKey);
    }
    c.error = err;
    return c.json({ error: "Failed to capture screenshot" }, 500);
  }
};

app.post("/api/screenshots", authMiddleware, idempotencyMiddleware, handleScreenshot);
app.post("/api/screenshotr", authMiddleware, idempotencyMiddleware, handleScreenshot);

const serveImage = async (c: any) => {
  const filename = c.req.param("filename");
  if (!filename || !UUID_PNG_REGEX.test(filename)) {
    return c.json({ error: "Image not found" }, 404);
  }

  const filepath = join(config.screenshotsDir, filename);
  const file = Bun.file(filepath);

  const exists = await file.exists();
  if (!exists) {
    return c.json({ error: "Image not found" }, 404);
  }

  return new Response(file, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};

app.get("/api/screenshots/:filename", serveImage);
app.get("/screenshotr/images/:filename", serveImage);

if (process.env.NODE_ENV !== "test") {
  await mkdir(config.screenshotsDir, { recursive: true });
  startRetentionWorker();

  const server = Bun.serve({
    port: config.port,
    fetch: app.fetch,
  });

  log("info", "server started", { port: server.port });

  const shutdown = () => {
    Bun.WebView.closeAll();
    server.stop(true);
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
