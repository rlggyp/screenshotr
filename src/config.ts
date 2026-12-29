const parsedConcurrency = Number(process.env.MAX_CONCURRENT_SCREENSHOTS);
const parsedWidth = Number(process.env.DEFAULT_WINDOW_WIDTH);
const parsedHeight = Number(process.env.DEFAULT_WINDOW_HEIGHT);
const parsedTimeout = Number(process.env.NAVIGATION_TIMEOUT_SECS);
const parsedRetention = Number(process.env.RETENTION_DAYS);

const apiKey = process.env.API_KEY?.trim() || "";
const allowedDomainsRaw = process.env.ALLOWED_DOMAINS?.trim() || "";

const allowedDomains = allowedDomainsRaw
  .split(",")
  .map(d => d.replace(/^\.+/, "").trim().toLowerCase())
  .filter(Boolean);

if (process.env.NODE_ENV !== "test") {
  if (!apiKey || apiKey === "your_secret_bearer_token_min_16_chars") {
    throw new Error("FATAL: Environment variable API_KEY is required and must not be default placeholder.");
  }

  if (allowedDomains.length === 0) {
    throw new Error("FATAL: Environment variable ALLOWED_DOMAINS is required.");
  }
}

export const config = {
  port: Number(process.env.PORT) || 12000,
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "http://localhost:12000").replace(/\/+$/, ""),
  apiKey,
  allowedDomains,
  pageLoadDelaySecs: Number(process.env.PAGE_LOAD_DELAY_SECS) || 0,
  navigationTimeoutSecs: parsedTimeout && parsedTimeout > 0 ? parsedTimeout : 30,
  screenshotsDir: (process.env.SCREENSHOTS_DIR || "./assets/screenshots").replace(/\/+$/, ""),
  idempotencyTtlSecs: Number(process.env.IDEMPOTENCY_TTL_SECS) || 300,
  maxConcurrentScreenshots: !parsedConcurrency || parsedConcurrency <= 0 ? 5 : parsedConcurrency,
  defaultWindowWidth: parsedWidth && parsedWidth > 0 && parsedWidth <= 16384 ? parsedWidth : 1920,
  defaultWindowHeight: parsedHeight && parsedHeight > 0 && parsedHeight <= 16384 ? parsedHeight : 1200,
  retentionDays: parsedRetention && parsedRetention > 0 ? parsedRetention : 7,
};
