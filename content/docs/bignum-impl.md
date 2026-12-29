---
title: "Bignums"
slug: bignum-impl
order: 38
description: "Bignums built on Zig's std.math.big.int: representation and allocation."
toc: true
---
## The choice

Arbitrary-precision integers wrap Zig's `std.math.big.int` rather than a
hand-rolled limb representation.

`std.math.big.int` already provides everything the numeric tower needs:
addition, subtraction, multiplication, floor and truncating division, the
bitwise operations, shifts, ordering, and base-N string conversion. It is
part of the standard library, so it is maintained and tested outside this
project, and its `Managed` API handles limb growth.

A hand-rolled implementation would mean writing and testing schoolbook
multiplication, Knuth algorithm D division, and decimal conversion before
any of the Lisp-level work could start. That is a large amount of code
whose only advantage would be control over allocation, which is not a
constraint worth paying for at this stage. If profiling later shows the
allocation pattern is the bottleneck, the internals can be replaced behind
the same interface without touching any caller.

Each of those operations, run in zisp:

```lisp
(expt 2 100)
; => 1267650600228229401496703205376
(* 123456789012345678901234567890 987654321098765432109876543210)
; => 121932631137021795226185032733622923332237463801111263526900
(multiple-value-list (floor (expt 10 30) 7))
; => (142857142857142857142857142857 1)
(multiple-value-list (truncate (- (expt 10 30)) 7))
; => (-142857142857142857142857142857 -1)
(logior (- (expt 2 70)) 3)
; => -1180591620717411303421
(ash 1 64)
; => 18446744073709551616
(ash (expt 2 100) -90)
; => 1024
(< (expt 2 64) (expt 2 65))
; => T
(write-to-string (expt 2 64) :base 16)
; => "10000000000000000"
(gcd (expt 2 80) (expt 6 40))
; => 1099511627776
(/ (expt 10 25) (expt 4 20))
; => 298023223876953125/32768
```

## Representation

A bignum is a heap object holding a limb pointer, a limb count, and a sign,
which is exactly `std.math.big.int.Const` split into fields. Converting a
heap bignum to a `Const` is free; converting back stores the limbs the
arithmetic already allocated.

The object is declared in `src/runtime/heap.zig`:

```zig
pub const HeapBignum = extern struct {
    header: HeapHeader,
    limbs: [*]const std.math.big.Limb,
    len: u64,
    positive: bool,
    _pad: [7]u8 = @splat(0),

    pub fn toConst(self: *const HeapBignum) std.math.big.int.Const {
        return .{ .limbs = self.limbs[0..@intCast(self.len)], .positive = self.positive };
    }
};
```

Integers are normalized on the way out: a result that fits the fixnum range
is returned as a fixnum, so a bignum only ever exists for a value that
needs one. Two consequences follow, and both are relied on elsewhere:

The narrowing is `normalize` in `src/runtime/bignum.zig`:

```zig
pub fn normalize(h: *Heap, n: Const) !Value {
    if (n.toInt(i64)) |narrow| {
        if (narrow >= value.FIXNUM_MIN and narrow <= value.FIXNUM_MAX) {
            return Value.fromFixnum(narrow);
        }
    } else |_| {}
    return h.allocBignum(n);
}
```

A difference of two bignums that lands in range is a fixnum:

```lisp
(- (expt 2 100) (expt 2 100) -5)                   ; => 5
(type-of (- (expt 2 100) (1- (expt 2 100))))       ; => BIT
(typep (- (expt 2 61) (expt 2 60) 1) 'fixnum)      ; => T
```


- `eql` on two integers of the same value never has to compare a fixnum
  against a bignum, because the bignum could not exist.
- `integerp` has to accept both tags, but every other predicate can test
  the fixnum tag first and fall through.

Two bignums of the same value are `eql` and are still separate heap
objects:

```lisp
(eql (expt 2 100) (expt 2 100))   ; => T
(eq (expt 2 100) (expt 2 100))    ; => NIL
(integerp (expt 2 100))           ; => T
```

## Allocation

Addition, subtraction, multiplication, truncating division and `gcd` read
their operands where they are: a bignum's own limbs, or the limbs of a
fixnum written into a small buffer on the stack. The result is computed
into limbs on the stack when 64 of them are enough, which covers numbers
of up to 4096 bits, and into limbs from the heap's storage otherwise.
`normalize` then returns a fixnum or copies the result into a new bignum.

`+`, `-` and `*` on integers alone add, subtract or multiply them in
turn. Only when a ratio is among the arguments do they go through
numerators and denominators and reduce the result by its `gcd`.

The limbs sit outside the object, in the heap's storage, and the object's
finalizer frees them when the bignum dies.

The current `allocBignum` in `src/runtime/heap.zig` copies the limbs into
the heap's storage allocator before it makes the object:

```zig
pub fn allocBignum(self: *Heap, n: std.math.big.int.Const) !Value {
    const limbs = try self.storage.dupe(std.math.big.Limb, n.limbs);
    errdefer self.storage.free(limbs);
    const obj = try self.create(HeapBignum);
    obj.* = .{
        .header = .{ .type_tag = .bignum, .size = @sizeOf(HeapBignum) },
        .limbs = limbs.ptr,
        .len = n.limbs.len,
        .positive = n.positive,
    };
    return Value.fromHeapAddr(@intFromPtr(obj));
}
```

