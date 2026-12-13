---
title: "LOOP"
slug: loop
order: 19
description: "The extended LOOP macro in zisp: iteration clauses, accumulation, conditionals, termination, named loops, destructuring, and the errors a malformed loop signals."
toc: true
---
`loop` is a macro defined in `src/lisp/loop.lisp`. It parses the clauses
at macroexpansion time into a `block`, a `tagbody` and the variable
bindings the clauses ask for. A loop with no clause keywords, such as
`(loop (incf n) ...)`, is the simple form and repeats its body until
something leaves the block.

```lisp
(let ((n 0))
  (loop (incf n)
        (when (> n 4) (return n))))
; => 5
```

## for clauses

### Arithmetic

`from`, `upfrom` and `downfrom` set the start. `to`, `upto`, `below`,
`downto` and `above` set the end, and `by` the step. With no `from` the
count starts at 0.

```lisp
(loop for i from 1 to 5 collect i)              ; => (1 2 3 4 5)
(loop for i below 3 collect i)                  ; => (0 1 2)
(loop for i to 3 collect i)                     ; => (0 1 2 3)
(loop for i from 0 below 10 by 3 collect i)     ; => (0 3 6 9)
(loop for i from 10 downto 1 by 4 collect i)    ; => (10 6 2)
(loop for i downfrom 5 above 0 collect i)       ; => (5 4 3 2 1)
(loop for x from 0.5 to 2 by 0.5 collect x)     ; => (0.5 1.0 1.5 2.0)
(loop for i from 3 to 1 collect i)              ; => NIL
```

A `by` step has to be a positive number. Any other step signals a
`type-error` before the first pass:

```lisp
(handler-case (loop for i from 1 to 10 by 0 collect i)
  (type-error (c) (list (type-error-datum c) (type-error-expected-type c))))
; => (0 (REAL (0)))
```

A non-number bound signals a `type-error` when the loop runs:

```lisp
(loop for i from 1 to 'a collect i)
; type-error: A is not of type REAL.
```

### in and on

`in` steps through the elements of a list and `on` through its tails.
`by` takes a function that advances the list, `cdr` by default.

```lisp
(loop for x in '(1 2 3 4 5 6) by #'cddr collect x)   ; => (1 3 5)
(loop for tail on '(1 2 3) collect tail)              ; => ((1 2 3) (2 3) (3))
(loop for x on '(1 2 3 4) by #'cddr collect (first x)) ; => (1 3)
```

`on` stops at the first non-cons tail, so it handles a dotted list.
`in` takes the car of each tail and signals on the dotted end:

```lisp
(loop for x on '(1 2 . 3) collect x)   ; => ((1 2 . 3) (2 . 3))
(loop for x in '(1 2 . 3) collect x)
; type-error: 3 is not of type LIST.
(loop for x in 5 collect x)
; type-error: 5 is not of type LIST.
```

### across

`across` steps through any vector, strings included:

```lisp
(loop for c across "abc" collect (char-upcase c))   ; => (#\A #\B #\C)
(loop for x across #(3 1 4) maximize x)              ; => 4
(loop for x across '(1 2) collect x)
; type-error: (1 2) is not of type ARRAY.
```

### being the hash-keys and symbols

`being` iterates over hash tables and packages. `the` and `each`, `of`
and `in`, and the singular and plural keyword forms are interchangeable.
[Hash tables](/docs/hash-tables) shows more.

```lisp
(let ((cores (make-hash-table)))
  (setf (gethash 'db1 cores) 4 (gethash 'web1 cores) 2)
  (list (loop for k being the hash-keys of cores collect k)
        (loop for v being each hash-value in cores sum v)
        (loop for k being the hash-keys of cores using (hash-value v)
              collect (cons k v))))
; => ((DB1 WEB1) 6 ((DB1 . 4) (WEB1 . 2)))

(loop for s being the external-symbols of :cl count t)   ; => 978
(loop for s being the symbols of :keyword count t)       ; => 317
```

The `keyword` count is the number of keywords interned when the form
runs, so it changes as code interns new ones.

`being the elements of` is not a standard path and zisp does not accept
it:

```lisp
(loop for x being the elements of '(a b) collect x)
; program-error: LOOP: ELEMENTS is not something to iterate BEING over.
```

### = and then

`for var = form` evaluates the form on every iteration. With `then`, the
first form initializes and the second steps:

```lisp
(loop for x in '(1 2 3) for y = (* x x) collect y)     ; => (1 4 9)
(loop for x = 1 then (* x 2) repeat 6 collect x)       ; => (1 2 4 8 16 32)
(loop for x in '(1 2 3) for y = (* x 10) then (+ y 1) collect y)
; => (10 11 12)
```

### Sequential and parallel stepping

Consecutive `for` clauses step one after another, so a later clause sees
the new value of an earlier one. Clauses joined with `and` step in
parallel and see the old values:

```lisp
(loop for i from 1 to 3 for j = 0 then i collect (list i j))
; => ((1 0) (2 2) (3 3))
(loop for i from 1 to 3 and j = 0 then i collect (list i j))
; => ((1 0) (2 1) (3 2))
(loop for a = 0 then b and b = 1 then (+ a b) repeat 8 collect a)
; => (0 1 1 2 3 5 8 13)
```

The loop ends when the first of several `for` clauses runs out:

```lisp
(loop for x in '(1 2 3) for y in '(a b c d) collect (cons x y))
; => ((1 . A) (2 . B) (3 . C))
(loop for i from 0 below 6 by 2 for c across "abc" collect (list i c))
; => ((0 #\a) (2 #\b) (4 #\c))
```

## Accumulation

`collect`, `append`, `nconc`, `count`, `sum`, `maximize` and `minimize`
build the loop's return value. The `-ing` forms (`collecting`,
`summing`, `counting` and so on) are the same clauses.

```lisp
(loop for x in '(1 2 3) append (list x x))         ; => (1 1 2 2 3 3)
(loop for x in '(1 2 3) nconc (list x (- x)))      ; => (1 -1 2 -2 3 -3)
(loop for x in '(1 -2 3 -4) count (plusp x))       ; => 2
(loop for x in '(1 2 3) sum x)                     ; => 6
(loop for x in '(3 9 2) maximize x)                ; => 9
(loop for x in '(3.5 1 2) maximize x)              ; => 3.5
(loop for x in '(3 9 2) minimize x)                ; => 2
(loop for c across "hello" counting (char= c #\l)) ; => 2
```

An accumulation that never runs returns `NIL` for the list clauses and
`maximize`/`minimize`, and 0 for `sum` and `count`:

```lisp
(loop for x in nil sum x)                       ; => 0
(loop for x across "" maximize (char-code x))   ; => NIL
(loop repeat 0 collect 1)                       ; => NIL
```

### into

`into var` accumulates into a named variable instead of the return
value. The variable is visible in later clauses and in `finally`.
`collect` and `append` into the same variable share one list.

```lisp
(loop for x in '(1 2 3 4)
      when (evenp x) collect x into evens
      else collect x into odds
      finally (return (list evens odds)))
; => ((2 4) (1 3))

(loop for x in '(4 2 7) sum x into total count t into n
      finally (return (/ total n)))
; => 13/3

(loop for x in '(3 1 2) maximize x into hi minimize x into lo
      finally (return (list lo hi)))
; => (1 3)

(loop for x in '(1 2) collect x into acc append (list 0) into acc
      finally (return acc))
; => (1 0 2 0)
```

Mixing a list accumulation with a numeric one in the same place is an
error, whether the place is the return value or an `into` variable:

```lisp
(loop for i from 1 to 3 collect i sum i)
; program-error: LOOP: "The result" accumulates two kinds of value.
(loop for x in '(1 2) collect x into acc sum x into acc)
; program-error: LOOP: ACC accumulates two kinds of value.
```

## with, repeat, while and until

`with` binds a variable once, before the first iteration. Several `with`
clauses bind in sequence, and `with ... and ...` binds in parallel. A
`with` with no `=` binds the variable to `NIL`, or to a zero of the
declared type for a numeric type.

```lisp
(loop with a = 1 with b = (+ a 1) return (list a b))   ; => (1 2)
(loop with a = 1 and b = 2 return (list a b))          ; => (1 2)
(loop with acc for x in '(1 2) do (push x acc)
      finally (return acc))
; => (2 1)
(loop with total fixnum = 0 for x in '(1 2) do (incf total x)
      finally (return total))
; => 3
(loop with n fixnum return n)   ; => 0
(loop with n float return n)    ; => 0.0
```

`repeat n` runs the body n times. `while` and `until` end the loop and
still run `finally`:

```lisp
(loop repeat 3 collect :ping)                      ; => (:PING :PING :PING)
(loop repeat -1 collect 1)                         ; => NIL
(loop for x in '(1 2 3 4 5) while (< x 4) collect x)   ; => (1 2 3)
(loop for x in '(1 2 3 4 5) until (> x 2) collect x)   ; => (1 2)
(loop for i from 1 while (< i 4) collect i)        ; => (1 2 3)
(loop for x in '(1 2 3) until (= x 2) finally (return x))   ; => 2
```

`always`, `never` and `thereis` end the loop as soon as the answer is
known:

```lisp
(loop for x in '(2 4 6) always (evenp x))                 ; => T
(loop for x in '(2 4 5) never (oddp x))                   ; => NIL
(loop for x in '(1 2 3) thereis (and (> x 1) (* x 10)))   ; => 20
```

`loop-finish` ends the loop from inside a `do` form and runs the
`finally` clauses with the variables as they stand:

```lisp
(loop for x in '(1 2 3 4 5)
      do (when (= x 3) (loop-finish))
      collect x)
; => (1 2)
(loop for x in '(1 2 3 4 5)
      collect x
      do (when (= x 3) (loop-finish))
      finally (return (list :stopped-at x)))
; => (:STOPPED-AT 3)
```

## Conditionals

`when` and `if` run the clause that follows when the test is true, and
`unless` when it is false. `and` joins further clauses to the same
branch, `else` starts the other branch, and `end` closes the
conditional. `it` names the value of the test.

```lisp
(loop for x in '(1 2 3 4) unless (= x 2) collect x)   ; => (1 3 4)

(loop for x in '(1 2 3 4 5 6)
      if (evenp x) collect (list :even x)
      else collect (list :odd x))
; => ((:ODD 1) (:EVEN 2) (:ODD 3) (:EVEN 4) (:ODD 5) (:EVEN 6))

(loop for x in '(5 12 30) when (> x 10) when (< x 20) collect x)
; => (12)

(loop for x in '(1 nil 3) when x collect it)   ; => (1 3)

(loop for x in '(1 2 3) when (> x 1) return x)   ; => 2
```

With `and` and `end`, the clauses after `end` run on every iteration:

```lisp
(loop for x in '(1 2 3)
      when (oddp x) collect x and do (format t "odd ~D~%" x) end
      collect :next)
; => (1 :NEXT :NEXT 3 :NEXT)
```

It prints:

```
odd 1
odd 3
```

## Leaving a loop

`return` inside the body returns from the loop's `nil` block, and the
`return` clause does the same with a value:

```lisp
(loop for x in '(1 2 3) do (when (= x 2) (return :found)))   ; => :FOUND
(loop for x in '(1 2 3) return (* x 100))                    ; => 100
```

### Named loops and return-from

`named` gives the loop's block a name. `return-from` with that name
leaves it from an inner loop:

```lisp
(loop named outer for i from 1 to 3
      do (loop for j from 1 to 3
               do (when (= (* i j) 4)
                    (return-from outer (list i j)))))
; => (2 2)
```

A named loop's block is named only by its name, so a plain `return` in
it does not reach it. With no enclosing `nil` block, zisp signals a
`control-error`:

```lisp
(loop named scan for x in '(1 2 3)
      do (when (= x 2) (return :plain-return)))
; control-error
```

## initially and finally

`initially` forms run once after the variables are bound and before the
first iteration. `finally` forms run once when the loop ends normally,
and a `return` in them sets the loop's value. An accumulated result is
returned when `finally` does not return.

```lisp
(loop initially (format t "start~%")
      for x in '(1 2) collect x
      finally (format t "end~%"))
; => (1 2)
```

It prints:

```
start
end
```

```lisp
(loop for x in '(1 2 3) sum x into total
      finally (return (* total 2)))
; => 12
(loop for x in '(1 2 3) collect x into r
      finally (return (values r (length r))))
; => (1 2 3), 3
```

`finally` with no form after it is accepted and does nothing.

## Destructuring

A variable in a `for` or `with` clause may be a tree of variables. A
`nil` in the tree skips that part. Missing parts bind to `NIL` and extra
parts are ignored.

```lisp
(loop for (name . qty) in '((bolts . 120) (nuts . 0)) collect name)
; => (BOLTS NUTS)
(loop for (a (b c)) in '((1 (2 3)) (4 (5 6))) collect (+ a b c))
; => (6 15)
(loop for (a nil c) in '((1 2 3) (4 5 6)) collect (list a c))
; => ((1 3) (4 6))
(loop for (k v) on '(:host "db1" :port 5432) by #'cddr collect k)
; => (:HOST :PORT)
(loop for (a . b) across #((1 . 2) (3 . 4)) collect (+ a b))
; => (3 7)
(loop for x in '((1 2) (3 4)) for (a b) = x collect (* a b))
; => (2 12)
(loop with (a b) = '(1 2) return (+ a b))   ; => 3
(loop for (a b) in '((1)) collect (list a b))       ; => ((1 NIL))
(loop for (a b) in '((1 2 3)) collect (list a b))   ; => ((1 2))
```

A type may follow the variable, with or without `of-type`:

```lisp
(loop for x of-type fixnum in '(1 2 3) sum x)   ; => 6
(loop for x fixnum in '(1 2 3) sum x)           ; => 6
```

## Malformed loops

`loop` checks its clauses when it expands, so a malformed loop signals
at macroexpansion time, before any of it runs. The condition is a
`program-error` whose report names the problem:

```lisp
(handler-case (macroexpand '(loop for x in '(1 2) colect x))
  (program-error (c) (list :program-error (format nil "~A" c))))
; => (:PROGRAM-ERROR "COLECT is not a LOOP clause.")
```

```lisp
(loop for x frob '(1 2) collect x)
; program-error: LOOP: FROB is not how a FOR clause goes on.
(loop for x in '(1 2) collect)
; program-error: The LOOP form ends where a form was expected.
(loop with x = 1 with x = 2 return x)
; program-error: The LOOP variable X is bound more than once.
(loop for x in '(1 2) for x in '(3 4) collect x)
; program-error: The LOOP variable X is bound more than once.
```

These conditions are of type `program-error`:

```lisp
(handler-case (eval '(loop for x frob 1))
  (error (c) (list (type-of c) (format nil "~A" c))))
; => (PROGRAM-ERROR "LOOP: FROB is not how a FOR clause goes on.")
```

The standard puts variable clauses (`with`, `for`, `repeat`) before main
clauses (`collect`, `do` and the rest). zisp does not enforce the order
and accepts a `for` after a `collect`:

```lisp
(loop collect 1 for x in '(1 2))   ; => (1 1)
```
