# screenshotr

**screenshotr** is a lightweight, zero-external-driver web screenshot service built with [Bun](https://bun.sh) and [Hono](https://hono.dev). It leverages `Bun.WebView` to automate Chromium directly via the Chrome DevTools Protocol without requiring standalone Selenium, WebDriver, Puppeteer, or Playwright containers.

## Features

* **Zero External Drivers:** Direct CDP pipe automation with built-in `Bun.WebView`.
* **Fast & Lightweight:** Built on Bun runtime and Hono HTTP framework.
* **Bearer Token Authentication:** Timing-safe API Key verification (fail-fast on startup if unconfigured).
* **Strict SSRF Protection:** Domain whitelist and private IP range blocking (`127.*`, `10.*`, `172.16-31.*`, `192.168.*`, `169.254.*`, `localhost`).
* **Automated File Retention:** Built-in background worker automatically cleans screenshots older than 7 days (`RETENTION_DAYS=7`).
* **Execution & Navigation Timeout:** Guaranteed slot release and tab closure on slow or hanging endpoints (`NAVIGATION_TIMEOUT_SECS=30`).
* **Idempotency & In-Flight Deduping:** Optional `Idempotency-Key` header with in-memory TTL caching and concurrent in-flight request sharing.
* **Concurrency Limiting:** In-memory asynchronous semaphore to protect system resources from memory spikes.
* **Configurable Viewport:** Optional `width` and `height` parameters per request, with environment-configurable defaults.
* **Custom Headers & Cookies:** Inject custom HTTP headers and cookies per request for authenticated dashboards.
* **Isolated Sessions:** Every capture runs in its own browser context, so cookies and storage never reach another request.
* **Wait for Content:** Optional `wait_for` selector captures as soon as the content appears, with `delay` as the upper limit.
* **Structured Logging:** One JSON line per request on stdout, with secrets redacted. See [Logging](#logging).
* **Legacy Route Aliases:** `/api/screenshotr` and `/screenshotr/images/:filename` are also supported.

---

For client integration details, see [INTEGRATION.md](INTEGRATION.md).

## API Endpoints

### 1. `POST /api/screenshots`
Capture a screenshot of a specified URL.

**Headers:**
* `Authorization`: `Bearer <API_KEY>` *(Required)*
* `Content-Type`: `application/json` *(Required)*
* `Idempotency-Key`: `<UUID>` *(Optional, recommended to prevent duplicate executions)*

**Request Body:**
```json
{
  "url": "https://dashboard.example.com",
  "width": 1920,
  "height": 1200,
  "headers": {
    "Authorization": "Bearer dashboard-access-token",
    "X-Tenant-ID": "tenant-123"
  },
  "cookies": {
    "session_id": "session-value-abc"
  },
  "wait_for": "table tbody tr",
  "delay": 5
}
```
*(Note: every field except `url` is optional. Cookies can be formatted as key-value pairs or an array of objects `[{"name": "...", "value": "..."}]`).*

**Waiting for content** (time is counted after the page's `load` event):

| `wait_for` | `delay` | Behavior |
| :--- | :--- | :--- |
| Set | Set | Captures as soon as the selector matches, or after `delay` seconds at the latest |
| Set | Omitted | Same, with `PAGE_LOAD_DELAY_SECS` as the limit |
| Omitted | Set | Waits the full `delay` |
| Omitted | Omitted | Waits the full `PAGE_LOAD_DELAY_SECS` |

`delay` must be from 0 to less than `NAVIGATION_TIMEOUT_SECS`. Page load, delay and capture together must fit in that timeout. Pick a selector that only exists once the data is there: a table row works, an empty chart container does not.

**Responses:**

* **200 OK**
  ```json
  {
    "image_url": "http://localhost:12000/api/screenshots/123e4567-e89b-12d3-a456-426614174000.png",
    "ready": true
  }
  ```
  `ready` is only present when `wait_for` was sent. `false` means the selector did not appear in time and the image may be incomplete.

* **400 Bad Request**
  ```json
  {
    "error": "Invalid request body"
  }
  ```

* **401 Unauthorized**
  ```json
  {
    "error": "Unauthorized"
  }
  ```

* **403 Forbidden**
  ```json
  {
    "error": "URL not allowed"
  }
  ```

* **500 Internal Server Error**
  ```json
  {
    "error": "Failed to capture screenshot"
  }
  ```

---

### 2. `GET /api/screenshots/:filename`
Retrieve a captured screenshot image.

**Example:**
```bash
curl http://localhost:12000/api/screenshots/123e4567-e89b-12d3-a456-426614174000.png -o screenshot.png
```

---

### 3. `GET /health`
Liveness and readiness healthcheck probe.

**Response:**
```json
{
  "status": "ok"
}
```

---

## Environment Configuration

Configure via `.env` file or container environment variables:

```env
PORT=12000
PUBLIC_BASE_URL=http://localhost:12000
API_KEY=your_secret_bearer_token_min_16_chars
ALLOWED_DOMAINS=rlggyp.com,example.com
PAGE_LOAD_DELAY_SECS=2
NAVIGATION_TIMEOUT_SECS=30
SCREENSHOTS_DIR=/assets/screenshots
IDEMPOTENCY_TTL_SECS=300
MAX_CONCURRENT_SCREENSHOTS=5
DEFAULT_WINDOW_WIDTH=1920
DEFAULT_WINDOW_HEIGHT=1200
RETENTION_DAYS=7
```

| Variable | Default | Required? | Description |
| :--- | :--- | :--- | :--- |
| `API_KEY` | - | **YES** | Secret bearer token (fails startup if unset or left as the example placeholder) |
| `ALLOWED_DOMAINS` | - | **YES** | Comma-separated list of allowed domains (fails startup if unset) |
| `PORT` | `12000` | No | Server listening port |
| `PUBLIC_BASE_URL` | `http://localhost:12000` | No | Base URL used in generated `image_url` |
| `PAGE_LOAD_DELAY_SECS` | `0` | No | Default wait in seconds after the `load` event. The upper limit when `wait_for` is used |
| `NAVIGATION_TIMEOUT_SECS`| `30` | No | Max execution time before timing out capture task |
| `SCREENSHOTS_DIR` | `./assets/screenshots` | No | Output directory for screenshot files |
| `IDEMPOTENCY_TTL_SECS` | `300` | No | Expiration time for cached responses (in seconds) |
| `MAX_CONCURRENT_SCREENSHOTS`| `5` | No | Maximum simultaneous Chromium capture tasks |
| `DEFAULT_WINDOW_WIDTH` | `1920` | No | Default viewport width in pixels |
| `DEFAULT_WINDOW_HEIGHT` | `1200` | No | Default viewport height in pixels |
| `RETENTION_DAYS` | `7` | No | Automated retention period before files are purged |

---

## Docker Usage

### `docker-compose.yaml` Example

```yaml
services:
  screenshotr:
    image: rlggyp/screenshotr:latest
    container_name: screenshotr
    user: "1000:1000"
    ports:
      - "12000:12000"
    environment:
      - PORT=12000
      - PUBLIC_BASE_URL=http://localhost:12000
      - API_KEY=your_secret_bearer_token_min_16_chars
      - ALLOWED_DOMAINS=rlggyp.com,example.com
      - PAGE_LOAD_DELAY_SECS=2
      - NAVIGATION_TIMEOUT_SECS=30
      - SCREENSHOTS_DIR=/assets/screenshots
      - IDEMPOTENCY_TTL_SECS=300
      - MAX_CONCURRENT_SCREENSHOTS=5
      - DEFAULT_WINDOW_WIDTH=1920
      - DEFAULT_WINDOW_HEIGHT=1200
      - RETENTION_DAYS=7
    volumes:
      - ./assets:/assets
    restart: unless-stopped
```

### Running the Container

Replace the placeholder `API_KEY` and set `ALLOWED_DOMAINS` first, otherwise the service refuses to start. Chromium is included in the image, so no other container is needed.

```bash
docker compose up -d
```

---

## Logging

Logs are written to stdout as one JSON object per line. The time and message fields are named `_time` and `_msg`, as VictoriaLogs expects, so the collector only needs to parse each line as JSON.

```json
{"_time":"2026-12-29T07:10:00.000Z","level":"info","_msg":"request completed","request_id":"6f1c2b0e-8a53-4d0c-9a55-0f5f6f0f7c11","client_ip":"10.0.0.5","forwarded_for":"10.1.2.3","method":"POST","path":"/api/screenshots","status":200,"duration_ms":464,"target_url":"https://dash.example.com/d/abc?token=[REDACTED]","image":"123e4567-e89b-12d3-a456-426614174000.png"}
```

| Field | Description |
| :--- | :--- |
| `level` | `info` (2xx/3xx), `warn` (4xx), or `error` (5xx) |
| `request_id` | Generated per request and returned in the `X-Request-Id` response header |
| `client_ip` | Address of the direct connection (the proxy, if there is one) |
| `forwarded_for` | Raw `X-Forwarded-For` header. Clients can forge it, so do not trust it on its own |
| `target_url` | Redacted URL to capture. Absent on `cached` responses |
| `image` | Screenshot filename |
| `cached` | `true` when answered through `Idempotency-Key` without a new capture |
| `error_name`, `error_message` | Failure details, with URLs redacted |

Other events are `server started`, `retention completed` (`deleted`, `failed`), and `retention failed`. Successful `/health` requests are not logged.

**Redaction:** the `Authorization` and `Idempotency-Key` headers, the request's own query string, and the `headers` and `cookies` sent in the body are never logged. In `target_url`, credentials and fragments are removed and query values become `[REDACTED]`. URL paths are logged as is, so **do not put secrets in the path**. Image URLs are public, so restrict who can read the logs.

Example VictoriaLogs queries:

```text
_time:1d level:error
_time:1d path:="/api/screenshots" status:=403
_time:7d target_url:"dash.example.com"
```

---

## Client Examples

### cURL

```bash
curl -X POST http://localhost:12000/api/screenshots \
  -H "Authorization: Bearer your_secret_bearer_token_min_16_chars" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://rlggyp.com",
    "width": 1920,
    "height": 1200,
    "headers": {
      "Authorization": "Bearer internal-token"
    },
    "cookies": {
      "session_id": "session-cookie-val"
    }
  }'
```

### Python

```python
import urllib.request
import json
import uuid

SERVER_URL = "http://localhost:12000"
API_KEY = "your_secret_bearer_token_min_16_chars"

payload = {
    "url": "https://rlggyp.com",
    "width": 1920,
    "height": 1200,
    "headers": {
        "X-Dashboard-Auth": "dashboard-secret"
    },
    "cookies": {
        "session_token": "dummy_cookie_session_123"
    }
}

req = urllib.request.Request(
    f"{SERVER_URL}/api/screenshots",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
        "Idempotency-Key": str(uuid.uuid4())
    },
    method="POST"
)

with urllib.request.urlopen(req) as response:
    result = json.loads(response.read().decode("utf-8"))
    print(f"Screenshot URL: {result['image_url']}")
```

---

## Development & Testing

Run locally with Bun:

```bash
# Install dependencies
bun install

# Run type checks
bun check

# Run automated tests
bun run test

# Start development server (needs Chrome or Chromium, and a .env based on .env.example)
bun run src/index.ts
```
