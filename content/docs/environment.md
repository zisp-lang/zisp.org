---
title: "The environment"
slug: environment
order: 7
description: "How zisp answers what CLHS chapter 25 leaves to the implementation: time, the machine, tracing, modules, and asking the user."
toc: true
---
What the standard leaves to the implementation in its environment
dictionary, CLHS chapter 25, and how zisp answers.

## Time

`get-universal-time` reads the wall clock. With no time zone,
`decode-universal-time` and `get-decoded-time` give local time, the zone
the system's `TZ` setting names in hours west of Greenwich, and whether
daylight saving is in effect. The zone does not count daylight saving,
so Chicago is zone 6 all year. `encode-universal-time` with no time zone
reads its arguments as local time. A build for WebAssembly has no time
zone database and takes local time as UTC. A two-digit year passed to
`encode-universal-time` is the one within fifty years of the current
year.

These ran with `TZ=America/Chicago`:

```lisp
(decode-universal-time 3974400000)
; => 0, 0, 18, 10, 12, 2025, 2, NIL, 6
(decode-universal-time 3974400000 0)
; => 0, 0, 0, 11, 12, 2025, 3, NIL, 0
(decode-universal-time (encode-universal-time 0 30 14 4 7 2026))
; => 0, 30, 14, 4, 7, 2026, 5, T, 6
(encode-universal-time 0 30 14 10 12 2026)                    ; => 4005923400
(= (encode-universal-time 0 0 0 1 1 30)
   (encode-universal-time 0 0 0 1 1 2030))                    ; => T
(nth-value 5 (decode-universal-time
              (encode-universal-time 0 0 0 1 1 80)))          ; => 1980
```

The example years were run in 2026, so `30` is 2030 and `80` is 1980.

`time` writes how long its form took to `*trace-output*` after the form's
values are in hand:

    ; Evaluation took 0.000412 seconds of real time

A whole run, with the value after the timing line:

```sh
$ zisp -q --batch --eval '(time (reduce (function +) (make-list 100000 :initial-element 3)))'
; Evaluation took 0.019367 seconds of real time
300000
```

## The machine

`lisp-implementation-type` is `"zisp"` and `lisp-implementation-version`
the build's version. `machine-type` and `software-type` name the CPU
architecture and the operating system the build targets, such as
`"aarch64"` and `"macos"`. `machine-version`, `machine-instance`,
`software-version`, `short-site-name` and `long-site-name` are NIL.
`user-homedir-pathname` is the directory `HOME` names.

```lisp
(list (lisp-implementation-type) (lisp-implementation-version)
      (machine-type) (software-type))
; => ("zisp" "0.0.1" "aarch64" "macos")
(list (machine-version) (machine-instance) (software-version)
      (short-site-name) (long-site-name))
; => (NIL NIL NIL NIL NIL)
```

```sh
$ HOME=/home/gd zisp -q --batch --eval '(user-homedir-pathname)'
#P"/home/gd/"
```

## Tracing

`trace` wraps each named global function so that each call and its values
are written to `*trace-output*`, and `untrace` puts the function back.
With no names, `trace` returns the names being traced and `untrace`
untraces all of them.

    ; SQ called with (3)
    ; SQ returned 9

That output comes from this session:

```lisp
(defun sq (x) (* x x))
(trace sq)       ; => (SQ)
(trace)          ; => (SQ)
(+ (sq 3) 1)     ; => 10
;; prints: ; SQ called with (3)
;; prints: ; SQ returned 9
(untrace)
(trace)          ; => NIL
(sq 4)           ; => 16
```

## Stepping

`step` evaluates its form one call at a time. Before each call it prints
the call form, indented two spaces for each call it is inside, and reads
a command at the `Step>` prompt:

| Command | What it does |
|---|---|
| `:step` | goes into the call and stops before the next call |
| `:next` | runs the call and stops at the next call after it |
| `:out` | finishes the function the call is in, then stops at the next call |
| `:continue` | runs the rest of the form without stopping |

When a call it stopped at returns, `step` prints `=>` and the call's
values. `step` returns the values of its form. Any other input prints the
list of commands, and the end of the input runs the rest of the form.

With `sq` defined as `(defun sq (x) (* x x))`, a session that uses
`:step` and `:out`, then `:next`, then `:continue`:

```
* (step (+ (sq 2) 1))
(+ (SQ 2) 1)
Step> :step
  (SQ 2)
Step> :step
    (* X X)
Step> :out
  => 4
=> 5
5
* (step (+ (sq 2) 1))
(+ (SQ 2) 1)
Step> :step
  (SQ 2)
Step> :next
  => 4
=> 5
5
* (step (+ (sq 2) 1))
(+ (SQ 2) 1)
Step> :continue
5
```

`step` stops only in code the interpreter runs. A compiled function runs
as one call, though `step` still stops in an interpreted function it
calls. It does not stop inside macro expanders or inside the functions
zisp defines in Lisp, such as `write-to-string`, but it does stop in a
function of yours they call, such as the one given to `mapcar`.

## Inspecting

`inspect` prints what an object is and its parts, numbered, then reads
commands at the `Inspect>` prompt:

| Command | What it does |
|---|---|
| a part's number | inspects that part |
| `:up` | goes back to the object inspected before |
| `:quit` | returns from `inspect` |

The end of the input also returns. `inspect` returns no values.

Lists and vectors show their elements, a cons that does not end a proper
list shows its CAR and CDR, structures and CLOS instances show their
slots, hash tables show each key with its value, and symbols show their
name, package, value, function and property list. Any other object shows
only its type.

```text
* (defstruct point x y)
POINT
* (inspect (make-point :x 1 :y (list 2 3)))
#S(POINT :X 1 :Y (2 3)) is a structure of type POINT.
  0: X = 1
  1: Y = (2 3)
Inspect> 1
(2 3) is a list of 2 elements.
  0: 2
  1: 3
Inspect> :up
#S(POINT :X 1 :Y (2 3)) is a structure of type POINT.
  0: X = 1
  1: Y = (2 3)
Inspect> :quit
```

## Other tools

`dribble` keeps no transcript. `function-lambda-expression` returns NIL
for the lambda expression and the name, and T for whether the function
may be a closure.

```lisp
(dribble)                                            ; => NIL
(multiple-value-list (function-lambda-expression #'sq))
; => (NIL T NIL)
```

## Modules

`provide` adds a module name to `*modules*`. `require` loads the
pathnames it is given unless the module is already there. Given no
pathnames, it calls the functions in `ext:*module-provider-functions*`
in turn until one loads the module, and signals an error when none
does.

`req.lisp` provides the module it is loaded for:

```lisp
(provide "reorder-report")
(format t "loaded reorder-report~%")
```

```lisp
(require "reorder-report" "req.lisp")   ; => NIL
;; prints: loaded reorder-report
(require "reorder-report" "req.lisp")   ; => NIL, and loads nothing
*modules*                               ; => ("reorder-report")
(handler-case (require "no-such-module")
  (error (condition) (type-of condition)))   ; => SIMPLE-ERROR
```

### ASDF

ASDF 3.3.7 is built into zisp, and `(require "asdf")` loads it. Once it
is loaded, `require` also loads an ASDF system of the module's name.

The `inventory` system is three files in a directory `inventory/`, and
`totals.lisp` needs the other two loaded first. `inventory.asd`:

```lisp
(defsystem "inventory"
  :components ((:file "totals" :depends-on ("units" "prices"))
               (:file "units")
               (:file "prices")))
```

`units.lisp`:

```lisp
(defvar *inventory-load-order* '())
(push "units" *inventory-load-order*)

(defparameter *units* '((:bolts . 120) (:nuts . 340)))
```

`prices.lisp`:

```lisp
(defvar *inventory-load-order* '())
(push "prices" *inventory-load-order*)

(defparameter *prices* '((:bolts . 3) (:nuts . 1)))
```

`totals.lisp`:

```lisp
(push "totals" *inventory-load-order*)

(defun inventory-value ()
  (loop for (item . count) in *units*
        sum (* count (cdr (assoc item *prices*)))))
```

```lisp
(require "asdf")
(asdf:asdf-version)                         ; => "3.3.7"
(push #p"inventory/" asdf:*central-registry*)
(asdf:load-system "inventory")              ; => T
(reverse *inventory-load-order*)            ; => ("units" "prices" "totals")
(inventory-value)                           ; => 700
```

ASDF compiles each file to a fasl the first time and loads the fasl
after that. The fasls go under `common-lisp/zisp-0.0.1-macosx-arm64/` in
`$XDG_CACHE_HOME`, or in `~/.cache` when that is unset, with the
directory name naming the zisp version, the operating system and the
machine.

### Quicklisp

Quicklisp's installer, `quicklisp.lisp`, and the client it downloads
choose the code they run on each Lisp by the Lisp's name in
`*features*`, and the copies beta.quicklisp.org serves do not name zisp.
Copies with zisp support are in the zisp repository, in
`vendor/quicklisp-bootstrap/` and `vendor/quicklisp-client/`. zisp's
tests install Quicklisp from them, from a server on the test machine,
and load alexandria with `(ql:quickload "alexandria")`. They connect
with [`ext:open-tcp-stream`](/docs/ext#ext-open-tcp-stream-host-port). They also run alexandria's own test suite, from the copy in
`vendor/alexandria/`, and every test passes, interpreted and compiled.

## Asking the user

`y-or-n-p` and `yes-or-no-p` write their question to `*query-io*` and
read a line back, asking again until the answer is `y` or `n`, or `yes`
or `no`. An empty line is no.

Here `*query-io*` reads from a string and writes to another, so the
exchange can be seen. The first answer is neither `y` nor `n`, so the
question is asked again:

```lisp
(with-input-from-string (answers (format nil "maybe~%y~%"))
  (with-output-to-string (out)
    (let ((*query-io* (make-two-way-stream answers out)))
      (print (y-or-n-p "Restock bin A-12?") out))))
; => "Restock bin A-12? 
;     Please answer y or n. 
;     Restock bin A-12? 
;     T "
(with-input-from-string (answers (format nil "~%"))
  (let ((*query-io* (make-two-way-stream answers (make-broadcast-stream))))
    (yes-or-no-p "Delete the old log files?")))
; => NIL
```

`*query-io*` reads standard input, so the answers can come from a pipe:

```sh
$ printf 'maybe\ny\n' | zisp -q --batch --eval '(y-or-n-p "Restock bin A-12?")'
Restock bin A-12? 
Please answer y or n. 
Restock bin A-12? T
```
