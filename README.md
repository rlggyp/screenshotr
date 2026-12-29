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
* **Legacy Route Aliases:** `/api/screenshotr` and `/screenshotr/images/:filename` still work, with the new Bearer authentication. See [Migrating from the Rust Version](#migrating-from-the-rust-version).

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
  }
}
```
*(Note: `width`, `height`, `headers`, and `cookies` are optional. Cookies can be formatted as key-value pairs or an array of objects `[{"name": "...", "value": "..."}]`).*

**Responses:**

* **200 OK**
  ```json
  {
    "image_url": "http://localhost:12000/api/screenshots/123e4567-e89b-12d3-a456-426614174000.png"
  }
  ```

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
| `PAGE_LOAD_DELAY_SECS` | `0` | No | Extra delay in seconds after `load` event before capturing |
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

## Migrating from the Rust Version

This service replaces the Rust + Selenium/WebDriver version. The old paths (`/api/screenshotr` and `/screenshotr/images/:filename`) still work, but **existing clients and deployments must be updated**:

| Rust version | Now |
| :--- | :--- |
| Basic Auth + `Signature-256`, `Timestamp`, `Nonce` headers | `Authorization: Bearer <API_KEY>` |
| Nonce replay protection (`replay_protection`) | Removed. The optional `Idempotency-Key` only deduplicates requests |
| Port `12009` | Port `12000` (set `PORT` to change it) |
| `image_url` path `/screenshotr/images/...` | `/api/screenshots/...` |
| `config.yaml` via `CONFIG_FILE` | Environment variables |
| `hmac_secret`, `basic_auth_users` | `API_KEY` |
| `allowed_domains` (any hostname suffix) | `ALLOWED_DOMAINS` (exact domain or its subdomains; private IPv4 addresses and `localhost` are always blocked) |
| `screenshot.page_load_delay_secs` (default `2`) | `PAGE_LOAD_DELAY_SECS` (default `0`) |
| `screenshot.webdriver_url`, `webdriver_capabilities` | Removed. Use `DEFAULT_WINDOW_WIDTH` and `DEFAULT_WINDOW_HEIGHT` for the window size |
| `log4rs.yaml` and log files | stdout/stderr (`docker compose logs`) |
| Automatic click on `#dock-menu-button` | Removed |
| Screenshots kept forever | Deleted after `RETENTION_DAYS` (default `7`) |

> **Warning:** cleanup also runs at startup. If you mount the old `assets` directory, existing screenshots older than `RETENTION_DAYS` are deleted immediately. Back them up first if you need them.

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
