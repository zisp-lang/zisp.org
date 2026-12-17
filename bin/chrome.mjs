// Headless Chrome over the DevTools protocol, and a REPL page driven in it,
// for bin/check-repl.mjs and bin/check-examples.mjs.
//
// CHROME names the browser binary when it is not in the usual place.

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";

const chromePath = env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// Starts Chrome and connects to its page. Errors thrown in the page, and
// errors logged by scripts from `origin`, are collected in pageErrors.
export async function startChrome(origin) {
  const profile = await mkdtemp(join(tmpdir(), "zisp-chrome-"));
  const chrome = spawn(chromePath, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore" });

  let nextId = 1;
  const pending = new Map();
  const pageErrors = [];
  let socket = null;

  async function devtoolsPort() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error("Chrome did not open a DevTools port");
  }

  function send(method, params = {}) {
    const id = nextId++;
    socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }

  async function inPage(source) {
    const reply = await send("Runtime.evaluate", { expression: source, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }

  async function close() {
    socket?.close();
    chrome.kill();
    await new Promise((resolve) => chrome.once("exit", resolve));
    await rm(profile, { recursive: true, force: true });
  }

  try {
    const port = await devtoolsPort();
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        pageErrors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error" &&
                 (!message.params.entry.url || new URL(message.params.entry.url).origin === origin)) {
        pageErrors.push(`${message.params.entry.text} ${message.params.entry.url || ""}`.trim());
      }
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    };
    await new Promise((resolve) => { socket.onopen = resolve; });
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
  } catch (error) {
    await close();
    throw error;
  }

  return { send, inPage, pageErrors, close };
}

// Helpers defined in the page: type text and press Enter, and wait for a
// condition on the transcript.
const replHelpers = `
  window.__check = {
    lines: () => [...document.querySelectorAll("[data-repl-transcript] > div")].map((d) => [d.className, d.textContent]),
    async until(test, what) {
      for (let i = 0; i < 200; i += 1) {
        if (test()) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("timed out waiting for " + what + ": " + document.querySelector("[data-repl-status]").textContent + " " + JSON.stringify(this.lines()));
    },
    async enter(text) {
      const before = this.lines().length;
      const input = document.querySelector("[data-repl-input]");
      input.value = text;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await this.until(() => !document.querySelector("[data-repl]").classList.contains("is-running") && this.lines().length > before + 1, "the result of " + text);
      return this.lines().slice(before + 1);
    },
  };
`;

// Opens the REPL page at `url` and waits for zisp to load. __check in the
// page then enters forms and reads the transcript.
export async function openRepl(chrome, url) {
  await chrome.send("Page.navigate", { url });
  await chrome.inPage(`new Promise((resolve) => document.readyState === "complete" ? resolve() : addEventListener("load", resolve))`);
  await chrome.inPage(replHelpers);
  await chrome.inPage(`__check.until(() => /running in your browser/.test(document.querySelector("[data-repl-status]").textContent), "zisp to load")`);
}
