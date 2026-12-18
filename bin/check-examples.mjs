#!/usr/bin/env node
// Run every example on the built home page and compare what it prints with
// the output the page shows under it.
//
//   blogin build && node bin/check-examples.mjs
//   ZISP_DIR=/path/to/zisp node bin/check-examples.mjs
//
// ZISP_DIR is a zisp checkout with zig-out/bin/zisp built, by default
// ~/workspace/zig/zisp. The Zig examples depend on that checkout, and
// limits.lisp runs `zig`, so Zig 0.17.1 is on PATH.
//
// An example is an element with data-example and data-run. Inside it,
// data-file bodies are written to a scratch directory under their names,
// and data-output or data-transcript holds what the page shows:
//
//   lisp      `zisp <file>` prints data-output
//   shell     each "$ " line of data-transcript runs in bash, and its output
//             follows it
//   zig       as shell, with `zig fetch --save` replaced by a build.zig.zon
//             whose zisp dependency is ZISP_DIR
//   browser   each "* " line of data-transcript is entered in the /repl page,
//             and the REPL's output follows it

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { env, exit } from "node:process";
import { crc32 } from "node:zlib";
import { openRepl, startChrome } from "./chrome.mjs";

const site = resolve(dirname(new URL(import.meta.url).pathname), "..");
const zispDir = resolve(env.ZISP_DIR || join(homedir(), "workspace/zig/zisp"));
const zispBin = join(zispDir, "zig-out/bin");

function decode(text) {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replace(/&amp;/g, "&");
}

function examplesIn(page) {
  const starts = [...page.matchAll(/data-example="([^"]+)" data-run="([^"]+)"/g)];
  return starts.map((start, index) => {
    const segment = page.slice(start.index, starts[index + 1]?.index ?? page.length);
    const example = { name: start[1], run: start[2], files: [], shown: null };
    for (const body of segment.matchAll(/<div class="terminal-body" (data-file="([^"]+)"|data-output|data-transcript)[^>]*><code>([\s\S]*?)<\/code><\/div>/g)) {
      const text = decode(body[3]) + "\n";
      if (body[2]) example.files.push({ path: body[2], text });
      else if (example.shown === null) example.shown = text;
    }
    return example;
  });
}

function shell(command, directory) {
  return execFileSync("bash", ["-c", command], {
    cwd: directory,
    env: { ...env, PATH: `${zispBin}:${env.PATH}` },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function writeZon(directory, name) {
  const fingerprint = ((BigInt(crc32(name)) << 32n) | 1n).toString(16);
  await writeFile(join(directory, "build.zig.zon"), `.{
    .name = .${name},
    .version = "0.0.0",
    .fingerprint = 0x${fingerprint},
    .minimum_zig_version = "0.17.1",
    .dependencies = .{
        .zisp = .{ .path = "${relative(directory, zispDir)}" },
    },
    .paths = .{""},
}
`);
}

async function runTranscript(example, directory) {
  let actual = "";
  for (const line of example.shown.split("\n")) {
    if (!line.startsWith("$ ")) continue;
    const command = line.slice(2);
    actual += `${line}\n`;
    if (example.run === "zig" && command.startsWith("zig fetch --save ")) {
      await writeZon(directory, example.name);
    } else {
      actual += shell(command, directory);
    }
  }
  return actual;
}

const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css" };

function serve(root) {
  const server = createServer(async (request, response) => {
    try {
      const path = join(root, decodeURIComponent(new URL(request.url, "http://localhost").pathname));
      if (!path.startsWith(root)) throw new Error("outside the site");
      const body = await readFile(path);
      response.writeHead(200, { "content-type": types[extname(path)] || "application/octet-stream" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(server)));
}

// The narrowest widths with one column and with two, and wider ones.
const desktopWidths = [921, 1200, 1201, 1280, 1920];

// The pages with code blocks: the examples on the home page and the
// commands on the install page.
const codePages = ["index.html", "install.html"];

async function codeOverflow(chrome, origin) {
  const overflows = [];
  for (const page of codePages) overflows.push(...await pageOverflow(chrome, origin, page));
  return overflows;
}

async function pageOverflow(chrome, origin, page) {
  const overflows = [];
  await chrome.send("Page.navigate", { url: `${origin}/${page}` });
  for (const width of desktopWidths) {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const wide = await chrome.inPage(`(async () => {
      await new Promise((resolve) => document.readyState === "complete" ? resolve() : addEventListener("load", resolve));
      await document.fonts.ready;
      return [...document.querySelectorAll(".terminal-body")]
        .filter((body) => body.scrollWidth > body.clientWidth)
        .map((body) => {
          const example = body.closest("[data-example]")?.dataset.example || "${page}";
          const longest = Math.max(...body.textContent.split("\\n").map((line) => line.length));
          const fits = Math.floor(longest * body.clientWidth / body.scrollWidth);
          return \`\${example} \${body.dataset.file || "output"}: \${longest} columns where \${fits} fit\`;
        });
    })()`);
    for (const text of wide) overflows.push(`${text}, at ${width} pixels wide`);
  }
  return overflows;
}

async function runInBrowser(examples) {
  const server = await serve(join(site, "public"));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const chrome = await startChrome(origin);
  const results = new Map();
  try {
    for (const example of examples) {
      await openRepl(chrome, `${origin}/repl.html`);
      let actual = "";
      for (const line of example.shown.split("\n")) {
        if (!line.startsWith("* ")) continue;
        const lines = await chrome.inPage(`__check.enter(${JSON.stringify(line.slice(2))})`);
        actual += `${line}\n` + lines.map(([, text]) => `${text}\n`).join("");
      }
      results.set(example.name, actual);
    }
    results.overflows = await codeOverflow(chrome, origin);
  } finally {
    await chrome.close();
    server.close();
  }
  if (chrome.pageErrors.length > 0) throw new Error(chrome.pageErrors.join("\n"));
  return results;
}

const page = await readFile(join(site, "public/index.html"), "utf8");
const examples = examplesIn(page);
const failures = [];
// Zig resolves a dependency path from the build root's real path, and the
// system temp directory on macOS is reached through a symbolic link.
const scratch = await realpath(await mkdtemp(join(tmpdir(), "zisp-examples-")));

try {
  const browserResults = await runInBrowser(examples.filter((example) => example.run === "browser"));
  failures.push(...browserResults.overflows);

  for (const example of examples) {
    const directory = join(scratch, example.name);
    await mkdir(directory, { recursive: true });
    for (const file of example.files) {
      await mkdir(dirname(join(directory, file.path)), { recursive: true });
      await writeFile(join(directory, file.path), file.text);
    }

    let actual;
    try {
      if (example.shown === null) throw new Error("the page shows no output for it");
      if (example.run === "lisp") actual = shell(`zisp ${example.files[0].path}`, directory);
      else if (example.run === "shell" || example.run === "zig") actual = await runTranscript(example, directory);
      else if (example.run === "browser") actual = browserResults.get(example.name);
      else throw new Error(`unknown data-run "${example.run}"`);
    } catch (error) {
      failures.push(`${example.name}: ${error.stderr || error.message}`);
      continue;
    }

    if (actual === example.shown) console.log(`ok ${example.name}`);
    else failures.push(`${example.name}: the page shows\n${example.shown}but running it prints\n${actual}`);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}

if (examples.length === 0) failures.push("public/index.html has no examples");
if (failures.length > 0) {
  console.error(failures.join("\n"));
  exit(1);
}
console.log(`examples: all ${examples.length} print what the page shows`);
