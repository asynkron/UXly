import { spawn } from "node:child_process";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

function playwrightCacheRoots() {
  const roots = [
    join(homedir(), "Library", "Caches", "ms-playwright"),
    join(homedir(), ".cache", "ms-playwright"),
  ];
  if (process.env.LOCALAPPDATA) roots.push(join(process.env.LOCALAPPDATA, "ms-playwright"));
  return roots;
}

async function playwrightChromiumCandidates() {
  const candidates = [];
  for (const cacheRoot of playwrightCacheRoots()) {
    try {
      const installs = (await readdir(cacheRoot, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && entry.name.startsWith("chromium-"))
        .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
      for (const install of installs) {
        const root = join(cacheRoot, install.name);
        candidates.push(
          join(root, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(root, "chrome-mac", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(root, "chrome-linux", "chrome"),
          join(root, "chrome-linux64", "chrome"),
          join(root, "chrome-win64", "chrome.exe")
        );
      }
    } catch {
      // Playwright is optional.
    }
  }
  return candidates;
}

export async function findChromium(explicitPath) {
  const candidates = [
    explicitPath,
    process.env.CHROME_PATH,
    ...(await playwrightChromiumCandidates()),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next platform-specific location.
    }
  }
  throw new Error("Chrome/Chromium not found. Set CHROME_PATH or pass --chrome <path>.");
}

export async function launchChromium({
  executable,
  profileDirectory,
  headed = false,
  width = 1440,
  height = 900,
  timeoutMs = 10_000,
  extraArgs = [],
}) {
  const args = [
    ...(headed ? [] : ["--headless=new"]),
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--force-color-profile=srgb",
    "--remote-debugging-port=0",
    `--window-size=${width},${height}`,
    `--user-data-dir=${profileDirectory}`,
    ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
    ...extraArgs,
    "about:blank",
  ];
  const chrome = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"] });

  return await new Promise((resolvePromise, reject) => {
    let stderr = "";
    let settled = false;
    const finishWithError = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (chrome.exitCode === null) chrome.kill("SIGTERM");
      reject(error);
    };
    const timeout = setTimeout(() => {
      finishWithError(new Error(`Chromium did not expose CDP within ${timeoutMs}ms. ${stderr}`));
    }, timeoutMs);

    chrome.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-20_000);
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match || settled) return;
      settled = true;
      clearTimeout(timeout);
      resolvePromise({ process: chrome, webSocketUrl: match[1] });
    });
    chrome.once("exit", (code) => {
      // A Chrome helper can inherit the pipe and keep the CLI alive after exit.
      chrome.stderr.destroy();
      finishWithError(new Error(`Chromium exited before CDP was ready (code ${code}). ${stderr}`));
    });
    chrome.once("error", finishWithError);
  });
}

export async function resolveCdpWebSocket(endpoint) {
  if (/^wss?:\/\//i.test(endpoint)) return endpoint;
  const base = endpoint.replace(/\/$/, "");
  const response = await fetch(`${base}/json/version`);
  if (!response.ok) throw new Error(`CDP endpoint returned HTTP ${response.status}: ${base}`);
  const version = await response.json();
  if (!version.webSocketDebuggerUrl) throw new Error(`No webSocketDebuggerUrl at ${base}/json/version`);
  return version.webSocketDebuggerUrl;
}

export class CdpClient {
  constructor(url) {
    if (typeof WebSocket === "undefined") {
      throw new Error("UXly requires Node.js 22 or newer (global WebSocket is unavailable).");
    }
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (!message.id) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    };
    this.socket.onclose = () => {
      for (const request of this.pending.values()) request.reject(new Error("CDP connection closed"));
      this.pending.clear();
    };
  }

  async ready() {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise((resolvePromise, reject) => {
      this.socket.onopen = resolvePromise;
      this.socket.onerror = () => reject(new Error("Could not connect to Chrome DevTools Protocol"));
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      this.socket.send(JSON.stringify(message));
    });
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close();
  }
}

export async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
  }, sessionId);
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  }
  return response.result.value;
}

export async function waitForProcessExit(child, timeoutMs = 5_000) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolvePromise) => {
    const timeout = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGTERM");
      resolvePromise();
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolvePromise();
    });
  });
}

export const delay = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
