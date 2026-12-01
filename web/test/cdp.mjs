// Minimal Chrome DevTools Protocol client for the browser tests. It uses Node built-ins only:
// it starts a Chrome or Edge process, attaches to its page target over WebSocket and sends
// Input, Runtime, Page and Emulation commands.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Path of a Chrome or Edge executable, or null. BROWSER_PATH wins when set; it must name an
 * existing file, otherwise this throws.
 */
export function findBrowser() {
  if (process.env.BROWSER_PATH) {
    if (!existsSync(process.env.BROWSER_PATH)) {
      throw new Error(`BROWSER_PATH does not exist: ${process.env.BROWSER_PATH}`);
    }
    return process.env.BROWSER_PATH;
  }
  const candidates = [];
  if (process.platform === "win32") {
    const bases = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA];
    for (const rel of ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"]) {
      for (const base of bases) {
        if (base) candidates.push(join(base, rel));
      }
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge");
  }
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** Resolves with the DevTools port the browser prints on stderr. */
function readDevToolsPort(proc) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let settled = false;
    let timer = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    timer = setTimeout(() => settle(reject, new Error("browser reported no DevTools port within 20 s")), 20_000);
    proc.once("error", (err) => settle(reject, err));
    proc.once("exit", (code) => settle(reject, new Error(`browser exited with code ${code} before reporting a port`)));
    proc.stderr.on("data", (chunk) => {
      if (settled) return;
      buffer += chunk.toString();
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buffer);
      if (match) settle(resolve, Number(match[1]));
    });
  });
}

/** The first page target whose URL starts with file:, polled until it exists. */
async function fileTarget(port) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => []);
    const page = targets.find((t) => t.type === "page" && t.url.startsWith("file:"));
    if (page) return page;
    if (Date.now() > deadline) throw new Error("the browser opened no file: page target");
    await sleep(50);
  }
}

/**
 * Starts the browser on `url` at the given viewport size and attaches to its page. The returned
 * handle is closed with close().
 */
export async function launch({ url, width, height }) {
  const exe = findBrowser();
  if (!exe) throw new Error("no Chrome or Edge found; set BROWSER_PATH to a browser executable");
  const profile = mkdtempSync(join(tmpdir(), "browser-profile-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    `--window-size=${width},${height}`,
  ];
  if (process.platform === "linux") args.push("--no-sandbox");
  args.push(url);

  const proc = spawn(exe, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  const port = await readDevToolsPort(proc);
  const target = await fileTarget(port);
  const { webSocketDebuggerUrl: browserUrl } = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("could not open the DevTools socket")), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  const errors = [];

  function listen(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method).delete(fn);
  }

  function nextEvent(method) {
    return new Promise((resolve, reject) => {
      const off = listen(method, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
      const timer = setTimeout(() => {
        off();
        reject(new Error(`no ${method} event within 10 s`));
      }, 10_000);
    });
  }

  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
      return;
    }
    for (const fn of [...(listeners.get(message.method) ?? [])]) fn(message.params);
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { method, resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  listen("Runtime.exceptionThrown", (params) => {
    const d = params.exceptionDetails;
    errors.push(d.exception?.description ?? d.text);
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });

  /** Evaluates `fn(...args)` in the page and returns its JSON-serialisable result. */
  async function evaluate(fn, ...args) {
    const reply = await send("Runtime.evaluate", {
      expression: `(${fn.toString()})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.exceptionDetails) {
      const d = reply.exceptionDetails;
      throw new Error(`page evaluation failed: ${d.exception?.description ?? d.text}`);
    }
    return reply.result.value;
  }

  /** Polls `fn(...args)` every 25 ms until it returns a truthy value; 5 s at most. */
  async function waitFor(fn, ...args) {
    const deadline = Date.now() + 5_000;
    for (;;) {
      const value = await evaluate(fn, ...args);
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`waitFor timed out after 5 s: ${fn.toString()}`);
      await sleep(25);
    }
  }

  /** A mouse click at page coordinates; `button` is "left" or "right". */
  async function click(x, y, button = "left") {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const buttons = button === "right" ? 2 : 1;
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons, clickCount: 1 });
  }

  /** Moves the mouse without a button, so hover-only controls such as row actions appear. */
  async function move(x, y) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }

  const KEYS = {
    Enter: { code: "Enter", keyCode: 13, text: "\r" },
    " ": { code: "Space", keyCode: 32, text: " " },
    Escape: { code: "Escape", keyCode: 27 },
    ArrowDown: { code: "ArrowDown", keyCode: 40 },
    ArrowUp: { code: "ArrowUp", keyCode: 38 },
    End: { code: "End", keyCode: 35 },
    F10: { code: "F10", keyCode: 121 },
    ContextMenu: { code: "ContextMenu", keyCode: 93 },
  };

  /** One key press. `key` is a name from KEYS; `shift` adds the Shift modifier. */
  async function press(key, { shift = false } = {}) {
    const spec = KEYS[key];
    if (!spec) throw new Error(`no key spec for ${key}`);
    const modifiers = shift ? 8 : 0;
    const base = { key, code: spec.code, windowsVirtualKeyCode: spec.keyCode, modifiers };
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: spec.text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  /** Inserts text at the focused element. */
  async function type(text) {
    await send("Input.insertText", { text });
  }

  async function reload() {
    const loaded = nextEvent("Page.loadEventFired");
    await send("Page.reload");
    await loaded;
  }

  async function close() {
    const exited = proc.exitCode !== null || proc.signalCode !== null
      ? Promise.resolve()
      : new Promise((resolve) => proc.once("exit", resolve));
    ws.close();
    // Browser.close lets the browser stop its helper processes and finish writing the profile. After a kill, helpers kept writing into the profile on macOS and the removal failed.
    const browserSocket = new WebSocket(browserUrl);
    browserSocket.addEventListener("open", () => browserSocket.send(JSON.stringify({ id: 1, method: "Browser.close" })));
    browserSocket.addEventListener("error", () => {});

    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, 5_000, "timeout");
    });
    const outcome = await Promise.race([exited.then(() => "exited"), timeout]);
    clearTimeout(timer);
    if (outcome === "timeout") {
      proc.kill();
      await exited;
    }

    // The profile is in the OS temp directory. A helper process that is still exiting can hold a file in it; the directory then stays behind and the tests do not fail for it.
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
  }

  return { errors, evaluate, waitFor, click, move, press, type, reload, close };
}
