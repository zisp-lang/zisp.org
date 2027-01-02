---
title: "Command-line interface"
slug: cli
order: 6
description: "The zisp command: its options, exit codes, and examples."
toc: true
---
## Synopsis

```
zisp [OPTIONS] [FILE [ARGS...]]
```

## Options

| Option | Description |
|--------|-------------|
| `--version` | Print version and exit 0 |
| `--help`, `-h` | Print usage and exit 0 |
| `--eval EXPR`, `-e EXPR` | Read, evaluate, print EXPR. May be repeated. |
| `--load FILE`, `-l FILE` | Load FILE. May be repeated. |
| `--batch` | Process options and exit; suppress REPL. |
| `--quiet`, `-q` | Suppress startup banner. |
| `--script FILE` | Treat FILE as a script; remaining args bound to `*command-line-arguments*`. |
| `--read-only FILE` | Parse FILE without evaluating; report parse-rate. |
| `--image FILE` | Start from an image `ext:save-image` wrote, instead of the image zisp holds. |
| `--heap-size SIZE` | Limit the heap to SIZE: a whole number of bytes, or one followed by `KB`, `MB` or `GB`. The default is half the machine's memory. See [the heap limit](/docs/gc#the-heap-limit). |
| `--` | End of options. Every later argument is bound to `*command-line-arguments*`. |

Options and positional arguments are processed left to right. `--eval` and
`--load` run in command-line order. A bare `FILE` positional is treated as a
script, the same as `--script FILE`. After processing,
the REPL starts unless `--batch` was given or a script ran. `(quit N)` / `(exit
N)` and uncaught errors set the process exit code.

Each `--eval` prints the first value of its expression, and NIL for
an expression that returns no values. Here a file of
definitions is loaded first, and the expressions after it call what it
defined:

```sh
$ cat init.lisp
(defun celsius->fahrenheit (c) (+ 32 (* 9/5 c)))
$ zisp -q --batch --load init.lisp \
    --eval '(celsius->fahrenheit 100)' \
    --eval '(celsius->fahrenheit 21.5)'
212
70.7
```

Output a form writes comes before the value it returns:

```sh
$ zisp -q --batch --eval '(+ 1 2)' --eval '(list :a "b" 3.5)' --eval '(format t "hello~%")'
3
(:A "b" 3.5)
hello
NIL
```

```sh
$ zisp -q --batch --eval '(values 1 2)' --eval '(values)'
1
NIL
```

`--read-only` reads the file's forms and evaluates none of them:

```sh
$ zisp -q --read-only init.lisp
OK init.lisp forms=1
```

## Line editing

When standard input and standard output are both terminals, the REPL reads
each line with these keys:

| Key | Action |
|-----|--------|
| Left, Right, Ctrl-B, Ctrl-F | Move the cursor one character |
| Home, End, Ctrl-A, Ctrl-E | Move to the start or the end of the line |
| Backspace, Ctrl-H | Delete the character before the cursor |
| Delete, Ctrl-D | Delete the character under the cursor |
| Ctrl-K | Delete from the cursor to the end of the line |
| Ctrl-U | Delete from the start of the line to the cursor |
| Up, Ctrl-P | Show the previous line entered |
| Down, Ctrl-N | Show the next line entered |
| Ctrl-D on an empty line | End the input |

Text typed goes in at the cursor. Input that is not a terminal, such as a
pipe or a file, is read as it comes.

## Exit codes

| Code | Meaning |
|------|---------|
| `0` | Success |
| `1` | User error — bad arguments, file not found, etc. |
| `2` | Internal error — assertion failure, memory exhaustion, etc. |
| `3` | Lisp test failures (used by `tests/run-ansi.sh`) |
| `64`–`78` | Reserved (matches `sysexits.h` for compatibility with Unix conventions) |

`quit` and `exit` take the code as their argument. An error no handler
takes ends the process with code 1 and prints the condition's report on
standard error. When the error comes from a script, the report is
followed by the file and line of the top-level form that was running
and a backtrace. In the example that runs `stock.lisp`, the file defines `outer`
to call `inner`, which takes the `car` of its argument, and then calls
`(outer 5)` on line 4:

```sh
$ zisp -q --batch --eval '(quit 4)'; echo $?
4
$ zisp -q --batch --eval '(car 5)'; echo $?
zisp: error: 5 is not of type LIST.
1
$ zisp -q --batch --eval '(error "Bin ~A is empty." "A-12")'; echo $?
zisp: error: Bin A-12 is empty.
1
$ zisp -q --batch --load missing.lisp; echo $?
zisp: error: File error on missing.lisp.
1
$ zisp stock.lisp; echo $?
zisp: error: 5 is not of type LIST.
zisp: in the form at stock.lisp:4
;; Backtrace:
;;   0: (INNER 5) at stock.lisp:2:22
;;   1: (OUTER 5) at stock.lisp:4:1
1
$ zisp --bogus; echo $?
zisp: --bogus
Try 'zisp --help' for usage.
1
```

## Examples

```sh
zisp --version
zisp --help
zisp --eval '(+ 1 2)'
zisp --load init.lisp --batch
zisp script.lisp arg1 arg2
```

A script finds the arguments after its file name in
`*command-line-arguments*`, as a list of strings. The variable is
`ext:*command-line-arguments*`.

```sh
$ cat args.lisp
(format t "arguments: ~S~%" *command-line-arguments*)
(format t "files: ~D~%" (length *command-line-arguments*))
$ zisp args.lisp inventory.csv 2026-12-01
arguments: ("inventory.csv" "2026-12-01")
files: 2
```

Arguments after the script's name are the script's, even ones that look
like options:

```sh
$ zisp --script args.lisp --verbose report.txt
arguments: ("--verbose" "report.txt")
files: 2
```

Without a script, the arguments after `--` are the command-line
arguments, and `--eval` can read them. With nothing after `--`, or no
`--`, the variable is `NIL`:

```sh
$ zisp --batch -e '(print ext:*command-line-arguments*)' -- a b

("a" "b") ("a" "b")
```

A script sets its own exit code with `quit`:

```sh
$ cat count.lisp
(let ((missing (remove-if #'probe-file *command-line-arguments*)))
  (when missing
    (format *error-output* "missing: ~{~A~^, ~}~%" missing)
    (quit 1))
  (format t "~D files found~%" (length *command-line-arguments*)))
$ zisp count.lisp init.lisp args.lisp; echo $?
2 files found
0
$ zisp count.lisp init.lisp notes.txt; echo $?
missing: notes.txt
1
```
