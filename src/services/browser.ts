import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

const CHROME_NAMES = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium", "chrome"];
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const CHROME_ARGS = [
  "--headless=new",
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--disable-background-networking",
  "--no-first-run",
  "--no-default-browser-check",
  "--no-startup-window",
  "--remote-debugging-pipe",
];

type EventListener = (method: string, params: any) => void;

interface PendingCommand {
  sessionId?: string;
  resolve: (result: any) => void;
  reject: (error: Error) => void;
}

export function findChrome(): string | null {
  if (process.env.BUN_CHROME_PATH) return process.env.BUN_CHROME_PATH;
  for (const name of CHROME_NAMES) {
    const path = Bun.which(name);
    if (path) return path;
  }
  return process.platform === "darwin" ? Bun.which(MAC_CHROME) : null;
}

class Browser {
  private nextId = 0;
  private pending = new Map<number, PendingCommand>();
  private listeners = new Map<string, EventListener>();
  private closedError: Error | null = null;
  private cleanup = Promise.withResolvers<void>();

  private constructor(
    private child: ChildProcess,
    private profileDir: string,
    onClose: () => void
  ) {
    const closed = (error: Error) => {
      if (this.closedError) return;
      this.closedError = error;
      for (const command of this.pending.values()) command.reject(error);
      this.pending.clear();
      this.listeners.clear();
      onClose();
      this.child.kill("SIGKILL");
      rm(this.profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        .catch(() => {})
        .then(() => this.cleanup.resolve());
    };

    child.on("error", closed);
    child.on("exit", () => closed(new Error("Browser process exited")));
    this.input.on("error", closed);
    this.output.on("error", closed);

    let chunks: Buffer[] = [];
    this.output.on("data", (data: Buffer) => {
      let start = 0;
      let end = data.indexOf(0);
      while (end !== -1) {
        chunks.push(data.subarray(start, end));
        this.receive(Buffer.concat(chunks).toString("utf8"));
        chunks = [];
        start = end + 1;
        end = data.indexOf(0, start);
      }
      if (start < data.length) chunks.push(data.subarray(start));
    });
  }

  static async launch(onClose: () => void): Promise<Browser> {
    const executable = findChrome();
    if (!executable) throw new Error("Chrome or Chromium executable not found");

    const profileDir = await mkdtemp(join(tmpdir(), "screenshotr-"));
    const child = spawn(executable, [...CHROME_ARGS, `--user-data-dir=${profileDir}`], {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    return new Browser(child, profileDir, onClose);
  }

  private get input(): Writable {
    return this.child.stdio[3] as Writable;
  }

  private get output(): Readable {
    return this.child.stdio[4] as Readable;
  }

  private receive(raw: string): void {
    const message = JSON.parse(raw);
    if (message.id === undefined) {
      this.listeners.get(message.sessionId)?.(message.method, message.params);
      return;
    }

    const command = this.pending.get(message.id);
    if (!command) return;
    this.pending.delete(message.id);
    if (message.error) command.reject(new Error(message.error.message));
    else command.resolve(message.result);
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { sessionId, resolve, reject });
      this.input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  listen(sessionId: string, listener: EventListener): void {
    this.listeners.set(sessionId, listener);
  }

  releaseSession(sessionId: string): void {
    this.listeners.delete(sessionId);
    for (const [id, command] of this.pending) {
      if (command.sessionId !== sessionId) continue;
      this.pending.delete(id);
      command.reject(new Error("Page closed"));
    }
  }

  kill(): Promise<void> {
    this.child.kill("SIGKILL");
    return this.cleanup.promise;
  }
}

let current: Promise<Browser> | null = null;

function getBrowser(): Promise<Browser> {
  if (current) return current;

  const launched: Promise<Browser> = Browser.launch(() => {
    if (current === launched) current = null;
  });
  launched.catch(() => {
    if (current === launched) current = null;
  });
  current = launched;
  return launched;
}

export async function closeBrowser(): Promise<void> {
  const browser = await current?.catch(() => null);
  await browser?.kill();
}

export class Page {
  private closed = false;
  private loaderId = "";
  private onLoad: (() => void) | null = null;

  private constructor(
    private browser: Browser,
    private contextId: string,
    private targetId: string,
    private sessionId: string
  ) {
    browser.listen(sessionId, (method, params) => {
      if (method === "Page.javascriptDialogOpening") {
        this.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
      } else if (
        method === "Page.lifecycleEvent" &&
        params.name === "load" &&
        params.frameId === this.targetId &&
        params.loaderId !== this.loaderId
      ) {
        this.onLoad?.();
      }
    });
  }

  static async open(): Promise<Page> {
    const browser = await getBrowser();
    const { browserContextId } = await browser.send("Target.createBrowserContext", { disposeOnDetach: true });
    try {
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
      const page = new Page(browser, browserContextId, targetId, sessionId);
      await page.send("Page.enable");
      const { frameTree } = await page.send("Page.getFrameTree");
      page.loaderId = frameTree.frame.loaderId;
      await page.send("Page.setLifecycleEventsEnabled", { enabled: true });
      return page;
    } catch (err) {
      browser.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      throw err;
    }
  }

  send(method: string, params: object = {}): Promise<any> {
    if (this.closed) return Promise.reject(new Error("Page closed"));
    return this.browser.send(method, params, this.sessionId);
  }

  async navigate(url: string): Promise<void> {
    const loaded = new Promise<void>(resolve => {
      this.onLoad = resolve;
    });
    const { errorText } = await this.send("Page.navigate", { url });
    if (errorText) throw new Error(errorText);
    await loaded;
  }

  async evaluate(expression: string): Promise<unknown> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, returnByValue: true });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  }

  async screenshot(): Promise<Buffer> {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.browser.releaseSession(this.sessionId);
    this.browser.send("Target.disposeBrowserContext", { browserContextId: this.contextId }).catch(() => {});
  }
}
