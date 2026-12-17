#!/usr/bin/env node
// Load the /repl page in headless Chrome and check that it evaluates
// Lisp, reports errors, keeps history, and recovers from Stop.
//
//   node bin/check-repl.mjs http://localhost:8765/repl.html
//   node bin/check-repl.mjs https://zisp.org/repl
//
// CHROME names the browser binary when it is not in the usual place.
// SCREENSHOT names a PNG file to save the page to once the checks have run.

import { writeFile } from "node:fs/promises";
import { argv, env, exit } from "node:process";
import { openRepl, startChrome } from "./chrome.mjs";

const url = argv[2];
if (!url) {
  console.error("usage: node bin/check-repl.mjs <url of the repl page>");
  exit(2);
}

const failures = [];
function expect(label, actual, wanted) {
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    failures.push(`${label}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`);
  }
}

const chrome = await startChrome(new URL(url).origin);
const { send, inPage } = chrome;
try {
  await openRepl(chrome, url);

  expect("a value", await inPage(`__check.enter("(+ 1 2)")`), [["repl-output", "3"]]);
  expect("entered code is highlighted", await inPage(
    `[...document.querySelectorAll("[data-repl-transcript] .repl-input")].at(-1).querySelector(".tok-number")?.textContent`), "1");
  expect("code being typed is highlighted", await inPage(`(() => {
    const input = document.querySelector("[data-repl-input]");
    input.value = "(defun f (x) x)";
    input.dispatchEvent(new Event("input"));
    const keyword = document.querySelector("[data-repl-shadow] .tok-keyword")?.textContent;
    input.value = "";
    input.dispatchEvent(new Event("input"));
    return keyword;
  })()`), "defun");
  expect("an unhandled error", await inPage(`__check.enter("(car 5)")`), [["repl-error", "5 is not of type LIST."]]);
  expect("console.log from Lisp", await inPage(`__check.enter('(js:call "console.log" "hello")')`),
    [["repl-log", "hello"], ["repl-output", "NIL"]]);
  expect("a definition lasts", await inPage(`__check.enter("(defun twice (x) (* 2 x))").then(() => __check.enter("(twice 21)"))`),
    [["repl-output", "42"]]);
  expect("deep recursion into a bignum", await inPage(
    `__check.enter("(defun fact (n) (if (< n 2) 1 (* n (fact (1- n)))))").then(() => __check.enter("(length (princ-to-string (fact 1000)))"))`),
    [["repl-output", "2568"]]);
  expect("recursion past the stack signals", await inPage(
    `__check.enter("(handler-case (fact 10000000) (storage-condition () :exhausted))")`),
    [["repl-output", ":EXHAUSTED"]]);
  expect("a trap restarts the session", await inPage(`(async () => {
    await __check.enter("(setf ext:*evaluator-mode* :interpret)");
    await __check.enter("(defun deep (n) (if (= n 0) 0 (1+ (deep (1- n)))))");
    const lines = await __check.enter("(deep 1000000)");
    return lines.map(([kind]) => kind);
  })()`), ["repl-error", "repl-note"]);
  expect("the restarted session has none of the earlier definitions", await inPage(`__check.enter("(fact 5)")`),
    [["repl-error", "The function FACT is undefined."]]);
  expect("history is stored", await inPage(`JSON.parse(localStorage.getItem("zisp-repl-history")).slice(-2)`),
    ["(deep 1000000)", "(fact 5)"]);
  expect("an unbalanced form waits for more", await inPage(`(() => {
    const input = document.querySelector("[data-repl-input]");
    input.value = "(+ 1";
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    const waited = !event.defaultPrevented;
    input.value = "";
    return waited;
  })()`), true);
  expect("up arrow recalls the last entry", await inPage(`(() => {
    const input = document.querySelector("[data-repl-input]");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    const recalled = input.value;
    input.value = "";
    return recalled;
  })()`), "(fact 5)");
  expect("stop ends a loop and restarts the session", await inPage(`(async () => {
    const input = document.querySelector("[data-repl-input]");
    input.value = "(loop)";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 300));
    document.querySelector("[data-repl-stop]").click();
    await __check.until(() => /running in your browser/.test(document.querySelector("[data-repl-status]").textContent), "the restart");
    return __check.lines().at(-1)[0];
  })()`), "repl-note");
  expect("the new session evaluates", await inPage(`__check.enter("(+ 2 2)")`), [["repl-output", "4"]]);
  if (env.SCREENSHOT) {
    await inPage(`__check.enter(document.querySelector('[data-repl-example]:nth-of-type(2)').dataset.replExample)`);
    await inPage(`(() => {
      const input = document.querySelector("[data-repl-input]");
      input.value = '(format nil "~a items" (length *list*)) ; a comment';
      input.dispatchEvent(new Event("input"));
    })()`);
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(env.SCREENSHOT, Buffer.from(shot.data, "base64"));
  }
} catch (error) {
  failures.push(String(error && error.stack ? error.stack : error));
} finally {
  await chrome.close();
}

failures.push(...chrome.pageErrors.map((text) => `page error: ${text}`));
if (failures.length > 0) {
  console.error(failures.join("\n"));
  exit(1);
}
console.log("repl: every check passed");
