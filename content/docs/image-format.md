---
title: "Image format"
slug: image-format
order: 33
description: "The image file ext:save-image writes and zisp --image starts from."
toc: true
---
`(ext:save-image "file.zimg")` writes everything a Lisp session holds to
a file, and `zisp --image file.zimg` starts a session from it instead of
from the image zisp holds. This document describes the file.

`inventory.lisp` defines a variable and a compiled function, then saves
the session:

```lisp
(defvar *stock* (list :bolts 120 :nuts 340))
(defun restock (item n) (setf (getf *stock* item) (+ (getf *stock* item 0) n)))
(compile 'restock)
(ext:save-image "inventory.zimg")
```

A new process started from the image has both:

```sh
$ zisp -q --batch --load inventory.lisp
$ zisp --image inventory.zimg --batch --eval '(restock :nuts 10)' --eval '*stock*'
350
(:BOLTS 120 :NUTS 350)
```

## What an image holds

Every package, with its names, the packages it uses, and its present
symbols; every symbol reachable from those, with its value, function,
property list and the flags that make it special or constant; and every
object reachable from any of them. Compiled code goes in as code
sections, the way a fasl holds it. The optimize policy and the logical
pathname hosts go in as well.

A variable bound dynamically when the image is saved is saved with its
global value, the one outside every binding.

`region.lisp` saves from inside a `let` that rebinds `*region*`:

```lisp
(defvar *region* "us-east")
(let ((*region* "eu-west"))
  (ext:save-image "region.zimg"))
```

```sh
$ zisp -q --batch --load region.lisp
$ zisp --image region.zimg --batch --eval '*region*'
"us-east"
```

What does not go in:

- the evaluator's caches: macro expansions, call caches, source
  positions;
- finalizers;
- the contents of streams. A console stream is made again as a console
  stream reading or writing the new session's terminal. A synonym,
  two-way, echo, broadcast or concatenated stream comes back open with
  the same parts, and a file or string stream comes back closed.

A file stream saved open comes back closed, and the console streams are
open:

```lisp
(defvar *log* (open "region.log" :direction :output :if-exists :supersede))
(ext:save-image "stream.zimg")
```

```sh
$ zisp --image stream.zimg --batch \
    --eval '(open-stream-p *log*)' \
    --eval '(open-stream-p *standard-output*)'
NIL
T
```

## How objects are found

`ext:%walk-heap` is the collector's marker run with a callback: the walk
follows every reference the marker follows, plus a compiled function's
constants, and calls the callback once for each object it reaches the
first time. The image is written in the order that walk visits objects,
starting from the packages in the order they were made and their present
symbols in name order. The same session state therefore always gives the
same bytes.

`ext:%walk-heap` returns how many objects and how many symbols it
reached from one root. A four-cell property list holding one string
reaches five objects, and the symbols `:SKU`, `:QTY` and `NIL`:

```lisp
(defvar *order* (list :sku "A-1042" :qty 12))
(multiple-value-list (ext:%walk-heap *order*))   ; => (5 3)
```

Saving the same session twice gives files `cmp` finds no difference in:

```sh
$ zisp -q --batch --load inventory.lisp
$ cp inventory.zimg first.zimg
$ zisp -q --batch --load inventory.lisp
$ cmp first.zimg inventory.zimg && echo same
same
```

## Layout

Integers are in the byte order the header names. Every section starts at
an offset that is a multiple of 8.

### Header

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 8 | magic: the bytes `ZISPIMG` and a zero byte |
| 8 | 1 | byte order: 1 for little-endian, 2 for big-endian |
| 9 | 3 | zero |
| 12 | 2 | major version |
| 14 | 2 | minor version |
| 16 | 4 | instruction set, as in a fasl |
| 20 | 4 | section count |
| 24 | 8 | length of the whole file in bytes |

The header of `inventory.zimg`: little-endian, version 4.1, six
sections, and a length of `0x19d2d0` bytes:

```sh
$ xxd inventory.zimg | head -2
00000000: 5a49 5350 494d 4700 0100 0000 0400 0100  ZISPIMG.........
00000010: 9716 516b 0600 0000 d0d2 1900 0000 0000  ..Qk............
```

### Sections

Each section is a 16-byte header, the kind in 4 bytes, 4 zero bytes, and
the payload length in 8, followed by the payload, padded with zero bytes
to a multiple of 8. An image holds, in this order:

1. **Natives** (kind 1): the natives the image refers to, as a count
   and then, for each, its place in the order the binary defines its
   natives and the name it was defined under, as a length and UTF-8
   bytes.
2. **Code** (kind 2), one section for each compiled function body: its
   name, flags (has a name, takes `&rest` or `&key`, checks its
   argument count), its required and optional parameter counts, its
   other slots, the most values it keeps on the stack and its call
   sites, then its instruction words starting at a multiple of 8 within
   the file, its constants as references, its jump tables, each slot's
   name as a reference, its source positions, the slots that hold a
   function `flet` or `labels` bound, as a count and then each slot's
   number, its source file's name, and its machine code: a key, or 0
   when it has none, then the counts of its relocations and call sites,
   the source file its call sites were written in, the length of the
   code, the code, each relocation as an offset, a kind and an 8-byte
   operand, and each call site, as a fasl holds them. A relocation's
   operand is a reference to the symbol, the number of the constant, or 0
   for the interrupt flag.
3. **Packages** (kind 3): a count, then for each package its name, its
   nicknames, and the indices of the packages it uses.
4. **Objects** (kind 4): a count, then each object as a tag and its
   fields.
5. **Package contents** (kind 5): for each package, its present
   symbols, each as a reference, the name it is present under, and
   whether it is external or shadowing.
6. **State** (kind 6): the current package, the optimize policy, and the
   logical pathname hosts as an object index.

The first section follows the header at offset 32. Its kind is 1 and its
payload is `0x2e03` bytes. The payload starts with the native count,
`0x24f`, then the first native: its place `0x2f`, a name length of 6,
and `APPEND`:

```sh
$ xxd -s 32 -l 48 inventory.zimg
00000020: 0100 0000 0000 0000 032e 0000 0000 0000  ................
00000030: 4f02 0000 2f00 0000 0600 0000 4150 5045  O.../.......APPE
00000040: 4e44 8a00 0000 1000 0000 2550 4143 4b41  ND........%PACKA
```

The kinds are declared in `src/builtins/image.zig`:

```zig
const SectionKind = enum(u32) {
    natives = 1,
    code = 2,
    packages = 3,
    objects = 4,
    contents = 5,
    state = 6,
    _,
};
```

### Objects

A reference is 8 bytes. A value that refers to nothing in the heap, a
fixnum, a character, a single float or one of the evaluator's markers
such as unbound, is written as itself. A reference to an object is the
object's index shifted left 3 bits, with 7 in the low 3: a tag no live
value carries.

| Tag | Object | Fields |
| --- | --- | --- |
| 1 | fixnum | 8, signed |
| 2 | bignum | sign byte, limb count, limbs |
| 3 | ratio | numerator, denominator |
| 5 | double float | its bits |
| 6 | complex | real part, imaginary part |
| 7 | character | code point |
| 8 | string | length, capacity, flags (fill pointer, adjustable, displaced, base characters, element type `nil`), code points; or, when displaced, the string it is displaced to and the offset |
| 9 | symbol | home package index or `0xFFFFFFFF`, name as a length and UTF-8 bytes, flags (special, constant, name only), then value, function and property list unless the flags say name only |
| 10 | cons | car, cdr |
| 11 | array | element type, rank, dimensions, flags (fill pointer, adjustable), fill pointer, then either the array it is displaced to and the offset, or its elements |
| 12 | hash table | test, requested size, rehash size, rehash threshold, entry count, then each key and value |
| 13 | native function | index into the natives section, flags |
| 14 | interpreted function | name, parameters, body, captured variable frame, captured function frame, flags (macro, skipped by `step`) |
| 15 | compiled function | code number, flags, closed-over values |
| 16 | funcallable instance | class, slots, wrapper, function |
| 17 | frame | parent frame or `0xFFFFFFFF`, binding count, each binding's symbol and value |
| 18 | structure | name, slot count, slots |
| 19 | package | package index |
| 20 | pathname | host, device, directory, name, type, version, logical flag |
| 21 | stream | kind, direction, element type, external format, path, target, source |
| 22 | random state | four 8-byte words |
| 23 | readtable | case, table |
| 24 | weak pointer | referent |

The tags and the reference tag in `src/builtins/image.zig`:

```zig
const Tag = enum(u8) {
    bignum = 2,
    ratio = 3,
    double_float = 5,
    complex = 6,
    string = 8,
    symbol = 9,
    cons = 10,
    array = 11,
    hash_table = 12,
    native = 13,
    closure = 14,
    compiled = 15,
    funcallable = 16,
    frame = 17,
    structure = 18,
    package = 19,
    pathname = 20,
    stream = 21,
    random_state = 22,
    readtable = 23,
    weak_pointer = 24,
    _,
};

/// A reference to an object in the image: its index with the tag no
/// live value carries, so every other value can be written as itself.
const REF_TAG: u64 = 7;
```

`%image-round-trip` writes the objects reachable from one object, with
symbols by name only, and reads them back. The tests use it to check
each kind of object and shared structure on their own.

It is `cl::%image-round-trip`. The copy is a new list, the two elements
that were one list are still one list, and a circular list is still
circular:

```lisp
(defvar *shared* (list 1 2))
(defvar *pair* (list *shared* *shared*))
(defvar *copy* (cl::%image-round-trip *pair*))
*copy*                                   ; => ((1 2) (1 2))
(eq *copy* *pair*)                       ; => NIL
(eq (first *copy*) (second *copy*))      ; => T

(defvar *ring* (list :a :b :c))
(setf (cdr (last *ring*)) *ring*)
(defvar *ring-copy* (cl::%image-round-trip *ring*))
(eq (cdddr *ring-copy*) *ring-copy*)     ; => T
```

## Loading

`zisp --image` makes an evaluator and registers the natives, without
evaluating the boot sources. Loading then:

1. finds each native at its place among the natives this binary
   defines, and signals `ext:fasl-version-error` when the name there is
   not the one the image gives, since then the image was written by a
   zisp with different natives;
2. builds the code sections, with their constants unfilled;
3. finds or makes each package;
4. makes every object in the order they are written, a symbol in its
   home package under its name, a cons empty, an array or a structure
   with room for its contents;
5. goes over the objects a second time and fills in every reference,
   from the index in the file to the object made for it, which is how
   shared structure and cycles come back as they were;
6. fills in the code's constants, loads the machine code each code
   holds, patching its relocations with this session's addresses, and
   skipping it when the image's key is not this build's, rebuilds each
   hash table from its entries, since an `eq` table hashes on addresses, and enters each
   package's present symbols;
7. sets the state.

A native's code is in the binary, not in the image: the natives section
is the table that ties each reference to the native the loading zisp
has of that name. Bytecode holds no machine addresses, so nothing in it
needs fixing up. Machine code does, and its relocations name each word
that holds one. The objects themselves are made again in
the collected heap rather than mapped from the file, since the collector
owns the regions it allocates from.

An image whose major version is changed to 2 is refused before anything
is made:

```sh
$ zisp --image old.zimg --batch --eval '*stock*'
zisp: cannot start from old.zimg: FaslVersion
```

## Starting from an image

    zig build image-cold-start -Doptimize=ReleaseFast

saves an image of a session that defines one function, checks that
saving the same session twice gives the same bytes, and times
`zisp --image demo.zimg --eval '(my-fn)'` from process start to exit,
failing when the best of ten runs is over 50 ms. CI runs it on its
Linux runner.

| Measured on | ReleaseFast | ReleaseSafe | Debug |
| --- | --- | --- | --- |
| macOS, aarch64, 2026-10-24 | 3.7 ms | 4.3 ms | 45.5 ms |

The build step runs `tests/run-image-cold-start.sh`, which can also be
run on its own against the zisp in `zig-out/bin`:

```sh
$ bash tests/run-image-cold-start.sh
IMAGE-COLD-START the same session saved twice gives the same bytes
IMAGE-COLD-START 5.6 ms, best of 10, limit 50 ms
```

## Executables

`(ext:save-image "report" :executable t)` writes the zisp program, then
the image, then a 24-byte trailer: the image's length and a flag that is
1 when the image names a `:toplevel` function, as little-endian 64-bit
integers, then the 8 bytes `ZISPEXE\0`. Each time zisp starts, it reads
the end of its own program file. When the file ends in a trailer whose
length fits in the file, zisp starts from the image before it. With the
flag set, it calls the function in place of reading its options.

A save from a program that holds an image copies only the program, so
the new file holds one image. A trailer that names more bytes than the
file holds is not a trailer, and zisp starts from the boot sources.

The `zisp` that `zig build` installs is an executable of this kind. The
build runs the runtime it compiled on `scripts/standard-image.lisp`,
which compiles every function the boot sources define and saves the
session with `:executable t`. A build for an OS or CPU other than the
build machine's, or with `-Dfreestanding=true`, installs the runtime
alone, which starts from the boot sources.

## Versions

A file whose major version, or whose instruction set, is not the one
this zisp writes signals an error before anything is made. The minor
version changes when a section kind is added that an older loader can
pass over by its length; an object tag cannot be skipped, so adding one
changes the major version. Machine code came in version 4.1, at the end
of each code section, where an older loader passes over it by the
section's length. This zisp writes version 4.1.

```zig
pub const MAGIC = "ZISPIMG\x00";
pub const MAJOR: u16 = 4;
pub const MINOR: u16 = 1;
```

