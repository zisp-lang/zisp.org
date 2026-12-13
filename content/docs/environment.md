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

`get-universal-time` reads the wall clock. No time zone is known, so
local time is taken as UTC with no daylight saving: `decode-universal-time`
with no time zone reports zone 0, and `encode-universal-time` with none
encodes in it. A two-digit year passed to `encode-universal-time` is the
one within fifty years of the current year.

```lisp
(nth-value 8 (decode-universal-time (get-universal-time)))    ; => 0
(decode-universal-time 3974400000)
; => 0, 0, 0, 11, 12, 2025, 3, NIL, 0
(encode-universal-time 0 30 14 10 12 2026)                    ; => 4005901800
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
; => ("zisp" "0.0.0" "aarch64" "macos")
(list (machine-version) (machine-instance) (software-version)
      (short-site-name) (long-site-name))
; => (NIL NIL NIL NIL NIL)
```

```sh
$ HOME=/home/gd zisp -q --batch --eval '(user-homedir-pathname)'
#P"/home/gd/"
```

## Tracing and inspecting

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

`step` evaluates its form without stepping. `inspect` describes its
object. `dribble` keeps no transcript. `function-lambda-expression`
returns NIL for the lambda expression and the name, and T for whether the
function may be a closure.

```lisp
(step (+ 1 2))                                       ; => 3
(dribble)                                            ; => NIL
(multiple-value-list (function-lambda-expression #'sq))
; => (NIL T NIL)
(inspect (list 1 2))                                 ; => no values
;; prints: (1 2) is of type CONS.
```

## Modules

`provide` adds a module name to `*modules*`. `require` loads the
pathnames it is given unless the module is already there, and signals an
error when the module is not there and no pathnames are given.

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
