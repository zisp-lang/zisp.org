---
title: "Conditions as classes"
slug: condition-bootstrap
order: 40
description: "How condition types are built as CLOS classes and how failures inside the implementation become conditions."
toc: true
---
A condition type is a CLOS class, and a condition is an instance of one.
This is how that is put together and how the failures natives raise
become conditions.

## The classes

`condition` is a class whose metaclass is `condition-class`, with `t` as
its only superclass, so a condition is not a `standard-object`. Every
other condition type is a subclass of it with the same metaclass.
`condition-class` is one of the metaclasses whose instances reach their
slots the standard way, so slot access, `make-instance` and dispatch on a
condition take the same routes they take for a `standard-class`.

```lisp
(class-of (find-class 'condition))
;; => #<STANDARD-CLASS COMMON-LISP::CONDITION-CLASS>
(mapcar #'class-name (mop:class-precedence-list (find-class 'type-error)))
;; => (TYPE-ERROR ERROR SERIOUS-CONDITION CONDITION T)
(typep (make-condition 'error) 'standard-object)   ; => NIL
```

`define-condition` expands to `defclass` with `(:metaclass
condition-class)`, `condition` standing in for an empty list of parent
types. The slot options and `:default-initargs` are `defclass`'s, so
readers, writers and accessors are generic functions, and a slot's
`:type` is checked on a write.

```lisp
(macroexpand-1 '(define-condition late-shipment () ((days :initarg :days))))
;; => (PROGN
;;      (DEFCLASS LATE-SHIPMENT (CONDITION) ((DAYS :INITARG :DAYS))
;;        (:METACLASS COMMON-LISP::CONDITION-CLASS))
;;      (QUOTE LATE-SHIPMENT))

(define-condition stock-low (warning)
  ((sku :initarg :sku :reader stock-low-sku))
  (:report "Stock is low."))
(slot-value (make-condition 'stock-low :sku "A-100") 'sku)   ; => "A-100"
(class-of #'stock-low-sku)
;; => #<COMMON-LISP::FUNCALLABLE-STANDARD-CLASS STANDARD-GENERIC-FUNCTION>
```

`make-condition` makes an instance of the class its type names. A
compound type specifier such as `(or program-error type-error)` makes one
of the first condition class that is of that type.

```lisp
(type-of (make-condition '(or program-error type-error)))
;; => SIMPLE-TYPE-ERROR
```

## Reporting

`:report` becomes a `print-object` method on the condition's class that
runs the report when `*print-escape*` is nil and leaves an escaped print
to the method below it. The method on `condition` itself prints
`#<TYPE>`. `princ`, `princ-to-string` and `~A` bind `*print-escape*` to
nil before `print-object` runs, which is how they get the report.

```lisp
(macroexpand-1 '(define-condition stock-low (warning)
                  ((sku :initarg :sku :reader stock-low-sku))
                  (:report "Stock is low.")))
;; => (PROGN
;;      (DEFCLASS STOCK-LOW (WARNING) ((SKU :INITARG :SKU :READER STOCK-LOW-SKU))
;;        (:METACLASS COMMON-LISP::CONDITION-CLASS))
;;      (DEFMETHOD PRINT-OBJECT ((COMMON-LISP::%CONDITION STOCK-LOW) COMMON-LISP::%STREAM)
;;        (IF *PRINT-ESCAPE*
;;            (CALL-NEXT-METHOD)
;;            (WRITE-STRING "Stock is low." COMMON-LISP::%STREAM)))
;;      (QUOTE STOCK-LOW))

(prin1-to-string (make-condition 'stock-low))   ; => "#<STOCK-LOW>"
(princ-to-string (make-condition 'stock-low))   ; => "Stock is low."
```

## Where the Zig errors go

Each member of `NativeError` maps to one condition class, and the raise
sites fill the slots that class defines. `NativeError` is declared in
`src/eval/function.zig`:

```zig
pub const NativeError = error{
    UnboundVariable,
    UnboundFunction,
    NotCallable,
    BadArgList,
    NoSpecialFormHandler,
    WrongArgCount,
    TypeError,
    ControlError,
    BlockReturn,
    Go,
    Throw,
    ProgramError,
    DivisionByZero,
    ArithmeticError,
    FloatingPointOverflow,
    FloatingPointUnderflow,
    FileError,
    EndOfFile,
    ReaderError,
    PrintNotReadable,
    NoOutputStream,
    Quit,
    NoSuchPackage,
    PackageError,
    StackExhausted,
    FaslVersion,
} || std.mem.Allocator.Error || std.Io.Writer.Error;
```

Three fields go on the
evaluator alongside `error_symbol`, set at the raise site and read when
the condition is built:

- `error_datum`, the object that was wrong.
- `error_expected`, the type specifier it failed.
- `error_message`, the format control and arguments where the raise site
  had them.

The fields as `src/eval/eval.zig` declares them:

```zig
    error_symbol: Value = .{ .raw = 0 },
    error_condition: Value = .{ .raw = 0 },
    error_datum: Value = .{ .raw = 0 },
    error_expected: Value = .{ .raw = 0 },
```

A condition an `error` builds rides through the unwind on the evaluator,
so `%catch-error` and `ignore-errors` hand back the object itself rather
than a name. A failure a native raised where no handler was established
carries no object, so those two hand back the keyword and `%coerce-caught` builds a condition of the type
`*native-condition-types*` maps that name to. Either way what a handler
sees is a condition it can dispatch on and read slots from.

```lisp
(assoc :|TypeError| common-lisp::*native-condition-types*)
;; => (:|TypeError| . TYPE-ERROR)
(common-lisp::%coerce-caught :|DivisionByZero|)          ; => #<DIVISION-BY-ZERO>
(multiple-value-list (ignore-errors (error "Count ~a is negative." -4)))
;; => (NIL #<SIMPLE-ERROR>)
(multiple-value-list (ignore-errors (car 1)))           ; => (NIL #<TYPE-ERROR>)
```

## The handler stack

Handlers live in `*handler-clusters*`, a special variable holding one
cluster per `handler-bind`. Binding it rather than pushing onto a stack
is what unwinds them: a non-local exit out of the body restores the outer
clusters with no cleanup of its own.

```lisp
common-lisp::*handler-clusters*                         ; => NIL
(handler-bind ((warning #'identity))
  common-lisp::*handler-clusters*)
;; => (((WARNING . #<FUNCTION IDENTITY>)))
(handler-bind ((warning #'identity))
  (handler-bind ((error #'identity))
    (length common-lisp::*handler-clusters*)))          ; => 2
```

`signal` walks the clusters from the innermost outward, calls each
handler whose type the condition belongs to, and carries on past a
handler that returns. Each handler runs with only the clusters outside
its own bound, which is what keeps a condition a handler signals from
reaching that handler again.

`handler-case` is `handler-bind` around a `tagbody`: its handler records
the condition and jumps out, so the clause body runs after the unwind
rather than inside the handler's extent. It also wraps the body in
`%catch-error`, which is where a failure that unwinds past every handler
is caught.

With `hc.lisp` holding

```lisp
(pprint (macroexpand-1 '(handler-case (parse-line text) (error (c) c))))
```

a fresh session prints the expansion:

```sh
$ zisp -q --batch --load hc.lisp
(BLOCK
 #:DONE606
 (LET
  ((#:CONDITION607 NIL))
  (DECLARE (IGNORABLE #:CONDITION607))
  (TAGBODY
   (LET
    ((#:OUTCOME608
      (MULTIPLE-VALUE-LIST
       (COMMON-LISP::%CATCH-ERROR
        (HANDLER-BIND
         ((ERROR
           (LAMBDA
            (COMMON-LISP::%CONDITION)
            (SETQ #:CONDITION607 COMMON-LISP::%CONDITION)
            (GO #:CLAUSE609))))
         (PARSE-LINE TEXT))))))
    (IF
     (CAR #:OUTCOME608)
     (PROGN
      (SETQ #:CONDITION607 (COMMON-LISP::%COERCE-CAUGHT (CAR #:OUTCOME608)))
      (WHEN (TYPEP #:CONDITION607 (QUOTE ERROR)) (GO #:CLAUSE609))
      (COMMON-LISP::%RESIGNAL #:CONDITION607))
     (RETURN-FROM #:DONE606 (VALUES-LIST (CDR #:OUTCOME608)))))
   #:CLAUSE609
   (RETURN-FROM #:DONE606 (LET ((C #:CONDITION607)) C)))))
```

A failure a native raised goes through the clusters as well. When it
unwinds out of `eval`, the evaluator builds its condition with
`%coerce-caught` and hands it to `%run-handlers`. If every handler
declines, the condition is left in `error_condition`, so the frames
further out pass it on without offering it again and `%catch-error`
hands back that same object.
