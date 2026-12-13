---
title: "Packages"
slug: packages
order: 8
description: "What COMMON-LISP exports, the EXTENSIONS package, correctable package errors, and compiling a file."
toc: true
---
`COMMON-LISP` exports the 978 symbols the standard names and no others.
The implementation's own helpers, whose names hold a `%`, are internal to
it: a program reaches one as `cl::%name`.

```lisp
(let ((count 0))
  (do-external-symbols (symbol "COMMON-LISP") (incf count))
  count)                                        ; => 978
(find-symbol "%STRUCTURE-P" "COMMON-LISP")      ; => COMMON-LISP::%STRUCTURE-P, :INTERNAL
```

    (cl::%structure-p x)

What zisp adds for programs to call is exported from `EXTENSIONS`, whose
nickname is `EXT`, and `COMMON-LISP-USER` uses it, so `(gc)`, `(quit)`
and `ext:*evaluator-mode*` read there unqualified. `COMMON-LISP` holds
these symbols too, internally, so the implementation's Lisp sources name
them without a prefix.

A character is a string designator, so `(find-package #\Z)` finds the
package named `Z`.

```lisp
(package-nicknames "EXTENSIONS")      ; => ("EXT")
(package-use-list "COMMON-LISP-USER")
; => (#<PACKAGE "COMMON-LISP"> #<PACKAGE "EXTENSIONS">)
(find-symbol "GC" "EXT")              ; => GC, :EXTERNAL
(find-symbol "GC" "COMMON-LISP")      ; => GC, :INTERNAL
ext:*evaluator-mode*                  ; => :INTERPRET
(make-package "Z")                    ; => #<PACKAGE "Z">
(find-package #\Z)                    ; => #<PACKAGE "Z">
```

## Correctable errors

These signal a `package-error` with a `continue` restart:

| Operation | Error | What `continue` does |
| --- | --- | --- |
| `make-package` | the name is taken | returns the package that has it |
| `make-package` | a nickname is taken | leaves that nickname out |
| `delete-package` | no package has the name | returns `nil` |
| `delete-package` | other packages use it | has them stop using it, then deletes it |
| `import` | a different symbol of that name is accessible | leaves the symbol out |
| `defpackage` | `:import-from` or `:shadowing-import-from` names a missing symbol | leaves the symbol out |

A handler that invokes `continue` gets the result in the table. This
runs after `Z` was made above:

```lisp
(defmacro continuing (&body body)
  `(handler-bind ((package-error (lambda (condition)
                                   (declare (ignore condition))
                                   (invoke-restart 'continue))))
     ,@body))

(eq (find-package "Z") (continuing (make-package "Z")))   ; => T
(package-nicknames (continuing (make-package "WAREHOUSE" :nicknames '("Z" "WH"))))
; => ("WH")
(continuing (delete-package "NO-SUCH-PACKAGE"))           ; => NIL

(defpackage "INVENTORY" (:use "CL") (:export "RESTOCK"))
(make-package "SHIPPING" :use '("CL" "INVENTORY"))
(continuing (delete-package "INVENTORY"))                 ; => T
(package-use-list "SHIPPING")         ; => (#<PACKAGE "COMMON-LISP">)

(intern "TOTAL" "SHIPPING")
(continuing (import (make-symbol "TOTAL") "SHIPPING"))
(symbol-package (find-symbol "TOTAL" "SHIPPING"))         ; => #<PACKAGE "SHIPPING">

(continuing (defpackage "RECEIVING" (:import-from "CL" "CAR" "NO-SUCH-SYMBOL")))
(find-symbol "NO-SUCH-SYMBOL" "RECEIVING")                ; => NIL, NIL
```

Without a handler the error reaches the caller:

```lisp
(handler-case (make-package "Z")
  (package-error (condition) (package-name (package-error-package condition))))
; => "Z"
```

`defpackage` signals a `program-error` when it is given `:size` or
`:documentation` twice, when a name appears in more than one of
`:shadow`, `:shadowing-import-from`, `:import-from` and `:intern`, and
when a name is in both `:intern` and `:export`.

```lisp
(handler-case (defpackage "BAD" (:size 10) (:size 20))
  (program-error (condition) (type-of condition)))        ; => PROGRAM-ERROR
(handler-case (defpackage "BAD" (:shadow "LIST") (:intern "LIST"))
  (program-error (condition) (type-of condition)))        ; => PROGRAM-ERROR
(handler-case (defpackage "BAD" (:intern "COUNT") (:export "COUNT"))
  (program-error (condition) (type-of condition)))        ; => PROGRAM-ERROR
```

## Compiling a file

`compile-file` evaluates a file's `in-package` and `defpackage` forms as
it compiles them, so the forms after them are read in the package they
name, and it puts `*package*` back when it is done. A fasl written as
text names every symbol with its package, so it reads back the same in
whatever package is current.

`shelf.lisp` defines a package and a structure, and returns a literal
structure, so its fasl is written as text:

```lisp
(defpackage "SHELF" (:use "CL") (:export "DEFAULT-BIN" "BIN-LABEL"))
(in-package "SHELF")
(eval-when (:compile-toplevel :load-toplevel :execute)
  (defstruct bin label count)
  (defmethod make-load-form ((b bin) &optional env)
    (make-load-form-saving-slots b :environment env)))
(defun default-bin () #.(make-bin :label "A-12" :count 40))
```

Compiling it leaves `*package*` as it was, and each form of the fasl
names its symbols with their packages:

```sh
$ zisp -q --batch \
    --eval '(file-namestring (compile-file "shelf.lisp"))' \
    --eval '(package-name *package*)'
"shelf.zfasl"
"COMMON-LISP-USER"
$ grep 'DEFUN SHELF::COPY-BIN' shelf.zfasl
(COMMON-LISP:DEFUN SHELF::COPY-BIN (COMMON-LISP::%STRUCT) (COMMON-LISP::%COPY-STRUCTURE COMMON-LISP::%STRUCT))
```

Loaded from a package that uses no other package, it reads the same:

```sh
$ zisp -q --batch \
    --eval '(make-package "ELSEWHERE" :use nil)' \
    --eval '(in-package "ELSEWHERE")' \
    --eval '(cl:load "shelf.zfasl")' \
    --eval '(shelf:bin-label (shelf:default-bin))'
#<PACKAGE "ELSEWHERE">
#<PACKAGE "ELSEWHERE">
COMMON-LISP:T
"A-12"
```
