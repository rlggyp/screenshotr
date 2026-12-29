import { config } from "../config";

const PRIVATE_IP_REGEX = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|::1|localhost)/i;

export function isAllowedUrl(inputUrl: string): boolean {
  try {
    const parsed = new URL(inputUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    const host = parsed.hostname.toLowerCase();

    if (PRIVATE_IP_REGEX.test(host)) {
      return false;
    }

    if (config.allowedDomains.length === 0) {
      return false;
    }

    return config.allowedDomains.some(
      domain => host === domain || host.endsWith(`.${domain}`)
    );
  } catch {
    return false;
  }
}
