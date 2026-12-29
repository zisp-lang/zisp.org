---
title: "Optimize levels"
slug: optimize-levels
order: 31
description: "What the safety, speed, debug and space qualities change in compiled code, and inline expansion."
toc: true
---
The bytecode compiler reads the four `optimize` qualities from
`(declaim (optimize ...))`, which sets them for everything compiled
afterwards, and from `(declare (optimize ...))` at the head of a body,
which sets them inside it. Each quality is 0, 1, 2 or 3, and every one is
1 until something says otherwise. `(optimize speed)` with no level means
`(speed 3)`.

What follows is everything each level changes.

The listings on this page are bytecode alone, from functions compiled
with `ext:*native-code*` bound to NIL. With it true, the default, a
function the native backend handles also gets machine code, and
`disassemble` lists that after the bytecode
([Compiler IR](/docs/codegen-ir#native-code)).

## Safety

At 0, a call does not check how many arguments it was passed. A missing
argument reads as NIL, and arguments past the last parameter are
dropped. `(the type form)` does not check the value, and neither does
binding or assigning a variable declared with a type. Code is smaller,
and a value of the wrong type is used as if it were right.

```lisp
(defun pair-unsafe (a b) (declare (optimize (safety 0))) (list a b))
(compile 'pair-unsafe)
(pair-unsafe 1)                ; => (1 NIL)
(pair-unsafe 1 2 3)            ; => (1 2)

(defun count-unsafe (x) (declare (fixnum x) (optimize (safety 0))) x)
(compile 'count-unsafe)
(count-unsafe 1.5)             ; => 1.5
```

At 1, 2 and 3, every argument count is checked, and every `the` and every
declared variable type is checked with `typep` where the value is bound
or assigned, signaling `type-error` when it does not hold.

```lisp
(defun pair-safe (a b) (list a b))
(compile 'pair-safe)
(handler-case (pair-safe 1)
  (program-error (c) (type-of c)))        ; => PROGRAM-ERROR

(defun count-declared (x) (declare (fixnum x)) x)
(compile 'count-declared)
(handler-case (count-declared 1.5)
  (type-error (c) (list (type-error-datum c) (type-error-expected-type c))))
;; => (1.5 FIXNUM)
```

The check is a `CHECK_TYPE` instruction, which `(safety 0)` leaves out:

```lisp
(disassemble 'count-declared)
(disassemble 'count-unsafe)
```

```listing
Disassembly of COUNT-DECLARED
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; X
    1  CHECK_TYPE 0  ; constant 0
    2  POP
    3  LOAD_LOCAL 0  ; X
    4  RETURN
Constants:
    0  FIXNUM
Disassembly of COUNT-UNSAFE
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; X
    1  RETURN
Constants:
```

## Speed

At 0, the arithmetic, comparison, list and `eq` functions the VM has
instructions for are called like any other function, and no function is
expanded inline.

```lisp
(defun add-slow (a b) (declare (optimize (speed 0))) (+ a b))
(disassemble 'add-slow)
```

```listing
Disassembly of ADD-SLOW
2 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; A
    1  LOAD_LOCAL 1  ; B
    2  CALL_GLOBAL 0 2 tail 0  ; constant 0
    5  RETURN_MV
Constants:
    0  +
```

At 1 and 2, those functions are compiled to their instructions: `+`,
`-` and `*` of two or more arguments, `<`, `>`, `<=`, `>=` and `=` of
two, `1+`, `1-`, `eq`, `cons`, `car`, `cdr`, `not` and `null`. `list`
of one or more arguments, and `list*` of two or more, are compiled to a
`cons` for each cell, made after every argument is evaluated. `caar`
through `cddddr` are compiled to their `car` and `cdr` instructions,
innermost letter first, so `(caddr x)` is `(car (cdr (cdr x)))`.
`(funcall #'name ...)` is compiled as a call to `name`. `mapcar` of one
list is compiled to a loop that conses each result onto a list and
reverses it with `nreverse` at the end, and calls a function given as
`#'name` directly. Where every argument is known to be a fixnum,
or every one a single-float, the instruction is one that does not check
them. [Bytecode](/docs/bytecode) says where those types come from. A function declared
inline is expanded at a call when speed is not below space.

```lisp
(defun add-safe (a b) (+ a b))
(defun add-fix (a b) (declare (fixnum a b)) (+ a b))
(disassemble 'add-safe)
(disassemble 'add-fix)
```

```listing
Disassembly of ADD-SAFE
2 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; A
    1  LOAD_LOCAL 1  ; B
    2  ADD
    3  RETURN
Constants:
Disassembly of ADD-FIX
2 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; A
    1  CHECK_TYPE 0  ; constant 0
    2  POP
    3  LOAD_LOCAL 1  ; B
    4  CHECK_TYPE 0  ; constant 0
    5  POP
    6  LOAD_LOCAL 0  ; A
    7  LOAD_LOCAL 1  ; B
    8  ADD_FIXNUMS
    9  RETURN
Constants:
    0  FIXNUM
```

With `(single-float a b)` declared instead, the instruction is
`ADD_SINGLE_FLOATS`.

At 3, a function declared inline is expanded whatever space is.

    zig build optimize-bench -Doptimize=ReleaseFast

times one loop compiled both ways and fails when `(speed 3)` is less
than twice as fast as `(speed 0)`:

| Measured on | `(speed 0)` | `(speed 3)` | Ratio |
| --- | --- | --- | --- |
| macOS, aarch64, 2026-10-24 | 89.8 ms | 17.0 ms | 5.3x |

## Debug

At 0, no variable names are kept, so `disassemble` and a debugger have
none to show.

```lisp
(defun scale-names (reading) (declare (optimize (debug 1))) (list reading))
(defun scale-no-names (reading) (declare (optimize (debug 0))) (list reading))
(disassemble 'scale-names)
(disassemble 'scale-no-names)
```

```listing
Disassembly of SCALE-NAMES
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; READING
    1  CALL_GLOBAL 0 1 tail 0  ; constant 0
    4  RETURN_MV
Constants:
    0  LIST
Disassembly of SCALE-NO-NAMES
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0
    1  CALL_GLOBAL 0 1 tail 0  ; constant 0
    4  RETURN_MV
Constants:
    0  LIST
```

At 1 and 2, each slot's variable name is kept.

At 3, as well as the names, the line and column each call was written on
are kept, and `disassemble` shows the line beside the call and the
source file at the top. A call in tail position does not replace its
caller's frame, so a backtrace shows every call in progress.

With `reading.lisp` holding

```lisp
(defun scale-reading (reading)
  (declare (optimize (debug 3)))
  (let ((offset 2))
    (+ (* reading offset)
       (abs reading))))
```

`(load "reading.lisp")` and `(disassemble 'scale-reading)` print the
file and the line of the call to `abs`:

```listing
Disassembly of SCALE-READING
1 required, 0 optional, 1 locals
Source: reading.lisp
    0  LOAD_FIXNUM 2
    1  STORE_LOCAL 1  ; OFFSET
    2  LOAD_LOCAL 0  ; READING
    3  LOAD_LOCAL 1  ; OFFSET
    4  MUL
    5  LOAD_LOCAL 0  ; READING
    6  CALL_GLOBAL 0 1 single 0  ; constant 0, line 5
    9  ADD
   10  RETURN
Constants:
    0  ABS
```

The call to `list` that `scale-names` makes with `tail` is made with
`multiple` at `(debug 3)`. Typed at the REPL, where there is no file,
the listing has no source line:

```lisp
(defun wrap-tail (reading) (declare (optimize (debug 3))) (list reading))
(disassemble 'wrap-tail)
```

```listing
Disassembly of WRAP-TAIL
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; READING
    1  CALL_GLOBAL 0 1 multiple 0  ; constant 0
    4  RETURN_MV
Constants:
    0  LIST
```

## Space

At 0, 1 and 2, a function declared inline is expanded where speed
allows.

At 3, a function declared inline is called instead of expanded, unless
speed is 3, which makes the code smaller.

```lisp
(declaim (inline double-count))
(defun double-count (x) (+ x x))
(defun restock-small (y) (declare (optimize (space 3))) (double-count y))
(defun restock-forced (y) (declare (optimize (space 3) (speed 3))) (double-count y))
(disassemble 'restock-small)
(disassemble 'restock-forced)
```

```listing
Disassembly of RESTOCK-SMALL
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; Y
    1  CALL_GLOBAL 0 1 tail 0  ; constant 0
    4  RETURN_MV
Constants:
    0  DOUBLE-COUNT
Disassembly of RESTOCK-FORCED
1 required, 0 optional, 1 locals
    0  LOAD_LOCAL 0  ; Y
    1  DUP
    2  STORE_LOCAL 1  ; X
    3  LOAD_LOCAL 1  ; X
    4  ADD
    5  RETURN
Constants:
```

## Inline expansion

A function is expanded inline when it is declared inline, by
`(declaim (inline name))` or by `(declare (inline name))` where the call
is, and is not declared `notinline` closer in. The expansion is what the
function's `defun` was, kept when the `defun` ran or was compiled with
the function already proclaimed inline and with nothing lexical around
it. The expansion binds the parameters to the arguments and sees the
global environment and none of the caller's. A lambda list with `&key`
or `&aux`, a supplied-p parameter, or an argument count the lambda list
does not accept is called instead, and so is a function whose expansion
is already being expanded three deep, which is what ends a recursive
one.

A function with `&key` is called rather than expanded:

```lisp
(declaim (inline pack-count))
(defun pack-count (items &key (per-box 12)) (ceiling items per-box))
(defun boxes (n) (pack-count n))
(disassemble 'boxes)
```

```listing
Disassembly of BOXES
1 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; N
    1  CALL_GLOBAL 0 1 tail 0  ; constant 0
    4  RETURN_MV
Constants:
    0  PACK-COUNT
```

A recursive inline function is expanded three times and then called:

```lisp
(declaim (inline countdown))
(defun countdown (n) (if (= n 0) :done (countdown (1- n))))
(defun start-countdown (n) (countdown n))
(start-countdown 5)            ; => :DONE
(disassemble 'start-countdown)
```

```listing
Disassembly of START-COUNTDOWN
1 required, 0 optional, 3 locals
    0  LOAD_LOCAL 0  ; N
    1  DUP
    2  STORE_LOCAL 1  ; N
    3  LOAD_FIXNUM 0
    4  NUM_EQUAL
    5  JUMP_IF_NIL 8
    6  LOAD_CONST 0  ; constant 0
    7  RETURN
    8  LOAD_LOCAL 1  ; N
    9  DEC
   10  DUP
   11  STORE_LOCAL 2  ; N
   12  LOAD_FIXNUM 0
   13  NUM_EQUAL
   14  JUMP_IF_NIL 17
   15  LOAD_CONST 0  ; constant 0
   16  RETURN
   17  LOAD_LOCAL 2  ; N
   18  DEC
   19  DUP
   20  STORE_LOCAL 3  ; N
   21  LOAD_FIXNUM 0
   22  NUM_EQUAL
   23  JUMP_IF_NIL 26
   24  LOAD_CONST 0  ; constant 0
   25  RETURN
   26  LOAD_LOCAL 3  ; N
   27  DEC
   28  CALL_GLOBAL 1 1 tail 0  ; constant 1
   31  RETURN_MV
Constants:
    0  :DONE
    1  COUNTDOWN
```
