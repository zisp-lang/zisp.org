---
title: "Guide: zisp in a web page"
slug: guide-web-page
order: 4
description: "A web page that runs zisp compiled to WebAssembly, with Lisp that reads data from JavaScript and fills in a table through js:call."
toc: true
---
This guide builds `stock.html`, a page that runs zisp in the browser.
Lisp in the page asks JavaScript for an inventory list, totals it, and
calls JavaScript functions that fill in an HTML table. Changing a number
in the page calls back into Lisp, which redraws the table.

The page is built from the files in `examples/wasm-repl/` in the zisp
repository, the browser REPL that `zig build wasm` produces.
[WebAssembly](/docs/wasm) describes the builds, and
[JavaScript interop](/docs/wasm-interop) the `js:call` bridge.

## Building zisp for the browser

### zig build wasm

`zig build wasm` compiles zisp for `wasm32-freestanding` and writes the
REPL page into `zig-out/web/`:

```sh
zig build wasm
```

```sh
$ ls -lh zig-out/web
total 5224
-rw-r--r--@ 1 gd  staff   2.9K Oct 27 22:13 index.html
-rw-r--r--@ 1 gd  staff   1.5M Nov 25 21:24 zisp-wasm.js
-rw-r--r--@ 1 gd  staff   2.2K Oct 27 22:13 zisp.js
-rwxr-xr-x@ 1 gd  staff   1.1M Nov 25 21:24 zisp.wasm
```

| File | What it is |
| --- | --- |
| `zisp.wasm` | zisp as a WebAssembly module |
| `zisp-wasm.js` | the same module as base64 in a script, which sets `globalThis.zispWasm` to its bytes and `globalThis.zispDemo` to the demo's Lisp |
| `zisp.js` | the loader, `globalThis.loadZisp`, copied from `examples/wasm-repl/` |
| `index.html` | the REPL page |

`zisp-wasm.js` carries the module inside a script, so a page opened
from disk with a `file://` URL loads it with a `<script>` tag and no
`fetch`.

### The repository's check

`tests/run-wasm-repl.mjs` runs the REPL's demo through `zisp.js` under
Node. `zig build wasm-test` runs it, and it can be run on its own:

```sh
$ node tests/run-wasm-repl.mjs zig-out/web/zisp.wasm
wasm repl: every check passed
```

## The loader

`loadZisp` in `zisp.js` instantiates the module with one import,
`env.zisp_js_call`, which is how `js:call` reaches JavaScript. It
returns an object with one method:

```js
  return {
    // Every form in `text` is read, evaluated and printed, as at the REPL.
    // `ok` is false when a form could not be read or evaluated. The output
    // then ends with the error's report, and the forms after it are unread.
    evaluate(text) {
      const [pointer, length] = writeText(text);
      const status = zisp.zisp_eval(pointer, length);
      zisp.zisp_free(pointer, length);
      return {
        ok: status === 0,
        output: readText(zisp.zisp_output_ptr(), zisp.zisp_output_len()),
      };
    },
  };
```

`evaluate` is the way into Lisp from JavaScript, and `js:call` the way
out. Definitions made by one `evaluate` call stay for the next, since
the session lasts as long as the page.

## The page

### Data and the functions Lisp calls

The inventory is JSON in a `<script type="application/json">` element.
The browser does not run a script of that type, and its text is there
for the page to read:

```html
<script type="application/json" id="inventory">
[
  {"sku": "B-1042", "name": "Hex bolt M6x20", "quantity": 120, "cents": 15},
  {"sku": "N-2210", "name": "Hex nut M6", "quantity": 340, "cents": 4},
  {"sku": "W-0310", "name": "Flat washer M6", "quantity": 85, "cents": 2},
  {"sku": "S-7781", "name": "Wood screw 4x40", "quantity": 12, "cents": 9},
  {"sku": "H-5520", "name": "Door hinge 75mm", "quantity": 6, "cents": 325}
]
</script>
```

Values cross between Lisp and JavaScript as JSON, so Lisp cannot hold a
DOM element. The page puts the DOM work in functions on a global
`stock` object, and Lisp calls them by name:

```js
  globalThis.stock = {
    items: () => JSON.parse(document.getElementById("inventory").textContent),
    minimum: () => Number(minimum.value),
    clearRows: () => { rows.textContent = ""; },
    addRow(sku, name, quantity, value, low) {
      const row = rows.insertRow();
      row.className = low ? "low" : "";
      for (const text of [sku, name, quantity, value]) row.insertCell().textContent = text;
      row.cells[2].className = row.cells[3].className = "number";
    },
    setTotals(quantity, value) {
      document.getElementById("total-quantity").textContent = quantity;
      document.getElementById("total-value").textContent = value;
    },
  };
```

### The Lisp

The Lisp goes in a `<script type="text/x-lisp">` element, which the
browser also leaves alone. `(js:call "stock.items")` returns the JSON
array as a vector, and each object in it as an association list with
string keys, so `field` looks a key up with `string=`. A Lisp `T` goes to
JavaScript as `true` and `:false` as `false`:

```lisp
(defun field (item key)
  (cdr (assoc key item :test #'string=)))

(defun item-value (item)
  (* (field item "quantity") (field item "cents")))

(defun dollars (cents)
  (format nil "~D.~2,'0D" (floor cents 100) (mod cents 100)))

(defun render ()
  (let ((items (js:call "stock.items"))
        (minimum (js:call "stock.minimum")))
    (js:call "stock.clearRows")
    (loop for item across items
          for quantity = (field item "quantity")
          do (js:call "stock.addRow" (field item "sku") (field item "name") quantity
                      (dollars (item-value item))
                      (if (< quantity minimum) t :false)))
    (js:call "stock.setTotals"
             (reduce #'+ items :key (lambda (item) (field item "quantity")))
             (dollars (reduce #'+ items :key #'item-value)))
    (let ((low (count-if (lambda (item) (< (field item "quantity") minimum)) items)))
      (js:call "console.log" (format nil "~D of ~D items below ~D" low (length items) minimum))
      low)))

(render)
```

### Start zisp and call into Lisp

The page loads `zisp-wasm.js` and `zisp.js`, starts zisp, and evaluates
the Lisp. The `input` listener calls `(render)` again each time the
minimum changes:

```js
  const zisp = globalThis.loadZisp(globalThis.zispWasm);
  const loaded = zisp.evaluate(document.getElementById("program").textContent);
  console.log(loaded.output);
  minimum.addEventListener("input", () => console.log(zisp.evaluate("(render)").output));
```

## Running the Lisp under Node

### One directory for the page

The page and its runner share a directory. Copy the three files from
`zig-out/web/` into it next to `stock.html` and `run-stock.mjs`:

```sh
$ cp zig-out/web/zisp-wasm.js zig-out/web/zisp.js zig-out/web/zisp.wasm stock-page/
$ ls stock-page
run-stock.mjs
stock.html
zisp-wasm.js
zisp.js
zisp.wasm
```

The page uses `zisp-wasm.js` and `zisp.js`. The Node runner uses
`zisp.js` and `zisp.wasm`. The commands below run in `stock-page/`.

### The runner

The Lisp can be tried without a browser. `run-stock.mjs` imports the
same `zisp.js`, reads the Lisp and the JSON out of `stock.html`, and
defines a `stock` object whose functions print their arguments:

```js
// Runs the Lisp in stock.html under Node, with a stock object that
// prints each call instead of changing a page. A fourth argument is
// more Lisp, evaluated after the page's.
import { readFile } from "node:fs/promises";
import { argv } from "node:process";
import "./zisp.js";

const [wasmPath, pagePath, minimum = "10", extra = ""] = argv.slice(2);
const page = await readFile(pagePath, "utf8");
const scriptText = (id) =>
  page.match(new RegExp(`<script [^>]*id="${id}">([\\s\\S]*?)</script>`))[1];

globalThis.stock = {
  items: () => JSON.parse(scriptText("inventory")),
  minimum: () => Number(minimum),
  clearRows: () => console.log("clearRows"),
  addRow: (...cells) => console.log("addRow", JSON.stringify(cells)),
  setTotals: (...cells) => console.log("setTotals", JSON.stringify(cells)),
};

const zisp = globalThis.loadZisp(await readFile(wasmPath));
const result = zisp.evaluate(scriptText("program") + extra);
console.log(`ok: ${result.ok}`);
process.stdout.write(result.output);
```

### Run it

The calls print as Lisp makes them. `evaluate` returns the REPL's
output when every form is done, so it prints last: each `defun`'s name,
then the value of `(render)`:

```sh
$ node run-stock.mjs zisp.wasm stock.html
clearRows
addRow ["B-1042","Hex bolt M6x20",120,"18.00",false]
addRow ["N-2210","Hex nut M6",340,"13.60",false]
addRow ["W-0310","Flat washer M6",85,"1.70",false]
addRow ["S-7781","Wood screw 4x40",12,"1.08",false]
addRow ["H-5520","Door hinge 75mm",6,"19.50",true]
setTotals [563,"53.88"]
1 of 5 items below 10
ok: true
FIELD
ITEM-VALUE
DOLLARS
RENDER
1
```

With a minimum of 5, no row is marked low:

```sh
$ node run-stock.mjs zisp.wasm stock.html 5
clearRows
addRow ["B-1042","Hex bolt M6x20",120,"18.00",false]
addRow ["N-2210","Hex nut M6",340,"13.60",false]
addRow ["W-0310","Flat washer M6",85,"1.70",false]
addRow ["S-7781","Wood screw 4x40",12,"1.08",false]
addRow ["H-5520","Door hinge 75mm",6,"19.50",false]
setTotals [563,"53.88"]
0 of 5 items below 5
ok: true
FIELD
ITEM-VALUE
DOLLARS
RENDER
0
```

### Values and errors across the bridge

The fourth argument adds forms after the page's. A JSON object arrives
as an association list. A JavaScript function that does not exist
signals an `error` whose message starts with `JavaScript: `, and a Lisp
value JSON cannot hold, such as a symbol, signals a `type-error` before
the call is made:

```sh
$ node run-stock.mjs zisp.wasm stock.html 10 '
(aref (js:call "stock.items") 0)
(js:call "stock.minimum")
(handler-case (js:call "stock.removeRow" 1) (error (e) (princ-to-string e)))
(handler-case (js:call "stock.addRow" (quote bolts)) (type-error (e) (princ-to-string e)))
(js:call "JSON.stringify" (vector 1 "B-1042" :false nil))' | tail -5
(("sku" . "B-1042") ("name" . "Hex bolt M6x20") ("quantity" . 120) ("cents" . 15))
10
"JavaScript: stock.removeRow is not a function"
"BOLTS is not of type (OR BOOLEAN (EQL :FALSE) CHARACTER STRING REAL LIST VECTOR)."
"[1,\"B-1042\",false,null]"
```

An error with no handler stops the `evaluate` call at that form. The
forms after it are not read, `ok` is false, and the output ends with the
error's report. The second `(render)` below does not run:

```sh
$ node run-stock.mjs zisp.wasm stock.html 10 '
(car 5)
(render)' | tail -8
1 of 5 items below 10
ok: false
FIELD
ITEM-VALUE
DOLLARS
RENDER
1
5 is not of type LIST.
```

## Opening the page

Open `stock-page/stock.html` in a browser. No web server is needed.

Chrome's headless mode loads the page from disk and prints the DOM after
the scripts have run. A fresh `--user-data-dir` keeps it away from your
own Chrome profile. The table body and footer Lisp filled in:

```sh
$ "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    --headless --disable-gpu --user-data-dir="$(mktemp -d)" \
    --dump-dom "file://$PWD/stock.html" 2>/dev/null \
  | sed -n '/<tbody/,/<\/tfoot>/p'
  <tbody id="rows"><tr class=""><td>B-1042</td><td>Hex bolt M6x20</td><td class="number">120</td><td class="number">18.00</td></tr><tr class=""><td>N-2210</td><td>Hex nut M6</td><td class="number">340</td><td class="number">13.60</td></tr><tr class=""><td>W-0310</td><td>Flat washer M6</td><td class="number">85</td><td class="number">1.70</td></tr><tr class=""><td>S-7781</td><td>Wood screw 4x40</td><td class="number">12</td><td class="number">1.08</td></tr><tr class="low"><td>H-5520</td><td>Door hinge 75mm</td><td class="number">6</td><td class="number">19.50</td></tr></tbody>
  <tfoot>
    <tr>
      <th></th><th>Total</th><th id="total-quantity">563</th><th id="total-value">53.88</th>
    </tr>
  </tfoot>
```

The hinges' row has the class `low`, which the page's CSS shows in red.
Typing a new minimum into the input calls `(render)`, which rebuilds the
rows. The browser console shows what `js:call "console.log"` wrote and
the REPL output the page logs.

## stock.html in full

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Stock</title>
<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 16px; }
  td, th { padding: 2px 10px; text-align: left; }
  td.number { text-align: right; }
  tr.low { color: #b00020; }
</style>
</head>
<body>
<h1>Stock</h1>
<label>Minimum <input id="minimum" type="number" value="10"></label>
<table>
  <thead><tr><th>SKU</th><th>Name</th><th>Qty</th><th>Value</th></tr></thead>
  <tbody id="rows"></tbody>
  <tfoot>
    <tr>
      <th></th><th>Total</th><th id="total-quantity"></th><th id="total-value"></th>
    </tr>
  </tfoot>
</table>

<script type="application/json" id="inventory">
[
  {"sku": "B-1042", "name": "Hex bolt M6x20", "quantity": 120, "cents": 15},
  {"sku": "N-2210", "name": "Hex nut M6", "quantity": 340, "cents": 4},
  {"sku": "W-0310", "name": "Flat washer M6", "quantity": 85, "cents": 2},
  {"sku": "S-7781", "name": "Wood screw 4x40", "quantity": 12, "cents": 9},
  {"sku": "H-5520", "name": "Door hinge 75mm", "quantity": 6, "cents": 325}
]
</script>

<script type="text/x-lisp" id="program">
(defun field (item key)
  (cdr (assoc key item :test #'string=)))

(defun item-value (item)
  (* (field item "quantity") (field item "cents")))

(defun dollars (cents)
  (format nil "~D.~2,'0D" (floor cents 100) (mod cents 100)))

(defun render ()
  (let ((items (js:call "stock.items"))
        (minimum (js:call "stock.minimum")))
    (js:call "stock.clearRows")
    (loop for item across items
          for quantity = (field item "quantity")
          do (js:call "stock.addRow" (field item "sku") (field item "name") quantity
                      (dollars (item-value item))
                      (if (< quantity minimum) t :false)))
    (js:call "stock.setTotals"
             (reduce #'+ items :key (lambda (item) (field item "quantity")))
             (dollars (reduce #'+ items :key #'item-value)))
    (let ((low (count-if (lambda (item) (< (field item "quantity") minimum)) items)))
      (js:call "console.log" (format nil "~D of ~D items below ~D" low (length items) minimum))
      low)))

(render)
</script>

<script src="zisp-wasm.js"></script>
<script src="zisp.js"></script>
<script>
  const rows = document.getElementById("rows");
  const minimum = document.getElementById("minimum");

  globalThis.stock = {
    items: () => JSON.parse(document.getElementById("inventory").textContent),
    minimum: () => Number(minimum.value),
    clearRows: () => { rows.textContent = ""; },
    addRow(sku, name, quantity, value, low) {
      const row = rows.insertRow();
      row.className = low ? "low" : "";
      for (const text of [sku, name, quantity, value]) row.insertCell().textContent = text;
      row.cells[2].className = row.cells[3].className = "number";
    },
    setTotals(quantity, value) {
      document.getElementById("total-quantity").textContent = quantity;
      document.getElementById("total-value").textContent = value;
    },
  };

  const zisp = globalThis.loadZisp(globalThis.zispWasm);
  const loaded = zisp.evaluate(document.getElementById("program").textContent);
  console.log(loaded.output);
  minimum.addEventListener("input", () => console.log(zisp.evaluate("(render)").output));
</script>
</body>
</html>
```
