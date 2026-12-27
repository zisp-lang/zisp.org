---
title: "FASL format"
slug: fasl-format
order: 32
description: "The binary and text fasl files compile-file writes and load reads."
toc: true
---
`compile-file` writes what it compiled to a fasl, a file `load` reads
back without reading or compiling any source. This document describes
the binary fasl. A file whose literal objects the binary format cannot
hold is written as a text fasl instead, described at the end.

`temps.lisp` holds two top-level forms:

```lisp
(defun c->f (celsius) (+ 32 (* 9/5 celsius)))
(defparameter *readings* '(18 21.5 25))
```

`compile-file` returns the fasl's pathname, and a new process loads the
fasl without the source:

```lisp
(file-namestring (compile-file "temps.lisp"))
; => "temps.zfasl"
```

```sh
$ zisp -q --batch --eval '(load "temps.zfasl")' --eval '(mapcar (function c->f) *readings*)'
T
(322/5 70.7 77)
```

## Layout

Every integer is unsigned unless it says otherwise, in the byte order
the header names. Every section starts at an offset that is a multiple
of 8, and the words of a code section start at a multiple of 4 inside
it, so a loader that maps the file can read them where they lie without
copying or fixing anything up.

### Header

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 8 | magic: the bytes `ZISPFASL` |
| 8 | 1 | byte order: 1 for little-endian, 2 for big-endian |
| 9 | 3 | zero |
| 12 | 2 | major version |
| 14 | 2 | minor version |
| 16 | 4 | instruction set: a hash of the VM's opcode names in order |
| 20 | 4 | section count |
| 24 | 8 | length of the whole file in bytes |

The header of `temps.zfasl`: little-endian, version 1.2, six sections,
808 bytes:

```sh
$ xxd temps.zfasl | head -2
00000000: 5a49 5350 4641 534c 0100 0000 0100 0200  ZISPFASL........
00000010: 9716 516b 0600 0000 2803 0000 0000 0000  ..Qk....(.......
```

The instruction set word is computed at compile time in
`src/compiler/fasl.zig`:

```zig
pub const instruction_set: u32 = blk: {
    @setEvalBranchQuota(100_000);
    var hash: u32 = 2166136261;
    for (@typeInfo(bytecode.Op).@"enum".field_names) |name| {
        for (name) |c| hash = (hash ^ c) *% 16777619;
        hash = (hash ^ ',') *% 16777619;
    }
    break :blk hash;
};
```

### Sections

Each section is a 16-byte header followed by its payload, padded with
zero bytes to a multiple of 8:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | kind |
| 4 | 4 | zero |
| 8 | 8 | payload length in bytes, before padding |

A file holds its code sections first, then one objects section, one
top-level section and one groups section.

**Code** (kind 1) is one compiled function body, numbered by its place
among the file's code sections, from 0:

| Field | Size |
| --- | --- |
| name: an object index, or `0xFFFFFFFF` for none | 4 |
| required parameters | 4 |
| optional parameters | 4 |
| flags: bit 0 set when it takes `&rest` or `&key`, bit 1 when it checks its argument count | 4 |
| other local slots | 4 |
| most values on the stack at once | 4 |
| call sites | 4 |
| instruction words, w | 4 |
| constants, c | 4 |
| jump tables, j | 4 |
| slot names, s | 4 |
| source positions, p | 4 |
| the source file's name: an object index, or `0xFFFFFFFF` for none | 4 |
| slots that hold a function `flet` or `labels` bound, f | 4 |
| the instruction words | 4w |
| each constant as an object index | 4c |
| each jump table: its length n, then n offsets | 4 + 4n each |
| each slot's name as an object index, `0xFFFFFFFF` for a slot the compiler made | 4s |
| each source position: the offset of its instruction, its line and its column | 12p |
| each slot that holds a local function, by number | 4f |
| machine code: a key, or 0 for none, then the fields below when it is not 0 | 4 |

Machine code follows when the function was compiled with
`ext:*native-code*` true:

| Field | Size |
| --- | --- |
| length of the machine code in bytes, m | 4 |
| relocations, r | 4 |
| call sites, n | 4 |
| the source file's name: an object index, or `0xFFFFFFFF` for none | 4 |
| the machine code | m |
| each relocation: the offset of a word in the code, its kind, and its operand | 12r |
| each call site: the offset the call returns to, its line, its column, and how many slots into the caller's frame the callee's frame starts | 16n |

The key identifies the build that made the code and the machine it runs
on. A loader whose build has another key, or whose machine cannot run
machine code, skips the machine code and runs the bytecode.

A relocation names an 8-byte little-endian word in the code that holds
an address of the session that compiled it. The file holds that word as
zero, and the loader writes the address of its own session there:

| Kind | Word | Operand |
| --- | --- | --- |
| 1 | a symbol | the symbol, as an object index |
| 2 | the address of a symbol's function cell | the symbol, as an object index |
| 3 | the address of one of the function's constants | the constant's number |
| 4 | the address of a symbol's value cell | the symbol, as an object index |
| 5 | the address of the word that is nonzero while a Ctrl-C waits to be taken | 0 |

The first section of `temps.zfasl` is a code section of 88 bytes. Its
fields read: no name, no parameters, flags 2, no other slots, at most 3
values on the stack, no call sites, 5 instruction words, 2 constants, no
jump tables, slot names, source positions or local function slots, no
source file name, and no machine code.
The 5 words start at `0x68` and the two constant indices, 0 and 3,
follow them:

```sh
$ xxd -s 0x20 -l 0x68 temps.zfasl
00000020: 0100 0000 0000 0000 5800 0000 0000 0000  ........X.......
00000030: ffff ffff 0000 0000 0000 0000 0200 0000  ................
00000040: 0000 0000 0300 0000 0000 0000 0500 0000  ................
00000050: 0200 0000 0000 0000 0000 0000 0000 0000  ................
00000060: ffff ffff 0000 0000 1c00 0000 0000 0000  ................
00000070: 1b01 0000 0001 0000 2100 0000 0000 0000  ........!.......
00000080: 0300 0000 0000 0000                      ........
```

**Objects** (kind 2) is a count, then that many objects, each a one-byte
tag and what follows it. An object refers to another by its index in
this section, from 0. A number refers only to objects before it, so it
can be made as soon as it is read. A cons or a vector may refer to any
object, before or after it and itself included, which is how shared
structure and cycles are written.

| Tag | Object | Then |
| --- | --- | --- |
| 1 | fixnum | 8, signed |
| 2 | bignum | 1: 1 when negative; 4: limb count n; 8n: limbs, least significant first |
| 3 | ratio | 4, 4: numerator and denominator |
| 4 | single float | 4: its bits |
| 5 | double float | 8: its bits |
| 6 | complex | 4, 4: real and imaginary parts |
| 7 | character | 4: code point |
| 8 | simple string | 4: length n; 4n: code points |
| 9 | symbol | 4: its home package's name, a string, or `0xFFFFFFFF` for none; 4: its name, a string |
| 10 | cons | 4, 4: car and cdr |
| 11 | simple vector | 4: length n; 4n: elements |
| 12 | compiled function | 4: a code number |
| 13 | pathname | 4: its namestring, a string |
| 14 | simple bit vector | 4: length n; n bytes, 0 or 1 |
| 15 | simple vector of `(unsigned-byte 8)` | 4: length n; n bytes |

The tags are declared in `src/compiler/fasl.zig`:

```zig
const SectionKind = enum(u32) { code = 1, objects = 2, top_level = 3, groups = 4, _ };

const Tag = enum(u8) {
    fixnum = 1,
    bignum = 2,
    ratio = 3,
    single_float = 4,
    double_float = 5,
    complex = 6,
    character = 7,
    string = 8,
    symbol = 9,
    cons = 10,
    vector = 11,
    compiled_function = 12,
    pathname = 13,
    bit_vector = 14,
    byte_vector = 15,
    setf_function_name = 16,
    _,
};
```

The objects section of `temps.zfasl` starts at `0x168`. It holds 20
objects (`0x14`). The first is tag 12, a compiled function of code
number 1, and the second is tag 8, a string of 16 code points that
spells `COMMON-LISP-USER`:

```sh
$ xxd -s 0x168 -l 0x40 temps.zfasl
00000168: 0200 0000 0000 0000 6401 0000 0000 0000  ........d.......
00000178: 1400 0000 0c01 0000 0008 1000 0000 4300  ..............C.
00000188: 0000 4f00 0000 4d00 0000 4d00 0000 4f00  ..O...M...M...O.
00000198: 0000 4e00 0000 2d00 0000 4c00 0000 4900  ..N...-...L...I.
```

A symbol with a home package is interned in the package of that name
just before the first top-level form that refers to it runs, so a form
can name a package an earlier form of the file makes. `load` signals
`package-error` naming the package when there is none. Symbols with no home package that are the same object when the
file is compiled are one symbol when it is loaded. A compiled function
object is one closing over nothing: what `make_closure` copies a new
function from.

**Top level** (kind 3) is a count, then that many code numbers. Loading
calls each of those functions in order, with no arguments. Each is one
top-level form of the source file, compiled as the body of a function
of no arguments.

The top-level section of `temps.zfasl` names code 0 and code 2, one for
each of the file's two forms. Code 1 is the body of `c->f`, which the
first form makes a function of:

```sh
$ xxd -s 0x2e0 -l 0x20 temps.zfasl
000002e0: 0300 0000 0000 0000 0c00 0000 0000 0000  ................
000002f0: 0200 0000 0000 0000 0200 0000 0000 0000  ................
```

**Groups** (kind 4) is a count, the same as the top-level section's,
then two numbers for each top-level form: how many objects have to be
made before it runs, and how many code sections have to have their
constants filled in. Each form's objects follow those of the forms
before it, as does its code.

The groups section of `temps.zfasl` says the first form needs objects 0
to 8 and codes 0 and 1, and the second form needs every object, up to 20
(`0x14`), and every code, up to 3:

```sh
$ xxd -s 0x300 temps.zfasl
00000300: 0400 0000 0000 0000 1400 0000 0000 0000  ................
00000310: 0200 0000 0900 0000 0200 0000 1400 0000  ................
00000320: 0300 0000 0000 0000                      ........
```

## Loading

`load` reads the header first. A file whose major version or
instruction set is not the one this zisp writes signals
`ext:fasl-version-error` before anything in it runs. A file with a
higher minor version than this zisp knows is loaded as long as the
major version and instruction set match.

`old.zfasl` is `temps.zfasl` with its major version changed to 2. Loading
it signals the error, and `c->f` stays undefined:

```lisp
(handler-case (load "old.zfasl")
  (ext:fasl-version-error (e) (type-of e)))
; => FASL-VERSION-ERROR
(fboundp 'c->f)
; => NIL
```

The loader then builds every code object with its constants unfilled.
For each top-level function in turn, it makes the objects the function's
group adds in two passes (each one, then what each cons and vector
refers to), fills in the constants of the code the group adds, loads
the machine code that code holds, and calls the function. A file without a groups section, which zisp wrote before
version 1.1, has every object made before the first function runs.

`(load "name")` with no type in the name, where no file has that name as
it is, loads `name.zfasl`. When `name.lisp` exists and is newer than the
fasl, or there is no fasl yet, it compiles `name.lisp` first.

In a directory holding only `convert.lisp`, `(load "convert")` writes
`convert.zfasl` and loads it:

```sh
$ ls
convert.lisp
$ zisp -q --batch --eval '(load "convert")' --eval '(f->c 212)'
T
100
$ ls
convert.lisp
convert.zfasl
```

`compile-file` compiles each top-level form as it processes it, after
any form before it has taken effect at compile time. A `defclass`,
`define-condition`, `defstruct`, `deftype`, `defsetf`,
`define-setf-expander`, `define-symbol-macro`, `define-compiler-macro`,
`define-modify-macro` or `defconstant` at top level is evaluated when it
is compiled as well as when the fasl is loaded, so the forms after it
can expand macros that refer to what it defines.

A `load-time-value` form in a compiled file is evaluated once, when the
fasl loads, after the forms before it have run. `compile-file` makes it
a top-level function of its own, placed before the function of the form
it is in, that sets a symbol to its value, and the form reads that
symbol. `shipping.lisp`:

```lisp
(defun make-shipping-table () (list :standard 3 :express 9))
(defun shipping-table () (load-time-value (make-shipping-table)))
```

`make-shipping-table` is not defined while the file compiles, and the
table is made when the fasl loads:

```sh
$ zisp -q --batch --eval '(file-namestring (compile-file "shipping.lisp"))'
"shipping.zfasl"
$ zisp -q --batch --eval '(load "shipping.zfasl")' --eval '(shipping-table)' --eval '(eq (shipping-table) (shipping-table))'
T
(:STANDARD 3 :EXPRESS 9)
T
```

A fasl holds no pointers and nothing that depends on the machine that
wrote it, so one written on any target zisp builds for loads on any
other. The same source compiled by the same zisp gives the same bytes
on every target. `tests/run-fasl-fixtures.sh` compiles
`tests/fasl/cross.lisp` with an aarch64 zisp and with an x86_64 one, and
the tests check that each of those fasls loads and that compiling the
source again gives the same bytes.

The two fixtures in the repository are the same bytes:

```sh
$ cmp tests/fasl/cross-aarch64.zfasl tests/fasl/cross-x86_64.zfasl && echo same
same
```

## Versions

The major version changes when a field moves or changes meaning, and the
instruction set hash changes whenever an instruction is added, removed
or reordered, since either makes what an older zisp wrote mean
something else. The minor version changes when a section kind is added
that a loader can skip: a loader passes over a section of a kind it does
not know, using its length. The count of slots that hold a local
function was a zero field before, so an older fasl reads as having none,
and an older loader passes over the slot numbers by the section's length.
The groups section came in version 1.1. An older loader passes over it
and makes every object before the first form runs. Machine code came in
version 1.2, at the end of each code section. An older loader passes
over it by the section's length, and a code section without it reads as
having none. This zisp writes version 1.2.

```zig
pub const MAGIC = "ZISPFASL";
pub const MAJOR: u16 = 1;
pub const MINOR: u16 = 1;
```

## Text fasls

A literal the objects section has no tag for, such as an instance or a
hash table, makes `compile-file` write a text fasl for the whole file:
its first line is `;; zisp fasl (readable load-time forms)`, and the
rest is the file's load-time forms as source, with each object that
defines `make-load-form` written as a reference to a table the fasl
fills as it loads. `load` compiles each form of one before running it.

A macro that expands to a hash table puts that table in the compiled
code as a literal. `rates.lisp`:

```lisp
(defmacro rate-table ()
  (let ((table (make-hash-table)))
    (setf (gethash :standard table) 5)
    (setf (gethash :express table) 15)
    table))
(defparameter *shipping-rates* (rate-table))
```

`(compile-file "rates.lisp")` writes `rates.zfasl` as text:

```
;; zisp fasl (readable load-time forms)
(COMMON-LISP::%FASL-BEGIN)
(COMMON-LISP:DEFMACRO COMMON-LISP-USER::RATE-TABLE COMMON-LISP:NIL (COMMON-LISP:LET ((COMMON-LISP-USER::TABLE (COMMON-LISP:MAKE-HASH-TABLE))) (COMMON-LISP:SETF (COMMON-LISP:GETHASH :STANDARD COMMON-LISP-USER::TABLE) 5) (COMMON-LISP:SETF (COMMON-LISP:GETHASH :EXPRESS COMMON-LISP-USER::TABLE) 15) COMMON-LISP-USER::TABLE))
(COMMON-LISP:DEFPARAMETER COMMON-LISP-USER::*SHIPPING-RATES* (COMMON-LISP-USER::RATE-TABLE))
```

```sh
$ zisp -q --batch --eval '(load "rates.zfasl")' --eval '(gethash :express *shipping-rates*)'
T
15
```

A hash table that is itself a literal, such as one read with `#.`, is
made empty with its test and size and then filled from a list of its
keys and values. `stock.lisp`:

```lisp
(defparameter *stock*
  #.(let ((table (make-hash-table :test 'equal)))
      (setf (gethash "bolts" table) 40
            (gethash "nuts" table) 12)
      table))
```

`(compile-file "stock.lisp")` writes:

```
;; zisp fasl (readable load-time forms)
(COMMON-LISP::%FASL-BEGIN)
(COMMON-LISP::%FASL-SET 0 (COMMON-LISP:MAKE-HASH-TABLE :TEST (COMMON-LISP:QUOTE COMMON-LISP:EQUAL) :SIZE 16))
(COMMON-LISP::%FILL-HASH-TABLE #.(COMMON-LISP::%FASL-OBJECT 0) (COMMON-LISP:QUOTE ("nuts" 12 "bolts" 40)))
(COMMON-LISP:DEFPARAMETER COMMON-LISP-USER::*STOCK* #.(COMMON-LISP::%FASL-OBJECT 0))
```

```sh
$ zisp -q --batch --eval '(load "stock.zfasl")' --eval '(gethash "bolts" *stock*)'
T
40
```
