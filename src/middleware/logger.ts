import type { MiddlewareHandler } from "hono";
import { randomUUID } from "node:crypto";
import { errorFields, log } from "../services/logger";

export const loggerMiddleware: MiddlewareHandler = async (c, next) => {
  const requestId = randomUUID();
  const clientIp = c.env?.requestIP?.(c.req.raw)?.address.replace(/^::ffff:/, "");
  const start = performance.now();

  await next();

  c.header("X-Request-Id", requestId);

  const status = c.res.status;
  if (c.req.path === "/health" && status < 400) return;

  log(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "request completed", {
    request_id: requestId,
    client_ip: clientIp,
    forwarded_for: c.req.header("X-Forwarded-For")?.slice(0, 256),
    method: c.req.method,
    path: c.req.path.slice(0, 2048),
    status,
    duration_ms: Math.round(performance.now() - start),
    target_url: c.get("target_url"),
    image: c.get("image"),
    cached: c.get("cached"),
    ...(c.error && errorFields(c.error)),
  });
};
