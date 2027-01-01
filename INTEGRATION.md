# Integration Guide: Screenshotr API

This guide is for backend, frontend, and DevOps engineers integrating services with `screenshotr`.

---

## 1. Quick Overview

- **Base URL:** `http://<host>:12000` (or reverse proxy URL)
- **Protocol:** HTTP/JSON
- **Authentication:** Bearer token via `Authorization: Bearer <API_KEY>` header.
- **Image Lifecycle:** Generated screenshots are retained on the server for **7 days** by default (`RETENTION_DAYS=7`). If your system requires permanent storage, upload the resulting image to an S3/GCS bucket upon receipt.

---

## 2. API Contract

### Capture Screenshot: `POST /api/screenshots`

#### Required Headers
| Header | Value | Description |
| :--- | :--- | :--- |
| `Authorization` | `Bearer <API_KEY>` | Service authentication token. |
| `Content-Type` | `application/json` | Must be JSON. |
| `Idempotency-Key` | `<UUID>` *(Optional)* | Unique key per request. Prevents duplicate browser rendering on network retries or concurrent clicks. |

#### Request Payload
```json
{
  "url": "https://dashboard.example.com/reports/123",
  "width": 1920,
  "height": 1200,
  "headers": {
    "Authorization": "Bearer internal-service-token",
    "X-Tenant-ID": "tenant-abc"
  },
  "cookies": {
    "session_id": "session-cookie-value"
  },
  "wait_for": "table tbody tr",
  "delay": 5
}
```

| Field | Type | Required? | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `url` | `string` | **Yes** | - | Fully qualified HTTP/HTTPS URL. Must match configured `ALLOWED_DOMAINS`. |
| `width` | `number` | No | `1920` | Viewport width in pixels (1 - 16384). |
| `height` | `number` | No | `1200` | Viewport height in pixels (1 - 16384). |
| `headers` | `Record<string, string>` | No | - | Custom HTTP headers injected into the browser request (e.g. for internal auth). |
| `cookies` | `Record<string, string>` or `Array<CookieObject>` | No | - | Cookies to inject before loading the page. Key-value pairs are bound to `url`. |
| `wait_for` | `string` | No | - | CSS selector. Captures as soon as it matches, or when `delay` runs out. |
| `delay` | `number` | No | Server setting | Seconds to wait after page load: the maximum with `wait_for`, the full wait without it. Must be lower than the server timeout. |

*Cookie Object format (if using detailed array):*
```json
[
  {
    "name": "session_id",
    "value": "xyz",
    "domain": ".example.com",
    "path": "/",
    "httpOnly": true,
    "secure": true
  }
]
```

#### Success Response (`200 OK`)
```json
{
  "image_url": "http://localhost:12000/api/screenshots/3fa85f64-5717-4562-b3fc-2c963f66afa6.png",
  "ready": true
}
```

`ready` is only present when `wait_for` was sent. `false` means the selector did not appear in time and the image may be incomplete. To try again, use a new `Idempotency-Key`; the old key returns the same image.

#### Error Responses
| HTTP Status | Reason | Client Action |
| :--- | :--- | :--- |
| `400 Bad Request` | Missing `url`, malformed JSON, or invalid `wait_for` or `delay`. | Check request body format. |
| `401 Unauthorized`| Missing or invalid `Bearer` token. | Verify `API_KEY`. |
| `403 Forbidden` | Target URL is a private IP (`127.*`, `10.*`, `172.16-31.*`, `192.168.*`, `169.254.*`, `localhost`) or domain is not in `ALLOWED_DOMAINS`. | Request access to add domain to `ALLOWED_DOMAINS` in server config. |
| `500 Internal Server Error` | Target URL timed out (>30s) or Chromium failed to render page. | Retry with backoff. Check if target page is accessible. |

---

### Fetch Screenshot Image: `GET /api/screenshots/:filename`

- **Public Endpoint:** Does not require the `Authorization` header.
- **Cache-Control:** Returns `public, max-age=31536000, immutable`. Browsers and CDNs cache the response indefinitely because UUID filenames never change.
- **Content-Type:** `image/png`.

---

## 3. Best Practices for Integrators

### 1. Always Send `Idempotency-Key` on Retries
If your HTTP client or queue worker has an automatic retry mechanism, generate a UUID for the task and pass it in the `Idempotency-Key` header:
```http
Idempotency-Key: c9b8e21a-4d2b-4e89-9b48-9189d9e60241
```
- If the first attempt is still rendering when the retry arrives, the second request will wait for the first to complete and share the result.
- If the first attempt completed, the second request receives the cached `image_url` instantly without running Chromium again.

### 2. Timeouts
- Server-side execution timeout is **30 seconds** (`NAVIGATION_TIMEOUT_SECS=30`).
- Configure your client's HTTP timeout to at least **35-40 seconds** to avoid dropping connections before the server finishes rendering.

### 3. Long-term Storage
Images on this service are automatically deleted after **7 days**.
If you need persistent screenshots (e.g. invoices, user uploads, audit trails):
```text
Client -> POST /api/screenshots -> Receives image_url
Client -> GET image_url -> Streams PNG to your S3 bucket
Client -> Saves S3 URL in your database
```

---

## 4. Code Examples

### TypeScript / Node.js (`fetch`)
```typescript
import { randomUUID } from "node:crypto";

interface ScreenshotResponse {
  image_url: string;
}

export async function takeScreenshot(url: string): Promise<string> {
  const res = await fetch("http://localhost:12000/api/screenshots", {
    method: "POST",
    headers: {
      "Authorization": "Bearer your_secret_bearer_token",
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({
      url,
      width: 1920,
      height: 1080,
      headers: {
        "X-Internal-Token": "secret",
      },
    }),
  });

  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({}));
    throw new Error(`Screenshot failed [${res.status}]: ${JSON.stringify(errorBody)}`);
  }

  const data = (await res.json()) as ScreenshotResponse;
  return data.image_url;
}
```

### Python (`requests`)
```python
import uuid
import requests

SCREENSHOTR_URL = "http://localhost:12000/api/screenshots"
API_KEY = "your_secret_bearer_token"

def capture_url(target_url: str) -> str:
    response = requests.post(
        SCREENSHOTR_URL,
        headers={
            "Authorization": f"Bearer {API_KEY}",
            "Idempotency-Key": str(uuid.uuid4()),
        },
        json={
            "url": target_url,
            "width": 1280,
            "height": 720,
            "cookies": {
                "session": "auth_cookie_val"
            }
        },
        timeout=40
    )
    response.raise_for_status()
    return response.json()["image_url"]
```

### Go (`net/http`)
```go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
)

type RequestPayload struct {
	URL    string            `json:"url"`
	Width  int               `json:"width,omitempty"`
	Height int               `json:"height,omitempty"`
	Headers map[string]string `json:"headers,omitempty"`
}

type ResponsePayload struct {
	ImageURL string `json:"image_url"`
}

func Capture(targetURL string) (string, error) {
	payload := RequestPayload{
		URL:    targetURL,
		Width:  1920,
		Height: 1080,
	}
	body, _ := json.Marshal(payload)

	req, _ := http.NewRequest("POST", "http://localhost:12000/api/screenshots", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer your_secret_bearer_token")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", uuid.New().String())

	client := &http.Client{Timeout: 40 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("unexpected status: %d", resp.StatusCode)
	}

	var res ResponsePayload
	json.NewDecoder(resp.Body).Decode(&res)
	return res.ImageURL, nil
}
```

### cURL
```bash
curl -X POST http://localhost:12000/api/screenshots \
  -H "Authorization: Bearer your_secret_bearer_token" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://rlggyp.com",
    "width": 1920,
    "height": 1080
  }'
```
