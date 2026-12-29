import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { config } from "../config";

export const authMiddleware: MiddlewareHandler = async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const token = authHeader.slice(7).trim();
  const tokenHash = createHash("sha256").update(token).digest();
  const expectedHash = createHash("sha256").update(config.apiKey).digest();

  if (!timingSafeEqual(tokenHash, expectedHash)) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  await next();
};
