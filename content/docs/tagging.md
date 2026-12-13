---
title: "Value tagging"
slug: tagging
order: 36
description: "Low-3-bit pointer tagging: the tag layout and the fixnum range."
toc: true
---
Zisp uses low-3-bit pointer tagging on 64-bit. Every Lisp value fits in a single `u64`. The low three bits determine the type; the remaining 61 bits hold either an immediate value or an aligned pointer.

## Tag layout

| Tag | Type | Payload |
|-----|------|---------|
| `0b000` | fixnum | 61-bit signed integer in the high bits (`i64 >> 3` recovers the value) |
| `0b001` | cons | aligned pointer to `Cons{car, cdr}` |
| `0b010` | symbol | aligned pointer to `Symbol{name, value, function, plist, package}` |
| `0b011` | heap object | aligned pointer to `HeapObject` whose first byte tags the concrete type (string, vector, hash-table, function, etc.) |
| `0b100` | character | 21-bit Unicode codepoint in the high bits |
| `0b101` | special immediate | low byte after the tag indexes a small table (`unbound-marker`, `eof`, etc.) |
| `0b110` | single-float | IEEE 754 binary32 bits in the high 32 bits |
| `0b111` | collector marker | never a value a program holds: a forwarded cons's car, a broken weak pointer's referent |

The tags are declared in `src/runtime/value.zig`:

```zig
pub const TAG_BITS: u6 = 3;
pub const TAG_MASK: u64 = 0b111;

pub const Tag = enum(u3) {
    fixnum = 0b000,
    cons = 0b001,
    symbol = 0b010,
    heap = 0b011,
    char = 0b100,
    special = 0b101,
    single_float = 0b110,
    _reserved7 = 0b111,
};
```

The two collector markers are built from tag 7 in the same file:

```zig
pub const FORWARDED: Value = .{ .raw = @backingInt(Tag._reserved7) };

pub const BROKEN: Value = .{ .raw = (@as(u64, 1) << TAG_BITS) | @backingInt(Tag._reserved7) };
```

## Why these choices

**Fixnum tag = 0.** Addition and subtraction of two fixnums require no tag manipulation: `(a << 3) + (b << 3) = (a + b) << 3`. Multiplication needs one untag.

Tagging and untagging a fixnum are a shift each way, in `src/runtime/value.zig`:

```zig
pub fn fromFixnum(n: i64) Value {
    std.debug.assert(n >= FIXNUM_MIN and n <= FIXNUM_MAX);
    const shifted: i64 = n << TAG_BITS;
    return .{ .raw = @bitCast(shifted) };
}

pub inline fn toFixnum(self: Value) i64 {
    std.debug.assert(self.hasTag(.fixnum));
    const signed: i64 = @bitCast(self.raw);
    return signed >> TAG_BITS;
}
```

**8-byte alignment.** All heap allocators must return pointers aligned to ≥ 8 bytes so the low 3 bits are zero and available for tagging. Zig's default allocators satisfy this.

**NIL and T as symbols.** NIL is the empty list, the symbol `nil`, and the boolean false. T is the symbol `t` and the boolean true. Both are pre-interned at fixed addresses in the symbol table at startup; their `Value` forms are stored in `runtime.NIL` and `runtime.T`. Identity checks use raw `Value` equality.

```lisp
(eq 'nil '())   ; => T
(symbolp nil)   ; => T
(listp nil)     ; => T
```

**Characters as immediates.** Avoids a heap allocation per character. 21 bits covers all of Unicode.

Two characters with the same code point are the same word, so `eq` holds
for them:

```lisp
char-code-limit                                  ; => 1114112
(char-code #\é)                                  ; => 233
(eq (code-char 128512) (code-char 128512))       ; => T
(char-code (code-char 1114111))                  ; => 1114111
```

**Single-floats as immediates.** Arithmetic on single-floats allocates nothing, and `eql` on two of them is raw equality, since equal bit patterns give equal words. Double-floats need all 64 bits and stay on the heap.

The float's bits go in the high half of the word, in `src/runtime/value.zig`:

```zig
pub inline fn fromSingleFloat(x: f32) Value {
    const bits: u32 = @bitCast(x);
    return .{ .raw = (@as(u64, bits) << 32) | @backingInt(Tag.single_float) };
}
```

So two single-floats of the same value are `eq`, and two double-floats
are not, though they are `eql`:

```lisp
(type-of 1.5)          ; => SINGLE-FLOAT
(eq 1.5 1.5)           ; => T
(eq 1.5d0 1.5d0)       ; => NIL
(eql 1.5d0 1.5d0)      ; => T
```

**Heap-object tag carries everything else.** The heap-object header has a one-byte type tag (`HeapType`) so we don't burn precious low bits on rare types like `package` or `pathname`.

The header is one word, declared in `src/runtime/heap.zig`:

```zig
pub const HeapType = enum(u8) {
    string = 0,
    vector = 1,
    hash_table = 2,
    function = 3,
    bignum = 4,
    package = 5,
    pathname = 6,
    stream = 7,
    ratio = 8,
    complex = 9,
    double_float = 11,
    weak_pointer = 12,
    closure = 13,
    structure = 14,
    random_state = 15,
    readtable = 16,
    _,
};

pub const HeapHeader = packed struct(u64) {
    type_tag: HeapType,
    mark: bool = false,
    forwarded: bool = false,
    pinned: bool = false,
    _reserved: u5 = 0,
    size: u48,
};
```

## Fixnum range

61-bit signed:

- `FIXNUM_MIN = -2^60 = -1152921504606846976`
- `FIXNUM_MAX = 2^60 - 1 = 1152921504606846975`

An overflowing result is a `bignum` heap object.

```lisp
most-positive-fixnum                              ; => 1152921504606846975
most-negative-fixnum                              ; => -1152921504606846976
(typep most-positive-fixnum 'bignum)              ; => NIL
(typep (1+ most-positive-fixnum) 'bignum)         ; => T
(typep (1- most-negative-fixnum) 'bignum)         ; => T
(typep (- (1+ most-positive-fixnum) 1) 'fixnum)   ; => T
```

The last line is the normalization [Bignums](/docs/bignum-impl)
describes: a result back in range comes out as a fixnum.

