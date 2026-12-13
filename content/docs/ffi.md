---
title: "Foreign function interface"
slug: ffi
order: 24
description: "Calling C functions with CFFI's names: types, calls, foreign memory, allocators, and structures."
toc: true
---
zisp calls C functions in the C library it is linked with and in shared
libraries it loads. The functions are exported from the `ZISP-FFI`
package, nicknamed `FFI`, and follow CFFI's names.

```lisp
(use-package "FFI")
(defcfun "strlen" :size-t (s :pointer))
(strlen "héllo")                      ; => 6, the UTF-8 bytes
```

`src/lisp/ffi.lisp` is the Lisp side and `src/builtins/ffi.zig` holds the
natives under it. A freestanding build has neither the natives nor libc,
and a `wasm32-wasi` build has no natives, since WASI has no dynamic
loader.

## Types

| Type | Lisp value |
| --- | --- |
| `:char`, `:unsigned-char`, `:short`, `:unsigned-short`, `:int`, `:unsigned-int`, `:long`, `:unsigned-long`, `:long-long`, `:unsigned-long-long` | an integer within the type's range. `:char` and `:unsigned-char` also take a character, as its code |
| `:float` | any real, passed as a single-float |
| `:double` | any real, passed as a double-float |
| `:pointer` | a `foreign-pointer`, NIL for a null pointer, or a string |
| `:string` | a string, a `foreign-pointer`, or NIL. A result is a Lisp string, or NIL for a null pointer |
| `:void` | a result only, which comes back as NIL |

A string passed as `:pointer` or `:string` is copied into a NUL-terminated
UTF-8 buffer that is freed when the call returns. An integer outside its
type's range signals `type-error`. `long` and pointers are 8 bytes, as on
every target zisp builds for.

`(defctype name base)` names an alias. These are defined:
`:size-t` (`:unsigned-long`), `:ssize-t` and `:off-t` (`:long`), and
`:int8` through `:uint64`. `canonical-foreign-type` resolves an alias and
`foreign-type-size` gives the size in bytes.

```lisp
(canonical-foreign-type :size-t)           ; => :UNSIGNED-LONG
(canonical-foreign-type :uint8)            ; => :UNSIGNED-CHAR
(foreign-type-size :size-t)                ; => 8
(foreign-type-size :int16)                 ; => 2
(defctype :inventory-count :int)
(canonical-foreign-type :inventory-count)  ; => :INT

(defcfun "toupper" :int (c :int))
(code-char (toupper (char-code #\q)))      ; => #\Q
(handler-case (toupper (expt 2 40))
  (error (c) (type-of c)))                 ; => TYPE-ERROR
```

## Calling

```lisp
(defcfun "strlen" :size-t (s :string))          ; Lisp name STRLEN
(defcfun ("get_value" fetch) :int (key :int))   ; Lisp name FETCH
(foreign-funcall "abs" :int -3 :int)            ; types and arguments, then the result type
(foreign-funcall-pointer (foreign-symbol-pointer "abs") :int :int -3)
```

`get_value` is a placeholder. With functions the C library defines:

```lisp
(foreign-funcall "abs" :int -3 :int)                                   ; => 3
(foreign-funcall-pointer (foreign-symbol-pointer "abs") :int :int -3)  ; => 3

(defcfun "atoi" :int (s :string))
(atoi "42 boxes")                          ; => 42
(defcfun ("labs" absolute-long) :long (n :long))
(absolute-long -70000)                     ; => 70000
(defcfun "pow" :double (x :double) (y :double))
(pow 2 10)                                 ; => 1024.0d0
(defcfun "sqrtf" :float (x :float))
(sqrtf 2)                                  ; => 1.4142135
(defcfun "getenv" :string (name :string))
(getenv "NO_SUCH_VARIABLE_SET_HERE")       ; => NIL
```

`defcfun` takes the C name, or a list of the C name and the Lisp name.
Without one, the Lisp name is the C name upcased with `_` turned into
`-`. The C function has to be defined when `defcfun` runs, or it signals
an error. Each call looks the symbol up again, so a saved image started
in a new process finds the function at its new address.

`(foreign-symbol-pointer name)` is the address of a C symbol, or NIL.
`(load-foreign-library path)` loads a shared library with its symbols
global, so `defcfun` finds them, and signals an error with the loader's
message when it cannot.

```lisp
(foreign-symbol-pointer "no_such_function_here")   ; => NIL
(handler-case (defcfun "no_such_function_here" :int)
  (error (c) (princ-to-string c)))
;; => "No loaded library defines the C function no_such_function_here."
(handler-case (load-foreign-library "/no/such/libinventory.dylib")
  (error (c) (type-of c)))                         ; => SIMPLE-ERROR
```

Up to 6 integer, character and pointer arguments and up to 8 float and
double arguments can be passed. On x86_64 and aarch64 a call that is not
variadic passes the first class in integer registers in order and the
second in float registers in order, each independently of the other, so
every call goes through one C function type that takes six integers and
eight doubles. A `float` travels in the low 32 bits of its register.
Variadic functions such as `printf`, structures passed by value, and
more arguments than the registers hold are not supported.

zisp does not check what C does with what it is given. A null pointer
handed to a function that reads through it, such as `strlen`, ends the
process.

## Foreign memory

```lisp
(with-foreign-object (cells :int 4)
  (setf (mem-aref cells :int 0) 7)
  (mem-aref cells :int 0))                       ; => 7

(let ((counts (foreign-alloc :int :initial-contents '(12 40 7))))
  (prog1 (list (mem-aref counts :int 2) (mem-ref counts :int 4))
    (foreign-free counts)))                      ; => (7 40)

(let ((name (foreign-string-alloc "bolts-M6")))
  (prog1 (list (foreign-string-to-lisp name) (mem-ref name :char 0))
    (foreign-free name)))                        ; => ("bolts-M6" 98)

(with-foreign-string (path "inventory.csv")
  (foreign-funcall "strlen" :pointer path :size-t))   ; => 13

(with-foreign-objects ((low :int 1) (high :int 1))
  (setf (mem-ref low :int) 3 (mem-ref high :int) 9)
  (- (mem-ref high :int) (mem-ref low :int)))    ; => 6

(make-pointer 4096)                              ; => #<FOREIGN-POINTER #x1000>
(pointer-address (inc-pointer (make-pointer 4096) 16))   ; => 4112
(null-pointer-p (null-pointer))                  ; => T
```

| Function | |
| --- | --- |
| `(foreign-alloc type &key count initial-element initial-contents)` | `count` objects of `type` from `*foreign-allocator*` |
| `(foreign-free pointer)` | give them back |
| `(mem-ref pointer type &optional offset)` | the `type` at `offset` bytes past `pointer`, and `setf` of it |
| `(mem-aref pointer type &optional index)` | the `index`th `type` from `pointer`, and `setf` of it |
| `(with-foreign-object (var type &optional count) body...)` | `var` bound to memory freed when `body` is left |
| `(with-foreign-objects ((var type count)...) body...)` | several at once |
| `(foreign-string-alloc string)`, `(foreign-string-to-lisp pointer)` | strings in and out of C memory |
| `(with-foreign-string (var string) body...)` | a C copy of `string` for `body` |
| `(make-pointer address)`, `(pointer-address pointer)`, `(null-pointer)`, `(null-pointer-p pointer)`, `(inc-pointer pointer offset)`, `(pointer-eq a b)` | pointers |

## Allocators

An allocator is a Zig `std.mem.Allocator` held as a Lisp object.
`(c-allocator)` is the C heap. `(make-arena-allocator &optional parent)`
makes an arena that takes its memory from `parent`, which defaults to the
current allocator, and `(release-allocator arena)` gives back everything
the arena handed out at once.

| Function | What it does |
| --- | --- |
| `(allocator-alloc allocator size &optional (alignment 8))` | a pointer to `size` bytes, or `storage-condition` when there are none |
| `(allocator-free allocator pointer size &optional (alignment 8))` | give the bytes back, with the size and alignment they were asked for |
| `(allocator-live-bytes allocator)` | the bytes handed out and not given back |
| `(release-allocator arena)` | free the arena and everything it handed out |
| `(with-allocator (var &optional parent) body...)` | `body` with `var` and `*foreign-allocator*` bound to a new arena, released when `body` is left |

`foreign-alloc` takes memory from `*foreign-allocator*`, which is NIL for
the C heap, and `foreign-free` gives it back to the allocator it came from:

```lisp
(with-allocator (scratch)
  (let ((cells (foreign-alloc :int :count 1000)))
    (dotimes (index 1000) (setf (mem-aref cells :int index) index))
    (loop for index below 1000 sum (mem-aref cells :int index))))   ; => 499500, and the cells are freed
```

```lisp
(let* ((arena (make-arena-allocator (c-allocator)))
       (block (allocator-alloc arena 64)))
  (setf (mem-ref block :int) 5)
  (prog1 (list (mem-ref block :int) (allocator-live-bytes arena))
    (release-allocator arena)))                  ; => (5 64)

(with-allocator (scratch) (eq scratch *foreign-allocator*))   ; => T
*foreign-allocator*                                           ; => NIL
```

An arena's own memory and its chunks count toward its parent's live
bytes until it is released. Releasing the C heap, an arena twice, or an
arena with unreleased arenas over it signals an error, and so does
allocating from a released arena. An alignment must be a power of two.

```lisp
(handler-case (release-allocator (c-allocator))
  (error (c) (princ-to-string c)))      ; => "The C heap cannot be released."
(let ((arena (make-arena-allocator)))
  (release-allocator arena)
  (handler-case (allocator-alloc arena 8)
    (error (c) (type-of c))))           ; => SIMPLE-ERROR
(handler-case (allocator-alloc (c-allocator) 8 3)
  (error (c) (type-of c)))              ; => TYPE-ERROR
```

## Structures

```lisp
(defcstruct tm
  (sec :int) (min :int) (hour :int) (mday :int) (mon :int) (year :int)
  (wday :int) (yday :int) (isdst :int) (gmtoff :long) (zone :pointer))

(with-foreign-object (parts '(:struct tm))
  (gmtime-r now parts)
  (foreign-slot-value parts 'tm 'year))
```

With `gmtime-r` defined and `now` holding a time:

```lisp
(defcfun ("gmtime_r" gmtime-r) :pointer (time :pointer) (result :pointer))

(with-foreign-objects ((now :long) (parts '(:struct tm)))
  (setf (mem-ref now :long) 1700000000)
  (gmtime-r now parts)
  (list (+ 1900 (foreign-slot-value parts 'tm 'year))
        (1+ (foreign-slot-value parts 'tm 'mon))
        (foreign-slot-value parts 'tm 'mday)
        (foreign-slot-value parts 'tm 'hour)))   ; => (2023 11 14 22)
```

`(defcstruct name (field type &key count)...)` lays a structure out as C
does on x86_64 and aarch64: each field at the next offset its alignment
allows, an array field taking `count` elements, and the size rounded up
to the largest alignment a field has. A base type's alignment is its
size, and a structure's is its largest field's. `(:struct name)` is the
type, which `foreign-type-size`, `foreign-type-alignment`,
`foreign-alloc` and `with-foreign-object` take.

```lisp
(foreign-type-size '(:struct tm))          ; => 56
(foreign-type-alignment '(:struct tm))     ; => 8
(foreign-slot-offset 'tm 'gmtoff)          ; => 40

(defcstruct reading (sensor :char) (celsius :double) (samples :short :count 3))
(list (foreign-type-size '(:struct reading))
      (foreign-slot-offset 'reading 'celsius)
      (foreign-slot-offset 'reading 'samples))   ; => (24 8 16)
```

`(foreign-slot-value pointer 'name 'field)` reads a field, and `setf`
writes it. A field that is an array or a structure reads as a pointer to
it. `foreign-slot-offset`, `foreign-slot-pointer` and
`foreign-slot-names` give the rest of the layout. A structure is passed
to and from C by pointer, not by value.

```lisp
(foreign-slot-names 'tm)
;; => (SEC MIN HOUR MDAY MON YEAR WDAY YDAY ISDST GMTOFF ZONE)

(with-foreign-object (r '(:struct reading))
  (setf (foreign-slot-value r 'reading 'celsius) 21.5d0)
  (setf (mem-aref (foreign-slot-value r 'reading 'samples) :short 2) 30)
  (list (foreign-slot-value r 'reading 'celsius)
        (mem-aref (foreign-slot-pointer r 'reading 'samples) :short 2)))
;; => (21.5d0 30)
```

A Lisp `defstruct` whose slots all have a `:type` can be given a C
layout too. `(defcstruct-from-defstruct name)` lays out a slot of type
`(signed-byte N)` or `(unsigned-byte N)`, for N of 8, 16, 32 or 64, as
the C integer of that size, `fixnum` as `:long`, `single-float` as
`:float`, `double-float` as `:double` and `foreign-pointer` as
`:pointer`, in slot order. `(write-foreign-struct instance pointer)`
copies an instance's slots into C memory, and
`(read-foreign-struct pointer name)` makes a new instance from it.

```lisp
(defstruct bin
  (aisle 0 :type (unsigned-byte 8))
  (count 0 :type fixnum)
  (weight 0.0 :type single-float))
(defcstruct-from-defstruct bin)
(list (foreign-type-size '(:struct bin))
      (foreign-slot-offset 'bin 'count)
      (foreign-slot-offset 'bin 'weight))        ; => (24 8 16)

(with-foreign-object (p '(:struct bin))
  (write-foreign-struct (make-bin :aisle 4 :count 120 :weight 18.5) p)
  (list (foreign-slot-value p 'bin 'count) (read-foreign-struct p 'bin)))
;; => (120 #S(BIN :AISLE 4 :COUNT 120 :WEIGHT 18.5))
```

## Callbacks

`(defcallback name return-type ((param type)...) body...)` defines a Lisp
function C can call, and `(callback name)` is the pointer to pass for it.
[Callbacks](/docs/ffi-callbacks) says how it works and what it does not cover.
