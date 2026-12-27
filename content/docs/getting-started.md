---
title: "Getting started"
slug: getting-started
order: 1
description: "Install zisp with Homebrew or build it from source, use the REPL, run scripts, compile files to fasls, and start from a saved image."
toc: true
---
This page takes zisp from installation to a running program. Each
step shows the command and what it prints.

## Installing with Homebrew

Homebrew installs the release binary on macOS and Linux:

```sh
brew tap zisp-lang/zisp
brew trust zisp-lang/zisp
brew install zisp-lang/zisp/zisp
```

Homebrew loads formulae from a third-party tap only after `brew trust`.
Check the install:

```sh
$ zisp --version
zisp 0.0.1
```

`brew install --HEAD zisp-lang/zisp/zisp` builds the `main` branch
instead, with Homebrew's Zig.

## Building from source

### Install Zig

zisp builds with Zig 0.17.1. `build.zig.zon` sets it as the minimum
version:

```zig
.minimum_zig_version = "0.17.1",
```

Check the Zig on your path:

```sh
$ zig version
0.17.1
```

zisp builds and runs on Linux and macOS. Windows is not supported.

### Clone and build

```sh
git clone https://github.com/zisp-lang/zisp
cd zisp
zig build -Doptimize=ReleaseFast
```

`zig build` writes the binary to `zig-out/bin/zisp`. It then runs that
binary once to compile the standard functions written in Lisp and saves
them with it as an executable, as described in
[Image format](/docs/image-format#executables). Without `-Doptimize` it
builds in Debug mode, which is slower to run and checks more. The ANSI test suite is a git submodule under `vendor/ansi-test/`.
It is needed only for `zig build ansi-test`, and
`git submodule update --init --recursive` fetches it.

Other build steps:

```sh
zig build tests        # the unit tests
zig build run          # build, then start the REPL
zig build wasm         # the browser REPL, into zig-out/web/
```

### Check the binary

```sh
$ zig-out/bin/zisp --version
zisp 0.0.1
```

The examples below call it `zisp`. Put `zig-out/bin` on your `PATH`, or
use the full path.

## The REPL

### Start a session

`zisp` with no arguments prints a banner and starts the REPL. It prints
the prompt `* `, reads a form, evaluates it as soon as the form is
complete, and prints its first value. A form can span lines. At a
terminal, Ctrl-D at the prompt ends the session. Input piped or
redirected into `zisp` is read the same way, which is how this session
was captured:

```sh
$ zisp <<'EOF'
(+ 1 2)
(* 4 *)
(floor 17 5)
/
(defvar *stock* (list :bolts 120 :nuts 340))
(defun restock (item n)
  (incf (getf *stock* item 0) n))
(restock :washers 50)
*stock*
EOF
zisp 0.0.1
* 3
* 12
* 3
* (3 2)
* *STOCK*
* RESTOCK
* 50
* (:WASHERS 50 :BOLTS 120 :NUTS 340)
* 
```

The REPL keeps the standard history variables. `*` is the last form's
first value, so `(* 4 *)` is 12. `/` is the list of every value the last
form returned, so after `(floor 17 5)` it is `(3 2)`. `+`, `-`, `**`,
`***`, `//` and `///` are kept as well.

### Errors and the debugger

An error enters the debugger. It names the condition, lists the
restarts, and reads its commands from the same input the REPL reads. A
number invokes that restart, `:r NAME` invokes a restart by name, `:b`
prints a backtrace, and any other form is evaluated where the error was
signaled. Here `1` picks `STORE-VALUE`, which reads the value to store,
and `0` aborts the second error:

```sh
$ zisp <<'EOF'
(+ 1 *bins*)
1
40
*bins*
(car 5)
0
(+ 2 2)
EOF
zisp 0.0.1
* ;; Debugger entered on UNBOUND-VARIABLE:
;;   The variable *BINS* is unbound.
;; Restarts:
;;   0: [USE-VALUE] Use a value in place of *BINS*.
;;   1: [STORE-VALUE] Set the value of *BINS*.
;;   2: [ABORT] Return to the top level.
Debug> Enter a form to be evaluated: 41
* 40
* ;; Debugger entered on TYPE-ERROR:
;;   5 is not of type LIST.
;; Restarts:
;;   0: [ABORT] Return to the top level.
Debug> ;; Aborted.
* 4
* 
```

With `STORE-VALUE` the form `(+ 1 *bins*)` finishes with 41, and
`*bins*` keeps 40. [Conditions](/docs/conditions) covers the condition
system the debugger sits on.

### Leave the REPL

`(quit)` stops the session. Forms after it are not read:

```sh
$ printf '(quit 3)\n(+ 1 2)\n' | zisp -q; echo "exit=$?"
* exit=3
```

`-q` leaves out the banner. `(quit N)` sets the exit code.

## Evaluating from the command line

`--eval` reads, evaluates and prints one expression. It can be given
more than once. `--batch` exits once the options are processed instead
of starting the REPL:

```sh
$ zisp -q --batch --eval '(+ 1 2)' --eval '(expt 2 100)' --eval '(string-upcase "bolts")'
3
1267650600228229401496703205376
"BOLTS"
```

An error no handler takes ends the process with exit code 1:

```sh
$ zisp -q --batch --eval '(car 5)'; echo $?
zisp: error: 5 is not of type LIST.
1
```

[Command-line interface](/docs/cli) lists every option and exit code.

## A first script

### Write it

`greet.lisp` greets each name it is given. A script finds the arguments
after its file name in `*command-line-arguments*`, as a list of strings:

```lisp
(defun greeting (name)
  (format nil "Hello, ~A." name))

(dolist (name *command-line-arguments*)
  (write-line (greeting name)))
(format t "~D names~%" (length *command-line-arguments*))
```

### Run it

A file name as the first argument runs the file as a script. No banner
is printed and no REPL starts:

```sh
$ zisp greet.lisp Ana Ben; echo "exit=$?"
Hello, Ana.
Hello, Ben.
2 names
exit=0
```

`zisp --script greet.lisp Ana Ben` does the same.
[Guide: a command-line tool](/docs/guide-command-line-tool) builds a
larger script with error handling and exit codes.

## Loading files

### Load definitions before evaluating

`units.lisp` defines two conversions:

```lisp
(defun celsius->fahrenheit (c)
  (+ 32 (* 9/5 c)))

(defun fahrenheit->celsius (f)
  (* 5/9 (- f 32)))
```

`--load` loads it, and the `--eval` options after it call what it
defined:

```sh
$ zisp -q --batch --load units.lisp \
    --eval '(celsius->fahrenheit 100)' \
    --eval '(fahrenheit->celsius 212)' \
    --eval '(fahrenheit->celsius 70)'
212
100
190/9
```

`9/5` is a ratio, so the results stay exact.

### Load one file from another

`load` resolves a relative name against `*default-pathname-defaults*`,
which is the directory zisp was started in. A script that loads a file
next to it merges the name with `*load-truename*`, the file being
loaded. `report.lisp`:

```lisp
(load (merge-pathnames "units.lisp" *load-truename*))

(defparameter *readings* '(18.5 21.0 23.25 19.75))

(dolist (c *readings*)
  (format t "~6,2F C = ~6,2F F~%" c (celsius->fahrenheit c)))
```

It runs from any directory. Here it is in `app/`:

```sh
$ zisp app/report.lisp
 18.50 C =  65.30 F
 21.00 C =  69.80 F
 23.25 C =  73.85 F
 19.75 C =  67.55 F
```

### A missing file

`load` signals `file-error` for a file that is not there.
`:if-does-not-exist nil` returns NIL instead:

```sh
$ zisp -q --batch \
    --eval '(handler-case (load "nothing-here") (error (c) (type-of c)))' \
    --eval '(load "nothing-here" :if-does-not-exist nil)'
FILE-ERROR
NIL
```

## Compiling a file to a fasl

`compile-file` compiles a source file and writes a fasl next to it. It
returns the fasl's pathname, and `file-namestring` takes the file name from it:

```sh
$ zisp -q --batch --eval '(file-namestring (compile-file "units.lisp"))'
"units.zfasl"
$ ls units.*
units.lisp
units.zfasl
```

A new process loads the fasl without the source. Functions loaded from
it are compiled, where the same functions loaded from source are
interpreted:

```sh
$ zisp -q --batch \
    --eval '(load "units.zfasl")' \
    --eval '(celsius->fahrenheit 37)' \
    --eval '(compiled-function-p (function celsius->fahrenheit))'
T
493/5
T
$ zisp -q --batch --load units.lisp \
    --eval '(compiled-function-p (function celsius->fahrenheit))'
NIL
```

`(load "units")`, with no type, loads `units.zfasl` and recompiles it
first when `units.lisp` is newer. [FASL format](/docs/fasl-format)
describes the file, and [Bytecode](/docs/bytecode) the code in it.

## Saving an image and starting from it

`ext:save-image` writes the whole session to a file. `--image` starts a
new session from that file instead of from the image zisp holds:

```sh
$ zisp -q --batch --load units.lisp --eval '(ext:save-image "units.zimg")'
T
$ ls -lh units.zimg
-rw-r--r--@ 1 gd  wheel   2.1M Dec 27 16:10 units.zimg
$ zisp -q --image units.zimg --batch --eval '(celsius->fahrenheit 37)'
493/5
```

The functions from `units.lisp` are in the new session without loading
the file. zisp itself starts from an image the build saved with it, so
starting from `units.zimg` takes as long as starting zisp alone:

```sh
$ time zisp -q --batch --eval '(+ 1 2)'
3
zisp -q --batch --eval '(+ 1 2)'  0.00s user 0.00s system 79% cpu 0.006 total
$ time zisp -q --image units.zimg --batch --eval '(+ 1 2)'
3
zisp -q --image units.zimg --batch --eval '(+ 1 2)'  0.00s user 0.00s system 77% cpu 0.007 total
```

[Guide: saving an image](/docs/guide-saved-image) builds an application
image and a wrapper script that runs it. [Image format](/docs/image-format)
describes what the file holds.

## Where to go next

- [Command-line interface](/docs/cli): every option and exit code.
- [The environment](/docs/environment): time, the machine, tracing, and modules.
- [Conditions](/docs/conditions) and [CLOS](/docs/clos): the condition
  system and the object system.
- [Format](/docs/format), [Printer](/docs/printer) and
  [Reader](/docs/reader): text in and out.
- [Foreign function interface](/docs/ffi) and
  [Guide: calling a C library](/docs/guide-c-library): calling C.
- [WebAssembly](/docs/wasm) and [Guide: zisp in a web page](/docs/guide-web-page):
  zisp in a browser.
- [Embedding](/docs/embedding): starting a zisp session from a Zig
  program.
- [ansi-test](/docs/ansi-test): which parts of the standard pass.
