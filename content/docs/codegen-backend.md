---
title: "Native code backend"
slug: codegen-backend
order: 35
description: "A comparison of three ways to turn compiled functions into machine code."
toc: true
---
Compiled functions run as bytecode on the VM described in
[Bytecode](/docs/bytecode). This document compares three ways of turning them
into machine code instead, and recommends one. No native code is written
until the recommendation is signed off at the end.

The three:

- **LLVM through `zig cc`.** The compiler writes C for a compilation
  unit, runs `zig cc -O2 -shared` on it, and loads the shared library
  with `dlopen`. `zig cc` is clang with LLVM inside the Zig toolchain.
- **Cranelift.** The code generator Wasmtime uses, a Rust library. zisp
  would link it through a small Rust crate exposing a C interface, and
  use its JIT module to put code in executable memory.
- **Hand-rolled.** zisp encodes aarch64 and x86_64 instructions itself,
  into memory it maps executable.

## What was measured

    tests/run-codegen-tak.sh

`tests/codegen/tak.c` is TAK the way a C-emitting code generator would
write it, with values tagged the way zisp tags them. One version checks
that every operand is a fixnum before using it and calls itself through
a function cell, as a call to a global function has to. The other uses
plain integers and direct calls, which is what the same function comes
to once type inference knows its arguments are fixnums.
`tests/codegen/tak.lisp` runs the same TAK compiled to bytecode, and
again compiled to native code by the hand-rolled backend. Each computes
`(tak 24 16 8)`.

The two C versions, from `tests/codegen/tak.c`:

```
static value tak_boxed(value x, value y, value z) {
    int less = (IS_FIXNUM(x) && IS_FIXNUM(y))
        ? (int64_t)y < (int64_t)x
        : generic_less(y, x) != NIL;
    if (!less) return z;
    value x1 = IS_FIXNUM(x) ? x - FIXNUM(1) : generic_decrement(x);
    value y1 = IS_FIXNUM(y) ? y - FIXNUM(1) : generic_decrement(y);
    value z1 = IS_FIXNUM(z) ? z - FIXNUM(1) : generic_decrement(z);
    value a = tak_cell(x1, y, z);
    value b = tak_cell(y1, z, x);
    value c = tak_cell(z1, x, y);
    return tak_cell(a, b, c);
}

static int64_t tak_unboxed(int64_t x, int64_t y, int64_t z) {
    if (!(y < x)) return z;
    return tak_unboxed(tak_unboxed(x - 1, y, z),
                       tak_unboxed(y - 1, z, x),
                       tak_unboxed(z - 1, x, y));
}
```

The Lisp version, from `tests/codegen/tak.lisp`:

```lisp
(defun codegen-tak (x y z)
  (if (not (< y x))
      z
      (codegen-tak (codegen-tak (1- x) y z)
                   (codegen-tak (1- y) z x)
                   (codegen-tak (1- z) x y))))

(let ((ext:*native-code* nil))
  (compile 'codegen-tak))
```

`codegen-tak-native` has the same body and is compiled with
`ext:*native-code*` true, its default.

Its arguments are not declared, so the bytecode uses the generic `LESS`
and `DEC`, and each call goes through `CALL_GLOBAL` and its cache.
`(disassemble 'codegen-tak)` shows:

```listing
Disassembly of CODEGEN-TAK
3 required, 0 optional, 0 locals
    0  LOAD_LOCAL 1  ; Y
    1  LOAD_LOCAL 0  ; X
    2  LESS
    3  JUMP_IF_TRUE 6
    4  LOAD_LOCAL 2  ; Z
    5  RETURN
    6  LOAD_LOCAL 0  ; X
    7  DEC
    8  LOAD_LOCAL 1  ; Y
    9  LOAD_LOCAL 2  ; Z
   10  CALL_GLOBAL 0 3 single 0  ; constant 0
   13  LOAD_LOCAL 1  ; Y
   14  DEC
   15  LOAD_LOCAL 2  ; Z
   16  LOAD_LOCAL 0  ; X
   17  CALL_GLOBAL 0 3 single 1  ; constant 0
   20  LOAD_LOCAL 2  ; Z
   21  DEC
   22  LOAD_LOCAL 0  ; X
   23  LOAD_LOCAL 1  ; Y
   24  CALL_GLOBAL 0 3 single 2  ; constant 0
   27  CALL_GLOBAL 0 3 tail 3  ; constant 0
   30  RETURN_MV
Constants:
    0  CODEGEN-TAK
```

The two steps the script times, run by hand from the zisp checkout on
2026-12-10, with the C binary written to `$TMPDIR`:

```sh
$ zig cc -O2 -o "$TMPDIR/tak" tests/codegen/tak.c && "$TMPDIR/tak"
TAK-C boxed 9 1.9 ms, unboxed 9 1.4 ms
$ zig-out/bin/zisp --batch --quiet --load tests/codegen/tak.lisp
TAK-BYTECODE 9 49.3 ms
```

| Measured on | Bytecode | C, tagged | C, unboxed | `zig cc -O2` build |
| --- | --- | --- | --- | --- |
| macOS, aarch64, 2026-10-24 | 54.4 to 63.3 ms | 2.2 to 2.4 ms | 1.6 to 1.7 ms | 101 to 204 ms |

After the hand-rolled backend was written, the whole script, run three
times with a `-Doptimize=ReleaseFast` build of zisp:

```sh
$ zig build -Doptimize=ReleaseFast
$ tests/run-codegen-tak.sh
ZIG-CC build 67 ms
TAK-C boxed 9 1.9 ms, unboxed 9 1.4 ms
TAK-BYTECODE 9 51.3 ms
TAK-NATIVE 9 3.2 ms
```

| Measured on | Bytecode | Native | C, tagged | C, unboxed |
| --- | --- | --- | --- | --- |
| macOS, aarch64, 2026-12-26 | 51.3 to 52.6 ms | 3.0 to 3.2 ms | 1.9 to 2.0 ms | 1.3 to 1.4 ms |
| Debian, x86_64, 2026-12-25 | 259.4 ms | 17.4 ms | 11.4 ms | 8.7 ms |

Native TAK takes about 1.6 times as long as the tagged C version on
aarch64 and 1.5 times as long on x86_64, and runs 15 to 17 times as
fast as bytecode on both.

The build time is for one file of three functions, from starting `zig
cc` to the binary being written. The first build of a session took 204
ms and the later ones 101 ms.

Cranelift was not measured: building it would download its crates,
which this comparison did not do. The hand-rolled backend was not
measured when the comparison was written, since there was no prototype
of it then. The figures below for those two are therefore reasoning,
and say so, except where the hand-rolled figures above are cited.

## Implementation effort

**LLVM through `zig cc`.** One emitter, from the compiler's IR to C, for
both targets. clang does instruction selection, register allocation and
scheduling. The emitted code has to cooperate with the runtime in three
ways it does not get for free:

- a value a C local holds across an allocation has to be on the VM's
  stack, where the collector sees it, since the collector is precise;
- a non-local exit or a failure has to leave the C function the way a
  Zig error leaves a Zig one, so each function returns a status and
  every call checks it;
- calls into natives go through a table of runtime entry points handed
  to the library when it is loaded.

**Cranelift.** One emitter, from the IR to Cranelift's IR, for both
targets, plus the Rust crate that exposes it, its build, and the C
interface between it and Zig. The same three runtime obligations apply,
with stack maps available from Cranelift for the first.

**Hand-rolled.** Two instruction encoders, a register allocator, the
calling conventions of both targets, unwind information so a backtrace
and a non-local exit can walk native frames, and executable memory
handling, which on macOS on Apple silicon means `MAP_JIT` and switching
the thread between writing and running. The same three runtime
obligations apply. This is several times the work of either other
option.

## Output quality on cl-bench arithmetic

**LLVM through `zig cc`.** Measured above: tagged C runs TAK about 25
times as fast as bytecode, and unboxed C about 34 times.

**Cranelift.** Not measured. Cranelift does less optimization than LLVM
at `-O2`, so the expectation is code between bytecode and LLVM's.

**Hand-rolled.** Not measured at the time. A simple code generator
without a register allocator of note would also land between bytecode
and LLVM's output, closer to bytecode the less work goes into it.
Measured since, above: native TAK runs 15 to 17 times as fast as
bytecode and takes about 1.6 times as long as tagged C.

## Dependency cost

**LLVM through `zig cc`.** Nothing new to build zisp: it is built with
Zig already. Compiling to native code at run time needs a Zig toolchain
where zisp runs. The one measured here is 250 MB. Without one, zisp
keeps compiling to bytecode.

```sh
$ zig version
0.17.1
$ du -sh /opt/homebrew/Cellar/zig/0.17.1
250M	/opt/homebrew/Cellar/zig/0.17.1
```

**Cranelift.** A Rust toolchain to build zisp, and Cranelift's crates,
fetched and compiled as part of the build. Nothing at run time.

**Hand-rolled.** None.

## Debug information

**LLVM through `zig cc`.** `-g` gives DWARF line tables and variables,
and `#line` directives in the emitted C can point them at the Lisp
source. Debuggers and profilers read the result as they read any shared
library.

**Cranelift.** It produces unwind information. How far its DWARF
support for JIT code goes was not checked for this comparison.

**Hand-rolled.** Whatever zisp writes itself. Unwind information is
needed regardless; line tables and a `perf` map are further work.

## Build-time impact

**LLVM through `zig cc`.** None on building zisp. Compiling a unit takes
the `zig cc` run: about 100 ms for the measured file, which is fine for
`compile-file` and too slow for `compile` on every function at a REPL,
where bytecode stays the default.

**Cranelift.** The crates join zisp's build. Compiling a function at run
time is fast, which is what Cranelift is built for.

**Hand-rolled.** None on building zisp, and compiling a function at run
time is the fastest of the three.

## Recommendation

The hand-rolled backend, for x86_64 and aarch64, used by both `compile`
and `compile-file`, with bytecode kept as the fallback for any form the
backend does not yet handle.

zisp then depends on Zig to build and on nothing at run time. Native
code is bytes zisp writes into its own heap, so a saved image carries it
like any other object, and `compile` at the REPL starts no external
process.

What that costs:

- two instruction encoders, a register allocator, both calling
  conventions, unwind information and executable-memory handling
  (`MAP_JIT` on macOS) are zisp's own code to write and test;
- output quality is unmeasured. The `zig cc` figures above (25 and 34
  times bytecode on TAK) are the target to measure the backend against
  with `tests/run-codegen-tak.sh`;
- debug information beyond unwind tables is further work.

LLVM through `zig cc` was not chosen because of its 250 MB run-time
toolchain and 100 ms per unit, and Cranelift because of its Rust build
dependency.

## Sign-off

- [x] Approved, with the backend named here: hand-rolled
