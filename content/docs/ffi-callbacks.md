---
title: "Callbacks"
slug: ffi-callbacks
order: 25
description: "Lisp functions C code calls through a function pointer, made with defcallback."
toc: true
---
A callback is a Lisp function C code can call through a function
pointer, such as the comparator `qsort(3)` takes.

```lisp
(defcallback compare-ints :int ((a :pointer) (b :pointer))
  (let ((x (mem-ref a :int)) (y (mem-ref b :int)))
    (cond ((< x y) -1) ((> x y) 1) (t 0))))

(defcfun "qsort" :void (base :pointer) (count :size-t) (size :size-t) (compare :pointer))
(qsort array 100 4 (callback compare-ints))
```

With `use-package "FFI"` in effect and an array of five counts made
with `foreign-alloc`:

```lisp
(let ((counts (foreign-alloc :int :initial-contents '(40 7 120 12 3))))
  (qsort counts 5 4 (callback compare-ints))
  (prog1 (loop for index below 5 collect (mem-aref counts :int index))
    (foreign-free counts)))                ; => (3 7 12 40 120)
```

## How a callback is made

C calls a function pointer, so a callback needs machine code at an
address. The usual ways to get it are libffi's closures, or trampolines
written out at run time for each architecture. zisp uses neither. It
compiles a fixed pool of entry points into the binary: 32 that return an
integer and 32 that return a double, each a C function taking six
integers and eight doubles.

That one shape serves every callback, for the reason it serves every
call in [Foreign function interface](/docs/ffi): on x86_64 and aarch64, a call that is not variadic
passes integers and pointers in integer registers in order and floats
and doubles in float registers in order, each class independently of the
other. Whatever a C caller passes lands in the entry point's
parameters, and the registers it did not use hold values the entry
point ignores. A `float` arrives in the low 32 bits of its register, and
a `float` result goes back the same way.

Against the alternatives:

- **libffi** needs a C library at build time on every platform, and its
  closures allocate executable memory, which on macOS on Apple silicon
  means `MAP_JIT` and switching the thread between writing and running.
- **Trampolines written at run time** need the same executable memory,
  plus an encoder for each architecture's instructions.
- **A compiled pool** needs neither, and works on any target Zig
  compiles for whose calling convention passes the two classes this way.
  It limits how many callbacks exist at once to the pool's size.

The pool is built at compile time in `src/builtins/ffi.zig`. Each entry
point takes the six integers and eight doubles, and the two tables
instantiate it once for each slot:

```zig
const CALLBACK_SLOTS = 32;
```

```zig
fn CallbackEntry(comptime slot: usize, comptime R: type) type {
    return struct {
        fn entry(
            a0: u64,
            a1: u64,
            a2: u64,
            a3: u64,
            a4: u64,
            a5: u64,
            f0: f64,
            f1: f64,
            f2: f64,
            f3: f64,
            f4: f64,
            f5: f64,
            f6: f64,
            f7: f64,
        ) callconv(.c) R {
            const ev = callback_evaluator orelse return 0;
            const integers = [INTEGER_ARGS]u64{ a0, a1, a2, a3, a4, a5 };
            const floats = [FLOAT_ARGS]f64{ f0, f1, f2, f3, f4, f5, f6, f7 };
            return runCallback(R, ev, slot, &integers, &floats) catch |err| {
                if (pending_exit == null) pending_exit = err;
                return 0;
            };
        }
    };
}

const integer_callbacks: [CALLBACK_SLOTS]IntegerResultFn = blk: {
    var table: [CALLBACK_SLOTS]IntegerResultFn = undefined;
    for (0..CALLBACK_SLOTS) |slot| table[slot] = &CallbackEntry(slot, u64).entry;
    break :blk table;
};

const float_callbacks: [CALLBACK_SLOTS]FloatResultFn = blk: {
    var table: [CALLBACK_SLOTS]FloatResultFn = undefined;
    for (0..CALLBACK_SLOTS) |slot| {
        table[slot] = &CallbackEntry(CALLBACK_SLOTS + slot, f64).entry;
    }
    break :blk table;
};
```

A callback's entry point can be called from Lisp too, which shows a
`double` and a `float` going through it:

```lisp
(defcallback half :double ((x :double)) (/ x 2))
(foreign-funcall-pointer (callback half) :double :double 9d0)   ; => 4.5d0

(defcallback scaled :float ((x :float) (factor :int)) (* x factor))
(foreign-funcall-pointer (callback scaled) :float :float 1.5 :int 4)
;; => 6.0
```

## What `defcallback` does

`(defcallback name return-type ((param type)...) body...)` claims a slot
in the pool for `name`, from the 32 returning integers or the 32
returning doubles as the return type needs, and records the Lisp
function and the C types in `*%callbacks*`, a vector of 64 entries. A
second `defcallback` of the same name keeps its slot. `(callback name)`
is a pointer to the slot's entry point, and `(get-callback name)` the
same for a name that is evaluated.

When C calls the entry point, it reads its slot's entry from
`*%callbacks*`, turns each argument into a Lisp value by its C type as a
call's result is turned, calls the function, and turns what it returns
into the return type as a call's argument is turned. A `:pointer`
parameter is a `foreign-pointer`. The entry point does not hold the Lisp
function itself, so the collector sees it only through `*%callbacks*`,
and a saved image keeps the callbacks and finds the entry points at
their new addresses in the next process.

`compare-ints` took the first integer slot and `half` the first double
slot:

```lisp
(gethash 'compare-ints common-lisp::*%callback-slots*)   ; => 0, T
(svref common-lisp::*%callbacks* 0)
;; => (#<FUNCTION (LAMBDA)> :INT :POINTER :POINTER)
(gethash 'half common-lisp::*%callback-slots*)           ; => 32, T
(length common-lisp::*%callbacks*)                       ; => 64
```

Redefining a callback keeps its pointer:

```lisp
(defparameter *first* (callback compare-ints))
(defcallback compare-ints :int ((a :pointer) (b :pointer))
  (- (mem-ref b :int) (mem-ref a :int)))
(pointer-eq *first* (callback compare-ints))   ; => T
```

With `img-save.lisp` holding

```lisp
(use-package "FFI")
(defcallback compare-ints :int ((a :pointer) (b :pointer))
  (- (mem-ref a :int) (mem-ref b :int)))
(defcfun "qsort" :void (base :pointer) (count :size-t) (size :size-t) (compare :pointer))
(ext:save-image "sorting.image")
```

and `img-use.lisp` holding

```lisp
(let ((counts (ffi:foreign-alloc :int :initial-contents '(40 7 120 12 3))))
  (qsort counts 5 4 (ffi:callback compare-ints))
  (print (loop for index below 5 collect (ffi:mem-aref counts :int index))))
```

the callback runs in a second process started from the image:

```sh
$ zisp -q --batch --load img-save.lisp
$ zisp -q --image sorting.image --batch --load img-use.lisp

(3 7 12 40 120)
```

## Non-local exits

A Lisp function a callback runs can signal an error, throw, or return
from a block outside it. Unwinding cannot pass through the C frames
between the callback and the foreign call that led to it. So the entry
point returns 0 to C instead, and the exit is taken when that foreign
call returns. Until then the C code goes on with 0 as the callback's
result. A handler or restart inside the callback runs as usual, since
it does not leave the callback.

Here the comparator signals an error on every call. `qsort` sees 0
for every comparison, leaves the array as it was, and the error reaches
the `handler-case` when `qsort` returns:

```lisp
(defcallback refuse :int ((a :pointer) (b :pointer))
  (declare (ignore a b))
  (error "Comparator failed."))

(let ((counts (foreign-alloc :int :initial-contents '(40 7 120))))
  (prog1 (list (handler-case (qsort counts 3 4 (callback refuse))
                 (error (c) (princ-to-string c)))
               (loop for index below 3 collect (mem-aref counts :int index)))
    (foreign-free counts)))
;; => ("Comparator failed." (40 7 120))
```

## Out of scope

- Variadic callbacks. A variadic C function receives its variable
  arguments on the stack on aarch64 macOS, and by a different register
  convention on x86_64, so the pool's shape does not fit them.
- Parameters and results that are structures passed by value.
- More than 6 integer and pointer parameters or 8 float and double
  parameters.
- `:string` results, since nothing would free the C copy.
- Calls from threads other than the one running zisp.
- More than 32 callbacks of each result class at once.

```lisp
(handler-case (defcallback label :string ((n :int)) "bin")
  (error (c) (princ-to-string c)))
;; => "A callback cannot return :string."

(handler-case
    (dotimes (index 40)
      (eval `(defcallback ,(intern (format nil "BIN-~a" index)) :int ((n :int)) n)))
  (error (c) (princ-to-string c)))
;; => "All 32 callbacks returning INT are in use."
```
