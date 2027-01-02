---
title: "Conditions"
slug: conditions
order: 22
description: "Defining, signaling and handling conditions, restarts, the debugger hook, and the default debugger."
toc: true
---
A condition is an object describing something that happened, and a
handler is a function that gets offered one. Signaling and handling are
separate: what signals decides what to say, and what handles decides what
to do about it.

A condition type is a CLOS class. [Conditions as classes](/docs/condition-bootstrap) covers
how that is put together, and [CLOS](/docs/clos) covers the object system.

## Defining one

`define-condition` takes a name, the types it is built on, its slots, and
options:

```lisp
(define-condition parse-failed (error)
  ((line :initarg :line :reader parse-failed-line)
   (text :initarg :text :initform "" :reader parse-failed-text))
  (:report (lambda (condition stream)
             (format stream "line ~a: ~a"
                     (parse-failed-line condition)
                     (parse-failed-text condition)))))
```

A slot takes `:initarg`, `:initform`, `:reader`, `:writer`, `:accessor`,
`:allocation`, `:type` and `:documentation`, as a `defclass` slot does. A
value written to a slot with a `:type` has to be of that type. A slot no
initarg filled and with no initform is unbound rather than nil.

`:report` takes a string, which reports itself, or a function of the
condition and a stream. A type with no report of its own uses the nearest
one it is built on.

`:default-initargs` supplies initargs `make-condition` falls back to.

```lisp
(define-condition stock-low (warning)
  ((sku :initarg :sku :reader stock-low-sku))
  (:report "Stock is low."))
(define-condition stock-out (stock-low) ())
(princ-to-string (make-condition 'stock-out :sku "A-100"))   ; => "Stock is low."

(define-condition late-shipment (error)
  ((days :initarg :days :reader late-days))
  (:default-initargs :days 3))
(late-days (make-condition 'late-shipment))                  ; => 3

(handler-case (parse-failed-line (make-condition 'parse-failed))
  (error (c) (type-of c)))                                   ; => UNBOUND-SLOT
```

Every type in the standard hierarchy is defined, from `condition` down
through `error`, `warning`, `type-error`, `unbound-variable`,
`reader-error` and the rest, with the readers the standard names for
each.

## Making and printing one

`(make-condition 'parse-failed :line 12)` builds one. `conditionp` says
whether an object is one, and `typep` and `subtypep` answer for condition
types the way they do for any other.

`princ`, `princ-to-string` and `~A` print a condition by running its
report. `prin1` and `~S` print `#<PARSE-FAILED>`, since a condition has
no form that reads back.

```lisp
(defparameter *failure*
  (make-condition 'parse-failed :line 12 :text "unexpected )"))
(conditionp *failure*)                       ; => T
(typep *failure* 'error)                     ; => T
(subtypep 'parse-failed 'condition)          ; => T, T
(princ-to-string *failure*)                  ; => "line 12: unexpected )"
(format nil "~s" *failure*)                  ; => "#<PARSE-FAILED>"
```

## Signaling

`signal` offers a condition to the handlers and returns nil where none of
them took it. `error` offers it and, where none took it, gives up: the
call does not return.

Each takes a condition, a symbol naming a type to make one of, or a
format control and its arguments:

```lisp
(error 'parse-failed :line 12 :text "unexpected )")
(error "cannot parse line ~a" 12)          ; a simple-error
(signal 'finished)
```

Caught, the first two give back the conditions they made. With
`finished` defined as a condition and no handler for it, `signal`
returns NIL:

```lisp
(handler-case (error 'parse-failed :line 12 :text "unexpected )")
  (parse-failed (c) (princ-to-string c)))    ; => "line 12: unexpected )"
(handler-case (error "cannot parse line ~a" 12)
  (error (c) (list (type-of c) (princ-to-string c))))
;; => (SIMPLE-ERROR "cannot parse line 12")

(define-condition finished (condition) ())
(signal 'finished)                           ; => NIL
(handler-case (signal 'finished)
  (finished () :handled))                    ; => :HANDLED
```

`warn` signals a warning and prints it to `*error-output*` where nothing
takes it, with a `muffle-warning` restart that skips the printing.
`cerror` signals an error with a `continue` restart whose report is its
first argument; invoking it makes `cerror` return nil.

```lisp
(warn "Only ~a units of ~a left." 3 "A-100")   ; => NIL
;; prints to *error-output*: WARNING: Only 3 units of A-100 left.

(handler-bind ((warning #'muffle-warning))
  (warn "not printed")
  :done)                                       ; => :DONE

(handler-bind ((error (lambda (c) (declare (ignore c)) (continue))))
  (list (cerror "Use the cached total." "Inventory count failed.") :after))
;; => (NIL :AFTER)
```

`*break-on-signals*` holds a type. A condition of that type stops rather
than being offered to the handlers.

## Handling

`handler-bind` runs its handler where the condition was signaled, with
the stack still standing:

```lisp
(handler-bind ((parse-failed (lambda (c) (log-it c))))
  (parse-everything))
```

A handler that returns has declined, and the search carries on to the
next one outward. A handler that leaves through `return-from`, `go` or
`throw` stops the search there. While a handler runs, only the handlers
outside its own are in scope, so a condition it signals cannot reach it
again.

With a parser that signals `parse-failed` for a line that is not a
number:

```lisp
(defun parse-lines (lines)
  (loop for line in lines for number from 1
        collect (or (parse-integer line :junk-allowed t)
                    (error 'parse-failed :line number :text line))))
```

the first handler below logs and declines, and the second leaves with
`return-from`:

```lisp
(block parse
  (handler-bind ((parse-failed (lambda (c) (format t "logged: ~a~%" c)))
                 (parse-failed (lambda (c) (return-from parse (parse-failed-line c)))))
    (parse-lines '("12" "40" "n/a"))))       ; => 3
;; prints: logged: line 3: n/a
```

`handler-case` unwinds first and runs its clause afterwards:

```lisp
(handler-case (parse-everything)
  (parse-failed (c) (list :failed (parse-failed-line c)))
  (error (c) (list :other c))
  (:no-error (result) (list :ok result)))
```

A clause matches on the condition's type rather than on the order the
clauses were written. `:no-error` runs with the values of the body where
nothing was signaled.

```lisp
(handler-case (parse-lines '("12" "40"))
  (parse-failed (c) (list :failed (parse-failed-line c)))
  (:no-error (result) (list :ok result)))   ; => (:OK (12 40))
```

`ignore-errors` returns the body's values, or nil and the condition:

```lisp
(multiple-value-bind (value condition) (ignore-errors (parse-everything))
  ...)
```

```lisp
(ignore-errors (parse-lines '("12" "n/a")))  ; => NIL, #<PARSE-FAILED>
(ignore-errors (parse-lines '("12" "40")))   ; => (12 40)
```

## Failures from inside the implementation

A failure the implementation raises, `(car 1)` among them, is turned
into a condition of the type it stands for, a `type-error` for that
call, and offered to the `handler-bind` handlers where it was raised,
before anything unwinds. A handler that declines leaves it to
`handler-case` or `ignore-errors` further out, which receive the same
condition object.

```lisp
(handler-case
    (handler-bind ((type-error
                     (lambda (c) (format t "seen before unwinding: ~s~%"
                                         (type-error-datum c)))))
      (car 1))
  (type-error (c) (list (type-error-datum c) (type-error-expected-type c))))
;; => (1 LIST)
;; prints: seen before unwinding: 1

(let ((seen nil))
  (multiple-value-bind (value condition)
      (ignore-errors (handler-bind ((error (lambda (c) (setf seen c))))
                       (car 1)))
    (list value (eq condition seen))))       ; => (NIL T)
```

Reading past the end of a stream is an `end-of-file`, and text the reader
cannot make an object of a `reader-error`. Both carry the stream that was
being read, which for `read-from-string` is a string stream over the
string, and for `load` a file stream naming the file. A `reader-error`
reports the stream and what was wrong with the text, except for a package
prefix the reader cannot resolve, whose report names the symbol and the
package. A stream prints as its type and its identity, and a file stream
also shows its file. Printing an object that cannot be read back with
`*print-readably*` on is a `print-not-readable` carrying the object.

```lisp
(handler-case (read-from-string "(1 2")
  (end-of-file (c) (type-of (stream-error-stream c))))   ; => STRING-STREAM
(handler-case (read-from-string ")")
  (reader-error (c) (type-of c)))                        ; => READER-ERROR
(handler-case (read-from-string "#3(1 2 3 4)")
  (reader-error (c) (princ-to-string c)))
; => "Reader error on the stream #<STRING-STREAM {1079B85F8}>: The vector has 4 elements, more than its length 3."
(handler-case (read-from-string "cl:%structure-p")
  (reader-error (c) (princ-to-string c)))
; => "The symbol %STRUCTURE-P is not external in the package COMMON-LISP."
(handler-case (let ((*print-readably* t))
                (prin1-to-string (make-hash-table)))
  (print-not-readable (c)
    (type-of (print-not-readable-object c))))            ; => HASH-TABLE
```

Float arithmetic signals rather than producing an infinity: a result too
large for its format is a `floating-point-overflow`, a product, quotient,
`exp` or `expt` that rounds to zero when its exact value is not zero a
`floating-point-underflow`, and a float divided by zero a
`division-by-zero`.

```lisp
(handler-case (* most-positive-double-float 10d0)
  (error (c) (type-of c)))                   ; => FLOATING-POINT-OVERFLOW
(handler-case (* least-positive-double-float 0.5d0)
  (error (c) (type-of c)))                   ; => FLOATING-POINT-UNDERFLOW
(handler-case (exp 1000d0)
  (error (c) (type-of c)))                   ; => FLOATING-POINT-OVERFLOW
(handler-case (/ 1.0 0.0)
  (error (c) (type-of c)))                   ; => DIVISION-BY-ZERO
```

## Restarts

A restart is a named way to carry on from a point in the program. A
handler picks one, which lets the code that signaled say what recovery is
possible and the code that handles say which one to take.

`restart-case` establishes restarts around a form. Invoking one unwinds
to its clause and returns the clause's value:

```lisp
(restart-case (parse-line text)
  (skip-line ()
    :report "Skip this line."
    nil)
  (use-text (replacement)
    :report "Parse other text instead."
    :interactive (lambda () (list (read-line *query-io*)))
    (parse-line replacement)))
```

`:report` takes a string or a function of a stream, and is what `~A`
prints for the restart. `:interactive` returns the argument list
`invoke-restart-interactively` uses. `:test` takes a function of a
condition, and a restart whose test returns nil is not visible.

With `parse-line` defined to signal an error for text that is not a
number, and the `restart-case` above as the body of
`parse-with-restarts`, a handler picks the recovery:

```lisp
(defun parse-line (text)
  (or (parse-integer text :junk-allowed t)
      (error "Line ~s is not a number." text)))

(defun parse-with-restarts (text)
  (restart-case (parse-line text)
    (skip-line ()
      :report "Skip this line."
      nil)
    (use-text (replacement)
      :report "Parse other text instead."
      :interactive (lambda () (list (read-line *query-io*)))
      (parse-line replacement))))

(handler-bind ((error (lambda (c) (declare (ignore c))
                        (invoke-restart 'use-text "0"))))
  (mapcar #'parse-with-restarts '("12" "n/a" "40")))   ; => (12 0 40)

(handler-bind ((error (lambda (c) (declare (ignore c))
                        (invoke-restart 'skip-line))))
  (mapcar #'parse-with-restarts '("12" "n/a" "40")))   ; => (12 NIL 40)
```

`restart-bind` establishes restarts without unwinding: the restart
function runs where it is invoked and its value goes back to the
invoker.

```lisp
(restart-bind ((use-default (lambda () 25)))
  (list (invoke-restart 'use-default) :still-here))     ; => (25 :STILL-HERE)
```

`invoke-restart` takes a restart or a name and the arguments. Invoking a
name with no visible restart is a `control-error`. `find-restart` returns
the innermost visible restart with a name, and `compute-restarts` returns
every visible one, innermost first. Given a condition, both leave out
restarts associated with other conditions.

```lisp
(block nil
  (handler-bind ((error (lambda (c)
                          (return (mapcar #'restart-name (compute-restarts c))))))
    (parse-with-restarts "n/a")))            ; => (SKIP-LINE USE-TEXT)

(handler-case (invoke-restart 'no-such-restart)
  (control-error (c) (type-of c)))           ; => CONTROL-ERROR

(restart-case (list (find-restart 'retry)
                    (find-restart 'retry (make-condition 'error)))
  (retry () :test (lambda (c) (null c)) nil))
;; => (#<RESTART RETRY> NIL)
```

`with-condition-restarts` associates restarts with a condition. Where
the form of a `restart-case` is a call to `signal`, `error`, `cerror` or
`warn`, its restarts are associated with the condition that call
signals, so a handler for a second condition signaled inside the first
handler does not see them.

`with-simple-restart` establishes a restart that returns nil and t.

```lisp
(with-simple-restart (skip "Skip this record.")
  (invoke-restart 'skip))                    ; => NIL, T
(with-simple-restart (skip "Skip this record.")
  (+ 1 2))                                   ; => 3
```

### Standard restarts

`abort`, `continue`, `muffle-warning`, `store-value` and `use-value`
invoke the restart of the same name. `abort` and `muffle-warning` signal
a `control-error` where there is none; the others return nil.

| Restart | Established by |
| --- | --- |
| `abort` | The REPL, around each form it evaluates |
| `continue` | `cerror`, `assert` |
| `muffle-warning` | `warn` |
| `store-value` | `check-type`, `ccase`, `ctypecase`, an unbound variable |
| `use-value` | An unbound variable |

`store-value` puts the new value in the place and tries again, while
`use-value` uses the value once and leaves the place as it was:

```lisp
(handler-bind ((unbound-variable (lambda (c) (use-value 0 c))))
  (+ undefined-total 1))                    ; => 1, still unbound
(boundp 'undefined-total)                   ; => NIL

(handler-bind ((unbound-variable (lambda (c) (store-value 5 c))))
  (+ undefined-count 1))                    ; => 6
(symbol-value 'undefined-count)             ; => 5

(handler-case (abort)
  (control-error (c) (type-of c)))          ; => CONTROL-ERROR
(continue)                                  ; => NIL
```

## The debugger hook

`invoke-debugger` calls the function in `*debugger-hook*` with the
condition and the hook itself, binding `*debugger-hook*` to nil while it
runs. An `error` that no handler takes goes to `invoke-debugger`, and so
does a failure a native raised, such as `(car 5)`, so the hook sees every
unhandled error. A hook usually leaves with a non-local
exit. Where there is no hook, or the hook returns, the REPL enters the
default debugger. In batch mode (`--eval`, `--load`, a script) there is
no one to ask, so the condition unwinds to whatever catches it, and the
driver reports it and exits non-zero if nothing does.

```lisp
(block done
  (let ((*debugger-hook* (lambda (c hook) (declare (ignore hook))
                           (return-from done c))))
    (error "reported through the hook")))
;; => #<SIMPLE-ERROR>
```

## The default debugger

The REPL enters the debugger where the condition was signaled, before
anything unwinds. That holds for a failure a native raised, such as
`(car 5)`, as well as for `error`. It prints the condition's report and
the restarts, then reads from where the REPL's input has got to:

```
;; Debugger entered on SIMPLE-ERROR:
;;   Only 3 of 5 seats are free.
;; Restarts:
;;   0: [CONTINUE] Book the seats that are left.
;;   1: [ABORT] Return to the top level.
Debug>
```

| Input | What it does |
|---|---|
| `:help` | lists the commands |
| an integer | invokes the restart listed under it |
| `:r NAME` | invokes the restart of that name |
| `:abort`, `:continue`, or another restart's name as a keyword | invokes the innermost restart of that name |
| `:backtrace`, or `:b` | prints the calls in progress, innermost first, one per line with the file, line and column each was written at |
| `:frame N` | selects call N of the backtrace |
| `:locals` | prints the variables of the selected call |
| `:source` | prints the form that made the selected call |
| any other form | evaluates it with the selected call's variables in scope and prints its values |
| end of input, or input that does not read | invokes the innermost `abort` restart |

The call that signaled is selected when the debugger starts.

Fed this input on standard input, `zisp -q < booking.txt`:

```
(defun book (wanted free)
  (when (> wanted free)
    (cerror "Book the seats that are left." "Only ~a of ~a seats are free." free wanted))
  (min wanted free))
(book 5 3)
:b
wanted
0
(let ((seats 5)) (car seats))
seats
:r abort
```

prints the debugger for the `cerror`, the backtrace for `:b`, the value
of `wanted` where `book` was called, and the 3 that `book` returns once
`continue` is invoked. The second form enters the debugger for the
native `car` failure, where the `let` variable `seats` reads as 5:

```
* BOOK
* ;; Debugger entered on SIMPLE-ERROR:
;;   Only 3 of 5 seats are free.
;; Restarts:
;;   0: [CONTINUE] Book the seats that are left.
;;   1: [ABORT] Return to the top level.
Debug> ;;   0: (BOOK 5 3)
;;   1: (%EVAL-WITH-ABORT (BOOK 5 3))
Debug> 5
Debug> 3
* ;; Debugger entered on TYPE-ERROR:
;;   5 is not of type LIST.
;; Restarts:
;;   0: [ABORT] Return to the top level.
Debug> 5
Debug> ;; Aborted.
* 
```

With `seats.lisp` holding

```lisp
(defun seat-row (seat)
  (car seat))
(defun assign-seats (count)
  (let ((first-seat (* count 10)))
    (list (seat-row first-seat))))
(assign-seats 3)
```

this input selects the call to `assign-seats`, prints its variables and
the form that called it, and evaluates a form with them:

```
(load "seats.lisp")
:backtrace
:locals
:frame 1
:locals
:source
(+ first-seat 1)
:abort
```

```
* ;; Debugger entered on TYPE-ERROR:
;;   30 is not of type LIST.
;; Restarts:
;;   0: [ABORT] Return to the top level.
Debug> ;;   0: (SEAT-ROW 30) at seats.lisp:5:11
;;   1: (ASSIGN-SEATS 3) at seats.lisp:6:1
;;   2: (LOAD "seats.lisp")
;;   3: (%EVAL-WITH-ABORT (LOAD "seats.lisp"))
Debug> ;;   SEAT = 30
Debug> ;;   1: (ASSIGN-SEATS 3) at seats.lisp:6:1
Debug> ;;   COUNT = 3
;;   FIRST-SEAT = 30
Debug> ;; (ASSIGN-SEATS 3)
Debug> 31
Debug> ;; Aborted.
* 
```

A file under the current directory is named relative to it. `:locals`
lists the outermost binding first, and a name bound again further in
once, with the inner value. A call a tail call replaced is listed in the
backtrace, but its variables are not kept. A compiled function's
variables are listed unless it was compiled with `(debug 0)`, and a form
evaluated in its call sees copies of them, so assigning one changes only
the copy.

A restart with an `:interactive` function, such as `use-value` for an
unbound variable, asks for its arguments. An error in a form typed at
the debugger enters a debugger one level in, prompting `Debug[2]>`,
whose first restart returns to the outer one.

`(break "Pausing at ~a." x)` enters the debugger without signaling, so no
handler sees its condition. Its `continue` restart returns nil from the
call.

At a terminal, Ctrl-C while a form runs signals `ext:interactive-interrupt`
under a `continue` restart that resumes the form. With no handler for it,
the REPL enters the debugger:

```
* (loop)
;; Debugger entered on INTERACTIVE-INTERRUPT:
;;   Interactive interrupt.
;; Restarts:
;;   0: [CONTINUE] Resume the interrupted form.
;;   1: [ABORT] Return to the top level.
Debug> :abort
;; Aborted.
* 
```

Compiled code takes the interrupt at the next backward jump, and
machine code at the start of the next pass through a loop. A Ctrl-C
typed while the REPL or the debugger waits for a line is dropped.

## Backtraces

`ext:backtrace` returns the calls in progress, innermost first, each as
`(name position arguments)`. The name is a string, nil for an anonymous
function. The position is `(file line column)` for where the call was
written, and it is recorded for code read by `load`. A call a macro built
is placed where the macro's own call was written. Taken from a debugger
hook or the debugger, the backtrace starts at the call that signaled.

```lisp
(defun descend (n)
  (if (= n 1) (error "Reached the bottom.") (1+ (descend (1- n)))))

(block captured
  (let ((*debugger-hook* (lambda (c hook) (declare (ignore c hook))
                           (return-from captured (ext:backtrace)))))
    (descend 2)))
;; => (("DESCEND" ("/path/descend.lisp" 2 49) (1))
;;     ("DESCEND" ("/path/descend.lisp" 7 5) (2)))
```

A call in tail position replaces the frame that made it. The backtrace
lists the replaced call after the call that replaced it, with its
arguments, keeping the newest eight for one call. Here `outer` calls
`inner` in tail position:

```lisp
(defun inner (x) (car x))
(defun outer () (inner 5))

(block captured
  (let ((*debugger-hook* (lambda (c hook) (declare (ignore c hook))
                           (return-from captured (ext:backtrace)))))
    (outer)))
;; => (("INNER" ("/path/outer.lisp" 2 17) (5))
;;     ("OUTER" ("/path/outer.lisp" 7 5) NIL))
```

Calls to `error`, `cerror`, `signal`, `warn`, `break` and
`invoke-debugger` keep the frame that made them.
