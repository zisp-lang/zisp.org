---
title: "The EXT package"
slug: ext
order: 9
description: "Every symbol the EXTENSIONS package exports, with what each does and an example run through zisp."
toc: true
---
What zisp adds to the standard for programs to call is exported from the
package `EXTENSIONS`, nicknamed `EXT`. `COMMON-LISP-USER` uses it, so
`(gc)` and `(quit)` read there without a prefix. `COMMON-LISP` holds the
same symbols internally, so the implementation's own Lisp sources name
them unqualified too. [Packages](/docs/packages) describes the layout.

## The package and its symbols

The package exports 52 symbols:

```lisp
(let ((names '()))
  (do-external-symbols (symbol "EXT") (push (symbol-name symbol) names))
  (format t "~{~<~%~1,80:;~A~>~^ ~}~%" (sort names #'string<)))
```

```
%RANDOM-STATE-FROM-WORDS %WALK-HEAP *COMMAND-LINE-ARGUMENTS*
*DERIVE-FUNCTION-TYPES* *EVALUATOR-MODE* *GC-MAJOR-FLOOR* *GC-NURSERY-BYTES*
*GC-TRIGGER* *GC-VERBOSE* *MODULE-PROVIDER-FUNCTIONS* *NATIVE-CODE*
*TCO-FRAME-COUNTER* BACKTRACE CANCEL-FINALIZATION CONDITION-TYPE-NAME
CONDITIONP DECODING-ERROR DELETE-DIRECTORY DOHASH EXIT FASL-VERSION-ERROR
FINALIZE FIND-CONDITION-CLASS GC INTERACTIVE-INTERRUPT MAKE-WEAK-POINTER
OPEN-TCP-STREAM POSIX-GETENV PROCESS PROCESS-ALIVE-P PROCESS-CLOSE
PROCESS-ERROR PROCESS-EXIT-CODE PROCESS-INPUT PROCESS-KILL PROCESS-OUTPUT
PROCESS-P PROCESS-PID PROCESS-STATUS PROCESS-WAIT QUASIQUOTE QUIT RUN-PROGRAM
SAVE-IMAGE UNICODE-CAPITALIZE UNICODE-DOWNCASE UNICODE-UPCASE UNQUOTE
UNQUOTE-SPLICING WEAK-POINTER WEAK-POINTER-VALUE WEAK-POINTERP
```

```lisp
(package-nicknames "EXTENSIONS")                    ; => ("EXT")
(find-symbol "SAVE-IMAGE" "COMMON-LISP-USER")       ; => SAVE-IMAGE, :INHERITED
(find-symbol "GC" "COMMON-LISP")                    ; => GC, :INTERNAL
(eq 'gc 'ext:gc)                                    ; => T
```

The foreign function interface, the metaobject protocol and the Zig
compile-time interface are not in `EXT`. Each has a package of its own:

```lisp
(mapcar #'package-nicknames (list "ZISP-FFI" "ZISP-MOP" "ZISP-ZIG"))
; => (("FFI") ("MOP") ("ZIG"))
```

[The FFI](/docs/ffi), [CLOS](/docs/clos) and
[comptime Lisp](/docs/comptime-lisp) cover those.

Two names start with `%`. They are exported because printed or saved
data refers to them, not because a program is expected to call them.

Each example below is a top-level form in a file passed to
`zisp -q --batch --load`, unless a shell session is shown.

## Images

### `ext:save-image` *path* `&key` `:executable` `:toplevel`

Writes everything the session holds to the file *path* and returns `T`.
`zisp --image path` starts a later session from that file instead of
from the image zisp holds. *path* must be a string. Variable values,
function definitions and the current settings of variables such as
`ext:*evaluator-mode*` all come back. [Image format](/docs/image-format)
describes the file, and [the command line](/docs/cli) the `--image`
option.

`stock.lisp`:

```lisp
(defvar *stock* (list :bolts 120 :nuts 340 :washers 75))
(defun stock-of (item) (getf *stock* item))
(setf ext:*evaluator-mode* :compile)
(ext:save-image "stock.zimg")
```

```sh
$ zisp -q --batch --load stock.lisp
$ zisp -q --image stock.zimg --batch --eval '(stock-of :washers)' --eval 'ext:*evaluator-mode*'
75
:COMPILE
```

A pathname is refused, and a directory that does not exist is a file
error:

```lisp
(handler-case (ext:save-image #p"stock.zimg") (type-error (e) (type-of e)))
; => TYPE-ERROR
(handler-case (ext:save-image "/no/such/directory/stock.zimg")
  (file-error (e) (type-of e)))
; => FILE-ERROR
```

With `:executable t`, the file holds a copy of the zisp program
followed by the image, and runs as a program of its own, with no `zisp`
needed on the `PATH`. The file is made readable and runnable by
everyone and writable by its owner. `:toplevel` names a function the
program calls when it starts, with `ext:*command-line-arguments*`
bound to a list of every argument it was given. The program exits with
the code `quit` gives, with 0 when the function returns, and with 1
after printing the report of an error it does not handle.

`report.lisp`:

```lisp
(defvar *stock* (list :bolts 120 :nuts 340 :washers 75))
(defun report ()
  (dolist (item ext:*command-line-arguments*)
    (format t "~A ~D~%" item (getf *stock* (intern (string-upcase item) :keyword))))
  (quit (length ext:*command-line-arguments*)))
(ext:save-image "report" :executable t :toplevel 'report)
```

```sh
$ zisp -q --batch --load report.lisp
$ ./report bolts washers; echo "exit=$?"
bolts 120
washers 75
exit=2
```

An executable saved without `:toplevel` takes the options `zisp`
takes, and starts from its own image:

```sh
$ zisp -q --batch --eval '(defun shelf-count () 12)' --eval '(ext:save-image "stock" :executable t)'
SHELF-COUNT
T
$ ./stock -q --batch --eval '(shelf-count)'
12
```

`:toplevel` without `:executable t` is a program error, and a
`:toplevel` that is neither a symbol nor a function is a type error:

```lisp
(handler-case (ext:save-image "stock.zimg" :toplevel 'car)
  (program-error (e) (type-of e)))
; => PROGRAM-ERROR
(handler-case (ext:save-image "stock" :executable t :toplevel 42)
  (type-error (e) (type-of e)))
; => TYPE-ERROR
```

A build without file system code (see [embedding](/docs/embedding))
leaves `ext:save-image` undefined.

### `ext:%walk-heap` *root*

Walks everything reachable from *root* with the collector's marker, the
same walk `ext:save-image` makes, and returns two values: how many
objects it reached, not counting what is reachable only through a
symbol, and how many symbols. A list of two strings and a vector is three
conses and three other objects, ending in `NIL`:

```lisp
(defvar *order* (list "bolts" "nuts" (vector 12 40 6)))
(multiple-value-list (ext:%walk-heap *order*))           ; => (6 1)
(multiple-value-list (ext:%walk-heap (list 'bolts 'nuts))) ; => (2 3)
(multiple-value-list (ext:%walk-heap 42))                ; => (0 0)
```

## The collector

[The collector](/docs/gc) describes the generations, the nursery, and
what a minor and a major collection each cover.

### `ext:gc` &optional *ignored*

Runs a major collection where it is called and returns `T`. That
collection marks and sweeps in place. A second one runs once the
evaluator is next back at a top-level form, the point where every live
value is known to the root scan, and copies the young objects out of the
nursery. The optional argument is accepted and ignored.

`room` prints a summary to `*standard-output*` as well as returning its
figures, so the helper below sends that summary nowhere:

```lisp
(gc)                                                ; => T
(defun figure (name)
  (let ((*standard-output* (make-broadcast-stream)))
    (getf (room) name)))
(defun collect-now () (gc) (figure :collections))
(defvar *before* (figure :collections))
(- (collect-now) *before*)                          ; => 1
(- (figure :collections) *before*)                  ; => 2
(handler-case (gc :full :now) (program-error (e) (type-of e)))
; => PROGRAM-ERROR
```

The call inside `collect-now` counts the collection it ran. The next
top-level form also sees the one that ran at the top level.

### `ext:*gc-trigger*`

How many bytes may be handed out between collections. A collection also
starts once the nursery has handed out its budget, whichever comes
first. The default is 8388608 (8 MB). A smaller value collects more
often:

```lisp
(defparameter *gc-trigger* 262144)
(defvar *start* (figure :collections))
(dotimes (i 200000) (cons i i))
(- (figure :collections) *start*)                   ; => 1
```

The same loop at the default trigger runs no collection.

### `ext:*gc-nursery-bytes*`

How many bytes each of the nursery's two regions, one for conses and one
for other objects, may hand out. Zero turns the nursery off, so every
allocation goes to the tenured space and every collection marks and
sweeps. The variable is unbound in a fresh session, and each region then
holds 8388608 bytes, which `room` reports as `:nursery-capacity`.
A value is read at the next collection. A negative value or a
non-integer is ignored, and making the variable unbound again keeps the
last size it set:

```lisp
(boundp '*gc-nursery-bytes*)                        ; => NIL
(figure :nursery-capacity)                          ; => 8388608
(defparameter *gc-nursery-bytes* 524288)
(gc)
(figure :nursery-capacity)                          ; => 524288
(defparameter *gc-nursery-bytes* -1)
(gc)
(figure :nursery-capacity)                          ; => 524288
(makunbound '*gc-nursery-bytes*)
(gc)
(figure :nursery-capacity)                          ; => 524288
```

[The collector](/docs/gc) has an example with the nursery turned off.

### `ext:*gc-major-floor*`

The smallest tenured space, in bytes, that a major collection is started
for on its own. Below it, only minor collections run unless `(gc)` asks
for one. The default is 1048576 (1 MB). This file keeps 60 lists of
20000 conses alive:

```lisp
(defparameter *gc-major-floor* 100000000)
(defvar *kept* nil)
(defvar *majors* (figure :major-collections))
(dotimes (i 30) (push (make-list 20000 :initial-element i) *kept*))
(dotimes (i 30) (push (make-list 20000 :initial-element i) *kept*))
(- (figure :major-collections) *majors*)            ; => 0
```

Without the `defparameter`, the same file runs 1 major collection.

### `ext:*gc-verbose*`

When true, each collection that runs at a top-level form prints the live
bytes and how many bytes it reclaimed. The default is `NIL`. `readings.lisp`:

```lisp
(defvar *readings* (make-list 50000 :initial-element 21.5))
(setq *readings* nil)
(setf *gc-verbose* t)
(gc)
(setf *gc-verbose* nil)
```

```sh
$ zisp -q --batch --load readings.lisp
;; GC: 1293520 bytes live, 362696 reclaimed
```

## Weak pointers and finalization

[The collector](/docs/gc) describes how a collection breaks a weak
pointer and when a finalizer runs.

### `ext:make-weak-pointer` *object*

Returns a weak pointer to *object*: a reference the collector does not
follow, so it does not keep *object* alive.

### `ext:weak-pointer-value` *weak-pointer*

Returns two values: the object and `T` while the pointer still refers to
it, `NIL` and `NIL` once a collection has reclaimed it. The second value
tells a broken pointer from one made to `NIL`. A fixnum or other
immediate value is never reclaimed. The `(gc)` below reclaims the list:

```lisp
(defvar *readings* (list 18.5 19.0 21.5))
(defvar *to-readings* (ext:make-weak-pointer *readings*))
(multiple-value-list (ext:weak-pointer-value *to-readings*))
; => ((18.5 19.0 21.5) T)
(setq *readings* nil)
(gc)
(multiple-value-list (ext:weak-pointer-value *to-readings*))
; => (NIL NIL)
(multiple-value-list (ext:weak-pointer-value (ext:make-weak-pointer nil)))
; => (NIL T)
(multiple-value-list (ext:weak-pointer-value (ext:make-weak-pointer 42)))
; => (42 T)
(handler-case (ext:weak-pointer-value '(18.5)) (type-error (e) (type-of e)))
; => TYPE-ERROR
```

### `ext:weak-pointerp` *object*

Returns `T` for a weak pointer and `NIL` for anything else. The type of
a weak pointer is `ext:weak-pointer`. It prints with its referent, or as
broken once a collection has reclaimed the referent:

```lisp
(defvar *pointer* (ext:make-weak-pointer "inventory.csv"))
(list (ext:weak-pointerp *pointer*) (ext:weak-pointerp "inventory.csv"))
; => (T NIL)
(type-of *pointer*)                                 ; => WEAK-POINTER
(typep *pointer* 'ext:weak-pointer)                 ; => T
(prin1-to-string *pointer*)                         ; => "#<WEAK-POINTER \"inventory.csv\">"
```

A broken pointer prints as `#<WEAK-POINTER broken>`.

### `ext:finalize` *object* *function*

Registers *function*, called with no arguments, to run once *object* has
been reclaimed, and returns *object*. The registration holds *object*
through a weak pointer. A function that closes over *object* would keep
it alive, so a finalizer closes over what it needs instead. *function*
must be a function object: a symbol naming one is a type error.

### `ext:cancel-finalization` *object*

Removes every finalizer registered for *object*. Returns `T` when there
was one and `NIL` when there was none.

```lisp
(defvar *closed* '())
(defun note-closed () (push :inventory *closed*))
(defun note-orders () (push :orders *closed*))
(defvar *inventory* (list :file "inventory.csv"))
(defvar *orders* (list :file "orders.csv"))
(ext:finalize *inventory* #'note-closed)            ; => (:FILE "inventory.csv")
(ext:finalize *orders* #'note-orders)
(ext:finalize *orders* #'note-orders)
(ext:cancel-finalization *orders*)                  ; => T
(ext:cancel-finalization *orders*)                  ; => NIL
(setq *inventory* nil *orders* nil)
(gc)
(gc)
*closed*                                            ; => (:INVENTORY)
(handler-case (ext:finalize (list 1) 'note-closed) (type-error (e) (type-of e)))
; => TYPE-ERROR
```

## Debugging and introspection

### `ext:backtrace`

Returns the calls in progress, innermost first, each as
`(name position arguments)`. The name is a string, or `NIL` for an
anonymous function. The position is `(file line column)` where the call
was written, or `NIL` where that was not recorded. Taken from a debugger
hook or the debugger, it starts at the call that signaled.
[Conditions](/docs/conditions) has an example of that case.

`stock-check.lisp` prints each frame with the file name shortened:

```lisp
(defun reorder-level (item)
  (mapcar (lambda (frame)
            (destructuring-bind (name (file line column) arguments) frame
              (list name (file-namestring file) line column arguments)))
          (ext:backtrace)))
(defun check-stock (item) (let ((frames (reorder-level item))) frames))
(check-stock "nuts")
; => (("REORDER-LEVEL" "stock-check.lisp" 6 41 ("nuts"))
;     ("CHECK-STOCK" "stock-check.lisp" 7 8 ("nuts")))
(ext:backtrace)                                     ; => NIL
```

A call in tail position replaces its caller's frame. The list still
holds the caller, after the call that replaced it, keeping the newest
eight for one call.

### `ext:*tco-frame-counter*`

A symbol macro that expands to the number of calls in progress. A call in
tail position replaces its caller's frame, so a tail-recursive loop keeps
the count where it started:

```lisp
(defun depth-at (n)
  (if (= n 0) ext:*tco-frame-counter* (let ((depth (depth-at (1- n)))) depth)))
(defun count-down (n)
  (if (= n 0) ext:*tco-frame-counter* (count-down (1- n))))
(list (depth-at 0) (depth-at 3))                    ; => (1 4)
(list (count-down 0) (count-down 100000))           ; => (1 1)
(macroexpand-1 'ext:*tco-frame-counter*)            ; => (COMMON-LISP::%FRAME-COUNT), T
```

### `ext:conditionp` *object*

Returns `T` for a condition object and `NIL` for anything else, a
condition class included.

### `ext:find-condition-class` *name* &optional (*errorp* `t`)

Returns the class *name* names when it is a condition type. Otherwise it
signals an error, or returns `NIL` when *errorp* is false.

### `ext:condition-type-name` *condition*

Returns the name of the condition's class.

```lisp
(define-condition low-stock (warning) ((item :initarg :item :reader low-stock-item)))
(ext:conditionp (make-condition 'low-stock :item "nuts"))  ; => T
(ext:conditionp "nuts")                                    ; => NIL
(ext:conditionp (find-class 'low-stock))                   ; => NIL
(ext:find-condition-class 'low-stock)
; => #<COMMON-LISP::CONDITION-CLASS LOW-STOCK>
(ext:find-condition-class 'hash-table nil)                 ; => NIL
(handler-case (ext:find-condition-class 'hash-table) (error (e) (princ-to-string e)))
; => "HASH-TABLE does not name a condition type."
(ext:condition-type-name (make-condition 'low-stock :item "nuts"))
; => LOW-STOCK
(handler-case (/ 1 0) (error (e) (ext:condition-type-name e)))
; => DIVISION-BY-ZERO
(handler-case (car 5) (error (e) (ext:condition-type-name e)))
; => TYPE-ERROR
```

### `ext:fasl-version-error`

A condition type, a subtype of `file-error`. `load` signals it for a
compiled file whose major version or instruction set is not the one this
zisp writes, before anything in the file runs.
[FASL format](/docs/fasl-format) describes the header. `old.zfasl` is a
fasl of `(defun c->f (c) (+ 32 (* 9/5 c)))` with its major version byte
changed to 2:

```lisp
(handler-case (load "old.zfasl")
  (ext:fasl-version-error (e) (list (type-of e) (typep e 'file-error))))
; => (FASL-VERSION-ERROR T)
(fboundp 'c->f)                                     ; => NIL
(handler-case (load "old.zfasl")
  (ext:fasl-version-error (e) (file-error-pathname e)))
; => NIL
```

The condition does not carry the file's pathname, so
`file-error-pathname` returns `NIL`.

### `ext:decoding-error`

A condition type, a subtype of `stream-error`. Reading a character
signals it when the bytes at the read position are not a character in
the stream's external format. The stream is the one being read, and the
read position has moved past the byte, so the next read starts after it.
`bad.txt` holds the bytes 104, 105, 255 and 10:

```lisp
(with-open-file (in "bad.txt")
  (handler-case (read-line in)
    (ext:decoding-error (e)
      (list (type-of e) (typep e 'stream-error) (eq (stream-error-stream e) in)
            (read-line in)))))
; => (DECODING-ERROR T T "")
```

### `ext:interactive-interrupt`

A condition type, a subtype of `serious-condition` and not of `error`.
Ctrl-C at the REPL signals it while a form runs, under a `continue`
restart that resumes the form. A handler for `error` does not take it:

```lisp
(handler-case (loop)
  (ext:interactive-interrupt () :stopped))
; Ctrl-C => :STOPPED
```

## The compiler

[Bytecode](/docs/bytecode) describes the compiler these variables
control, and [optimize levels](/docs/optimize-levels) the declarations it
reads.

### `ext:*evaluator-mode*`

`:interpret` by default. When it is `:compile`, `eval`, `load` and the
REPL compile each top-level form and call the result. Any other value
interprets. `load` binds it to `:compile` while it reads a fasl that
`compile-file` wrote as text.

```lisp
ext:*evaluator-mode*                                ; => :INTERPRET
(setf ext:*evaluator-mode* :compile)
(defun pallet-weight (boxes) (* boxes 18))
(compiled-function-p #'pallet-weight)               ; => T
(setf ext:*evaluator-mode* :interpret)
(defun crate-weight (boxes) (* boxes 6))
(compiled-function-p #'crate-weight)                ; => NIL
(let ((ext:*evaluator-mode* :compile))
  (compiled-function-p (eval '(lambda (boxes) (* boxes 4)))))
; => T
```

### `ext:*derive-function-types*`

`NIL` by default. When true, a call to a compiled global function is
typed by the result type the compiler derived for that function, and the
result is checked against it. It is off by default because a global
function can be redefined to return something else.

```lisp
(defun shelf-count () 48)
(compile 'shelf-count)
(setf ext:*derive-function-types* t)
(defun twice-shelf () (+ (shelf-count) (shelf-count)))
(compile 'twice-shelf)
(disassemble 'twice-shelf)
(twice-shelf)                                       ; => 96
```

```listing
Disassembly of TWICE-SHELF
0 required, 0 optional, 0 locals
    0  CALL_GLOBAL 0 0 single 0  ; constant 0
    3  CHECK_TYPE 1  ; constant 1
    4  CALL_GLOBAL 0 0 single 1  ; constant 0
    7  CHECK_TYPE 1  ; constant 1
    8  ADD_FIXNUMS
    9  RETURN
Constants:
    0  SHELF-COUNT
    1  (INTEGER 48 48)
```

With the variable left `NIL`, the same function compiles to a generic
add with no checks:

```listing
Disassembly of TWICE-SHELF
0 required, 0 optional, 0 locals
    0  CALL_GLOBAL 0 0 single 0  ; constant 0
    3  CALL_GLOBAL 0 0 single 1  ; constant 0
    6  ADD
    7  RETURN
Constants:
    0  SHELF-COUNT
```

### `ext:*native-code*`

`T` by default on macOS on aarch64 and x86_64 and on Linux on x86_64,
and `NIL` on other hosts and in zisp built with `zig build
-Dnative-code=false`. When true, `compile` and `compile-file` also make
machine code for a function when the native backend handles every form
in it: fixnum arithmetic and comparison, single-float arithmetic and
comparison on declared floats, `if` and the other forms that branch,
local variables and loops, conses and lists, reads and writes of vector
elements, calls to global functions, `funcall`, a `catch` whose value
is used as one value or not used, and `throw` of one value. A
function with any other form runs as bytecode. A call to a function
with machine code runs the machine code. `disassemble` lists its
bytecode and then its machine code. `compile-file` saves the machine
code in the fasl and `ext:save-image` saves it in the image, and both
load it again in a zisp of the same build on the same machine. Any
other zisp runs the bytecode saved with it.

```lisp
(defun shelf-total (shelves per-shelf) (* shelves per-shelf))
(compile 'shelf-total)                              ; machine code
(let ((ext:*native-code* nil))
  (compile 'shelf-total))                           ; bytecode alone
(shelf-total 12 48)                                 ; => 576
```

## Files and the process

### `ext:delete-directory` *pathspec*

Removes an empty directory and returns `T`. A directory that is missing
or not empty is a `file-error`. *pathspec* may be a string or a
pathname. A build without file system code leaves it undefined.

```lisp
(ensure-directories-exist "reports/2026/")
(ext:delete-directory "reports/2026/")              ; => T
(null (probe-file "reports/2026/"))                 ; => T
(handler-case (ext:delete-directory "reports/2026/") (file-error (e) (type-of e)))
; => FILE-ERROR
(with-open-file (out "reports/summary.txt" :direction :output :if-exists :supersede)
  (write-line "total 42" out))
(handler-case (ext:delete-directory "reports/") (file-error (e) (type-of e)))
; => FILE-ERROR
(delete-file "reports/summary.txt")
(ext:delete-directory #p"reports/")                 ; => T
```

### `ext:*command-line-arguments*`

The arguments after the script's name on zisp's command line, as a list
of strings, or `NIL` when zisp runs no script. The example is a shell
session, since the arguments are set when zisp starts:

```sh
$ cat count-shelves.lisp
(format t "~S~%" ext:*command-line-arguments*)
$ zisp count-shelves.lisp aisle-3 aisle-7
("aisle-3" "aisle-7")
$ zisp -q --batch --eval 'ext:*command-line-arguments*'
NIL
```

### `ext:posix-getenv` *name*

Returns the value of the environment variable *name* as a string, or
`NIL` when it is unset. *name* must be a string. A freestanding build or
a build for WASI leaves out the code that reads the environment, so
there a call signals `undefined-function`. The example is a shell
session, since the variable is set when zisp starts:

```sh
$ unset ZISP_UNSET_VARIABLE
$ ZISP_STOCK_FILE=/var/stock.txt zisp -q --batch --eval '(ext:posix-getenv "ZISP_STOCK_FILE")' --eval '(ext:posix-getenv "ZISP_UNSET_VARIABLE")' --eval '(handler-case (ext:posix-getenv (quote stock)) (type-error (e) (type-of e)))'
"/var/stock.txt"
NIL
TYPE-ERROR
```

### `ext:run-program` *program* *arguments* &key *search* *input* *output* *error* *directory* (*wait* `t`)

Runs *program* with *arguments*, a list of strings, and returns a
`process`. With *wait* true, the default, it waits for the program to
exit first. *program* is a string or a pathname. With *search* true, a
name with no slash is looked up in `PATH`. Without it, such a name is a
file in the directory the program runs in. *directory* is that
directory, and it defaults to the one zisp runs in.

*input* says what the program reads on its standard input:

* `NIL`, the default, gives it nothing to read.
* A stream is read to its end, and what it holds is sent to the
  program. `T` stands for `*standard-input*`.
* A string or a pathname names a file the program reads.
* `:stream`, with *wait* false, makes a stream in `process-input` that
  writes to the program. Closing that stream ends the program's input.

*output* and *error* say where the program's standard output and
standard error go:

* `NIL`, the default, discards them.
* `T` writes them to `*standard-output*`.
* A stream receives them. With *wait* false, it receives them when
  `process-wait` runs.
* A string or a pathname names a file they are added to the end of. The
  file is made when it is missing.
* `:stream` keeps them in `process-output` and `process-error`. With
  *wait* true they are read back from a string input stream. With *wait*
  false the stream reads from the program's pipe as the program writes,
  so a read waits until the program has written something or exited.
* `:output`, for *error* only, sends standard error where standard
  output goes.

Any other value is a `type-error`, signalled before the program runs.
*input* `:stream` with *wait* true is an `error`, and so is a program
that cannot be started. Writing to a program that has closed its input
is a `stream-error`. A freestanding build or a build for WASI cannot
start a process, so there a call signals `undefined-function`.

```lisp
(let ((process (ext:run-program "/bin/echo" '("hi") :output :stream)))
  (list (ext:process-exit-code process) (read-line (ext:process-output process))))
; => (0 "hi")
(ext:process-exit-code (ext:run-program "/bin/sh" '("-c" "exit 3")))
; => 3
(with-output-to-string (out)
  (ext:run-program "sh" '("-c" "echo stocked; echo short >&2") :search t :output out :error :output))
; => "stocked
;     short
;     "
(with-output-to-string (out)
  (ext:run-program "sort" nil :search t :input (make-string-input-stream (format nil "pears~%apples~%")) :output out))
; => "apples
;     pears
;     "
(with-output-to-string (out)
  (ext:run-program "/bin/pwd" nil :directory "/usr/" :output out))
; => "/usr
;     "
(handler-case (ext:run-program "inventory-report" nil) (error (e) (princ-to-string e)))
; => "The program inventory-report did not start: FileNotFound"
(handler-case (ext:run-program "/bin/echo" nil :output :file) (type-error (e) (type-of e)))
; => TYPE-ERROR
```

### `ext:process-p` *object*

### `ext:process-pid` *process*

### `ext:process-input` *process*

### `ext:process-output` *process*

### `ext:process-error` *process*

A `process` holds the program's process id, and the streams
`run-program` made for `:stream`: its input, output and error output,
or `NIL` for each that was not asked for. `process-p` is true of a
`process`.

### `ext:process-status` *process*

### `ext:process-alive-p` *process*

### `ext:process-exit-code` *process*

`process-status` returns `:running` while the program runs. Once it has
ended, it returns `:exited` and the exit code, or `:signaled` and the
number of the signal that ended it. `process-alive-p` is true while the
program runs. `process-exit-code` is `NIL` while the program runs, and
then its exit code, or 128 plus the signal number when a signal ended
it, as a shell reports it.

### `ext:process-wait` *process*

Waits for the program to exit and returns its exit code. What is left of
the input `run-program` was given as a stream is sent first, and output
and error output bound for a stream are delivered to it. Waiting for a
program that has already ended returns its exit code again.

### `ext:process-kill` *process* &optional (*signal* 15)

Sends the program the signal numbered *signal*, 15 (`SIGTERM`) unless
another is given. It returns `T`, or `NIL` when the program has already
ended.

### `ext:process-close` *process*

Closes the streams of *process*. Closing its input stream sends what the
stream still holds.

```lisp
(let ((process (ext:run-program "/bin/cat" nil :input :stream :output :stream :wait nil)))
  (write-line "restock aisle 4" (ext:process-input process))
  (finish-output (ext:process-input process))
  (prog1 (list (ext:process-status process)
               (read-line (ext:process-output process))
               (progn (close (ext:process-input process))
                      (ext:process-wait process))
               (multiple-value-list (ext:process-status process)))
    (ext:process-close process)))
; => (:RUNNING "restock aisle 4" 0 (:EXITED 0))
(let ((process (ext:run-program "/bin/sleep" '("60") :wait nil)))
  (list (ext:process-alive-p process)
        (ext:process-kill process)
        (ext:process-wait process)
        (multiple-value-list (ext:process-status process))))
; => (T T 143 (:SIGNALED 15))
```

### `ext:open-tcp-stream` *host* *port*

Opens a TCP connection to *port* on *host*, a host name or an address,
and returns a stream of octets for reading and writing over it. Its
element type is `(unsigned-byte 8)`. What is written goes out when
`finish-output` or `force-output` runs, or when the stream is closed.
Reading waits for the other end to send something, and at the end of
what the other end sends, `read-byte` gives its end-of-file value.
Closing the stream closes the connection. A host name that does not
resolve, or a port nothing accepts connections on, signals an error.

```lisp
(let ((stream (ext:open-tcp-stream "example.com" 80)))
  (write-sequence (map 'vector #'char-code
                       (format nil "HEAD / HTTP/1.0~C~CHost: example.com~C~C~C~C"
                               #\Return #\Newline #\Return #\Newline #\Return #\Newline))
                  stream)
  (finish-output stream)
  (prog1 (list (stream-element-type stream)
               (map 'string #'code-char (loop repeat 15 collect (read-byte stream))))
    (close stream)))
; => ((UNSIGNED-BYTE 8) "HTTP/1.1 200 OK")
(handler-case (ext:open-tcp-stream "127.0.0.1" 9)
  (error (e) (princ-to-string e)))
; => "The connection to 127.0.0.1 on port 9 failed: the connection was refused or could not be made."
```

### `ext:*module-provider-functions*`

The functions `require` calls in turn with a module name it is given no
pathnames for, until one returns true, having loaded the module. It
starts with the function that loads the libraries built into zisp, of
which there is one, ASDF. Loading ASDF adds a function that loads an
ASDF system of the module's name. [Modules](/docs/environment#modules)
has examples.

```lisp
(let ((*modules* *modules*)
      (ext:*module-provider-functions*
        (list (lambda (name) (provide name) t))))
  (require "reorder-report")
  *modules*)
; => ("reorder-report")
```

### `ext:quit` &optional (*code* 0)

### `ext:exit` &optional (*code* 0)

Both end the session with exit status *code*, an integer from 0 to 255.
They unwind the stack, so `unwind-protect` cleanup forms run. Another
value is a type error and the session continues. The examples are shell
sessions, since each ends the process:

```sh
$ zisp -q --batch --eval '(quit 3)'; echo $?
3
$ zisp -q --batch --eval '(exit)'; echo $?
0
$ zisp -q --batch --eval '(handler-case (quit 256) (type-error (e) (type-of e)))'; echo $?
TYPE-ERROR
0
$ zisp -q --batch --eval '(unwind-protect (quit 2) (print :cleanup))'; echo $?

:CLEANUP 2
```

## Strings and iteration

### `ext:unicode-upcase` *string-designator*

### `ext:unicode-downcase` *string-designator*

### `ext:unicode-capitalize` *string-designator*

Return a new string with Unicode's full case mappings applied, where one
character can become several. `string-upcase` and its siblings map one
character to one, as the standard requires. Downcasing applies the
final sigma rule. Capitalizing upcases the first cased character of each
word and downcases the rest. A symbol or a character is accepted as a
string designator. [Strings](/docs/strings) covers the standard
functions.

```lisp
(list (ext:unicode-upcase "straße") (string-upcase "straße"))
; => ("STRASSE" "STRAßE")
(list (ext:unicode-downcase "ΟΔΟΣ") (string-downcase "ΟΔΟΣ"))
; => ("οδος" "οδοσ")
(length (ext:unicode-downcase "İ"))                 ; => 2
(ext:unicode-capitalize "émile zola")               ; => "Émile Zola"
(list (ext:unicode-upcase 'bolts) (ext:unicode-upcase #\ß))
; => ("BOLTS" "SS")
(handler-case (ext:unicode-upcase 42) (type-error (e) (type-of e)))
; => TYPE-ERROR
```

A character in any Unicode letter category is alphabetic, so it starts or
continues a word. The digraph `ǆ` capitalizes to its capital form:

```lisp
(list (ext:unicode-capitalize "ǆemal") (alpha-char-p (char "ǆemal" 0)))
; => ("Ǆemal" T)
```

### `ext:dohash` ((*key* *value* *table* &optional *result*) &body *body*)

Runs *body* once for each entry of *table*, with *key* and *value* bound
to it, inside a block named `NIL`, and returns *result*. *result* is
evaluated with *key* and *value* bound to `NIL`. The order of the entries
is the order `maphash` visits them. [Hash tables](/docs/hash-tables)
covers the tables themselves.

```lisp
(defvar *stock* (make-hash-table :test 'equal))
(setf (gethash "bolts" *stock*) 120
      (gethash "nuts" *stock*) 340
      (gethash "washers" *stock*) 75)
(let ((total 0))
  (dohash (item count *stock* total)
    (declare (ignore item))
    (incf total count)))                            ; => 535
(dohash (item count *stock*)
  (when (< count 100) (return item)))               ; => "washers"
(macroexpand-1 '(dohash (item count table total) (incf total count)))
; => (BLOCK NIL
;     (MAPHASH (LAMBDA (ITEM COUNT) (DECLARE (IGNORABLE ITEM COUNT)) (INCF TOTAL COUNT)) TABLE)
;     (LET ((ITEM NIL) (COUNT NIL)) (DECLARE (IGNORABLE ITEM COUNT)) TOTAL))
```

## Reader support

### `ext:quasiquote`, `ext:unquote`, `ext:unquote-splicing`

The reader turns a backquote, a comma and `,@` into lists headed by these
three symbols, and `quasiquote` is the special form that builds the
result. [Macros](/docs/macros) and [the reader](/docs/reader) cover
backquote. Writing the forms out by hand gives the same result as the
backquote syntax:

```lisp
(read-from-string "`(restock ,item ,@counts)")
; => (QUASIQUOTE (RESTOCK (UNQUOTE ITEM) (UNQUOTE-SPLICING COUNTS)))
(let ((item :nuts) (counts '(10 20)))
  (ext:quasiquote (restock (ext:unquote item) (ext:unquote-splicing counts))))
; => (RESTOCK :NUTS 10 20)
```

All three are `fboundp`, but `special-operator-p` returns `NIL` for
them. A comma outside a backquote is a reader error, and an `unquote`
form outside a `quasiquote` is a program error:

```lisp
(list (fboundp 'ext:quasiquote) (special-operator-p 'ext:quasiquote))
; => (T NIL)
(handler-case (read-from-string ",item") (reader-error (e) (type-of e)))
; => READER-ERROR
(handler-case (ext:unquote 1) (program-error (e) (type-of e)))
; => PROGRAM-ERROR
```

### `ext:%random-state-from-words` *w0* *w1* *w2* *w3*

Makes a random state from the four 64-bit words of its generator's state.
A random state printed readably prints as a `#.` call to this function,
so reading it back gives a state that produces the same numbers. Each
word must be a non-negative integer that fits in 64 bits.
[The printer](/docs/printer) covers `*print-readably*`.

```lisp
(defvar *state* (make-random-state nil))
(defvar *text* (let ((*print-readably* t)) (prin1-to-string *state*)))
*text*
; => "#.(EXT:%RANDOM-STATE-FROM-WORDS 13427138726665231378. 10951416562768319906. 547884882614564774. 6105718208382522275.)"
(defvar *restored* (read-from-string *text*))
(list (random 1000 *state*) (random 1000 *state*) (random 1000 *state*))
; => (674 933 141)
(list (random 1000 *restored*) (random 1000 *restored*) (random 1000 *restored*))
; => (674 933 141)
(random-state-p (ext:%random-state-from-words 1 2 3 4))   ; => T
(handler-case (ext:%random-state-from-words 1 2 3 -4) (type-error (e) (type-of e)))
; => TYPE-ERROR
```

## Special variables

These are the special variables zisp adds. Each is read where it is
used, so a `setf` or `defparameter` takes effect at the next collection,
compilation or top-level form.

| Variable | Controls | Default | Covered in |
|---|---|---|---|
| `ext:*gc-trigger*` | Bytes handed out between collections | 8388608 | [The collector](/docs/gc) |
| `ext:*gc-nursery-bytes*` | Size of the nursery, 0 turns it off | Unbound (the nursery holds 1048576) | [The collector](/docs/gc) |
| `ext:*gc-major-floor*` | Smallest tenured space a major collection starts for on its own | 1048576 | [The collector](/docs/gc) |
| `ext:*gc-verbose*` | Whether each collection prints what it reclaimed | `NIL` | [The collector](/docs/gc) |
| `ext:*evaluator-mode*` | `:compile` compiles each top-level form, anything else interprets | `:INTERPRET` | [Bytecode](/docs/bytecode) |
| `ext:*derive-function-types*` | Whether calls to compiled global functions are typed by their derived result type | `NIL` | [Bytecode](/docs/bytecode) |
| `ext:*native-code*` | Whether `compile` makes machine code for the functions the native backend handles | `T` | [Compiler IR](/docs/codegen-ir) |
| `ext:*tco-frame-counter*` | A symbol macro, not a variable: the number of calls in progress | Computed on each read | [Conditions](/docs/conditions) |

`ext:*gc-nursery-bytes*` is the only one unbound in a fresh session:

```lisp
(list *gc-trigger* *gc-major-floor* *gc-verbose*)   ; => (8388608 1048576 NIL)
(boundp '*gc-nursery-bytes*)                        ; => NIL
(list ext:*evaluator-mode* ext:*derive-function-types* ext:*native-code*)
; => (:INTERPRET NIL T)
```
