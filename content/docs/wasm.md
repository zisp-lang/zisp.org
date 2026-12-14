---
title: "WebAssembly"
slug: wasm
order: 28
description: "The wasm32-wasi build and the wasm32-freestanding browser REPL."
toc: true
---
zisp builds for `wasm32-wasi`, which runs under any WASI preview 1 host
with files, and for `wasm32-freestanding`, which runs in a browser
without them.

## wasm32-wasi

```sh
zig build -Dtarget=wasm32-wasi -Doptimize=ReleaseSafe   # zig-out/bin/zisp.wasm
node scripts/run-wasi.mjs zig-out/bin/zisp.wasm --batch --eval '(print (expt 2 100))'
zig build wasi-test                                     # the corpora, under Node
```

`scripts/run-wasi.mjs` runs the module with Node's `node:wasi`, passing
the arguments after the module's path to zisp, with the current
directory preopened as `.`. `--eval` prints the form's value after what
the form printed. Node writes its warning about `node:wasi` to standard
error:

```sh
$ node scripts/run-wasi.mjs zig-out/bin/zisp.wasm --batch --eval '(print (expt 2 100))'
(node:16581) ExperimentalWarning: WASI is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)

1267650600228229401496703205376 1267650600228229401496703205376
```

The whole script, `scripts/run-wasi.mjs`:

```
import { readFile } from "node:fs/promises";
import { WASI } from "node:wasi";
import { argv, env, exit } from "node:process";

const [wasmPath, ...args] = argv.slice(2);
const wasi = new WASI({
  version: "preview1",
  args: ["zisp", ...args],
  env,
  preopens: { ".": "." },
  returnOnExit: true,
});
const module = await WebAssembly.compile(await readFile(wasmPath));
const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
exit(wasi.start(instance));
```

### Files

A WASI module reaches only the directories its host preopens, and names
files relative to them. `open`, `load`, `compile-file`, `probe-file`,
`directory`, `rename-file`, `delete-file` and `ensure-directories-exist`
all work inside a preopened directory. WASI has no `realpath`, so
`truename` and `probe-file` give back the name they were given once the
file is found, not an absolute path.

`inventory.lisp`:

```lisp
(defparameter *bins* '((:bolts . 120) (:washers . 340)))
(format t "~&loaded ~d bins~%" (length *bins*))
```

`files.lisp`, which loads it, run from the directory that holds both,
with `scripts/run-wasi.mjs` and `zisp.wasm` copied there:

```lisp
(load "inventory.lisp")
(print (probe-file "inventory.lisp"))
(print (truename "inventory.lisp"))
(with-open-file (out "counts.txt" :direction :output :if-exists :supersede)
  (format out "bolts 120~%"))
(print (with-open-file (in "counts.txt") (read-line in)))
(print (directory "*.txt"))
(print (probe-file "/etc/hosts"))
```

`/etc/hosts` is outside the preopened directory, so `probe-file` does
not find it:

```sh
$ node --no-warnings scripts/run-wasi.mjs zisp.wasm --batch --load files.lisp
loaded 2 bins

#P"inventory.lisp" 
#P"inventory.lisp" 
"bolts 120" 
(#P"counts.txt") 
NIL
```

### 32-bit addresses

`wasm32` has 32-bit pointers. A Lisp value is still 64 bits, so fixnums
keep their 61 bits and the tags in [Value tagging](/docs/tagging) are unchanged. An
address is taken out of a value as a `usize`, and heap objects keep
their 64-bit length fields.

```lisp
most-positive-fixnum                      ; => 1152921504606846975
```

That is 2^60 - 1 under `zisp.wasm` and under a native build alike.

### The foreign function interface

WASI has no dynamic loader, so the `ZISP-FFI` package exists but
`defcfun` and the memory functions have no natives under them.

```lisp
(find-package "ZISP-FFI")                 ; => #<PACKAGE "ZISP-FFI">
(handler-case (ffi:foreign-alloc :int)
  (error (c) (format nil "~a" c)))
;; => "The function COMMON-LISP::%FOREIGN-ALLOC is undefined."
```

`src/builtins/ffi.zig` leaves the natives out of both WebAssembly builds:

```zig
pub const available = !build_options.freestanding and builtin.os.tag != .wasi;
```

## wasm32-freestanding

```sh
zig build wasm         # zig-out/web/: index.html, zisp.js, zisp-wasm.js, zisp.wasm
zig build wasm-test    # run the demo through zisp.js under Node
```

`zig-out/web/index.html` is a REPL: forms typed into the text area are
evaluated when Evaluate is pressed, and what they print and what they
log to the JavaScript console are shown under it. It opens from disk,
since `zisp-wasm.js` carries the module as base64 and the demo program
from `examples/wasm-repl/demo.lisp`. Opening it with `#demo` at the end
of the address runs the demo when the page loads.

```sh
$ ls -1 zig-out/web
index.html
zisp-wasm.js
zisp.js
zisp.wasm
$ node tests/run-wasm-repl.mjs zig-out/web/zisp.wasm
wasm repl: every check passed
```

The script in `examples/wasm-repl/index.html` that wires the page to
zisp, trimmed to the parts that evaluate:

```
const zisp = globalThis.loadZisp(globalThis.zispWasm);

function evaluate() {
  const text = input.value;
  const result = zisp.evaluate(text);
  const echoed = text.trim().split("\n").map((line) => "> " + line).join("\n");
  transcript.textContent += echoed + "\n" + result.output;
  transcript.scrollTop = transcript.scrollHeight;
}

if (location.hash === "#demo") {
  input.value = globalThis.zispDemo;
  evaluate();
}
```

`src/wasm.zig` holds the exports the page calls, and
`examples/wasm-repl/zisp.js` is the loader. A freestanding build has no
file system, so `open`, `load` and the other file functions are not
defined there. [Embedding zisp](/docs/embedding) lists what is left out.
[JavaScript interop](/docs/wasm-interop) covers `js:call`.

### The stack

A browser runs WebAssembly calls on its own stack, which V8 keeps under a
megabyte, so the interpreter, which recurses on that stack once per Lisp
call, gets about a thousand calls deep. The freestanding build sets
`ext:*evaluator-mode*` to `:compile` when it starts. Top-level forms are
compiled, and a compiled function calls another on the VM's own stack,
which runs out at about half a million calls and signals
`storage-condition`:

```lisp
(defun fact (n) (if (< n 2) 1 (* n (fact (1- n)))))
(length (princ-to-string (fact 1000)))                   ; => 2568
(handler-case (fact 10000000)
  (storage-condition (c) (princ-to-string c)))            ; => "Control stack exhausted."
```

Code the interpreter runs can still use up the browser's stack, which
the browser reports by throwing a `RangeError` out of `evaluate`. The
call it stopped cannot be finished, so a page discards that instance
and calls `loadZisp` again, as the [REPL](/repl) does.

Both WebAssembly builds link with a 16 MiB stack in linear memory, for
the frames Zig keeps there.

From `src/wasm.zig`, the export that evaluates and the two that give
back what it printed:

```zig
/// Read, evaluate and print every form in the `len` bytes at `ptr`.
/// The text printed replaces the previous output. 0 when every form was
/// read and evaluated. An error no handler took stops at that form,
/// writes the error's report on a line of its own, and gives 1.
export fn zisp_eval(ptr: [*]const u8, len: usize) i32 {
    const repl = session orelse return 1;
    output.clearRetainingCapacity();
    repl.evalForms(ptr[0..len], true) catch |failure| {
        if (repl.ev.output_column != 0) repl.out.writeByte('\n') catch return 1;
        repl.writeFailure(failure, repl.out) catch return 1;
        repl.out.writeByte('\n') catch return 1;
        repl.ev.output_column = 0;
        return 1;
    };
    repl.out.flush() catch return 1;
    return 0;
}

export fn zisp_output_ptr() [*]const u8 {
    return output.written().ptr;
}

export fn zisp_output_len() usize {
    return output.written().len;
}
```

The loader's `evaluate` copies the text in, calls `zisp_eval`, and
reads the output back:

```
evaluate(text) {
  const [pointer, length] = writeText(text);
  const status = zisp.zisp_eval(pointer, length);
  zisp.zisp_free(pointer, length);
  return { ok: status === 0, output: readText(zisp.zisp_output_ptr(), zisp.zisp_output_len()) };
},
```
