const MAX_URL_LENGTH = 2048;

export function sanitizeUrl(input: string): string {
  if (!URL.canParse(input)) return "[INVALID URL]";

  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return `${url.protocol}[REDACTED]`;
  }

  const query = url.search
    .slice(1)
    .split("&")
    .filter(Boolean)
    .map(param => (/^[^=]+=[^=]/.test(param) ? `${param.split("=")[0]}=[REDACTED]` : "[REDACTED]"))
    .join("&");

  return `${url.origin}${url.pathname}${query && `?${query}`}`.slice(0, MAX_URL_LENGTH);
}

export function errorFields(err: unknown) {
  const { name, message } = err instanceof Error ? err : new Error(String(err));
  return {
    error_name: name,
    error_message: message.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, sanitizeUrl),
  };
}

export function log(level: "info" | "warn" | "error", message: string, fields: object = {}): void {
  console.log(JSON.stringify({ _time: new Date().toISOString(), level, _msg: message, ...fields }));
}
