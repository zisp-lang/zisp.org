// Runs a zisp session off the page's thread, so a long evaluation leaves
// the page responsive and the page can stop it by ending the worker.
importScripts("zisp.js");

let zisp = null;
let wasmBytes = null;
let logged = [];

console.log = (...items) => {
  logged.push(items.map(String).join(" "));
};

async function start() {
  const response = await fetch("zisp.wasm");
  if (!response.ok) throw new Error(`zisp.wasm: HTTP ${response.status}`);
  wasmBytes = await response.arrayBuffer();
  zisp = globalThis.loadZisp(wasmBytes);
  const version = zisp.evaluate("(lisp-implementation-version)").output.trim().replace(/^"|"$/g, "");
  postMessage({ type: "ready", version });
}

// A trap, such as the browser's own stack running out, leaves the module
// partway through a call it cannot finish, so the session starts over.
onmessage = (event) => {
  logged = [];
  try {
    const result = zisp.evaluate(event.data.text);
    postMessage({ type: "result", ok: result.ok, output: result.output, logged });
  } catch (error) {
    zisp = globalThis.loadZisp(wasmBytes);
    const message = String(error && error.message ? error.message : error);
    postMessage({ type: "result", ok: false, output: message, logged, restarted: true });
  }
};

start().catch((error) => postMessage({ type: "failed", message: String(error && error.message ? error.message : error) }));
