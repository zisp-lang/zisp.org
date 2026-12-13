---
title: "Printing floats"
slug: float-printing
order: 39
description: "The algorithm prin1 uses to print a float in the fewest digits that read back as the same bits."
toc: true
---
`prin1` on a float has to produce text that reads back as the same bits,
using as few digits as will do it. This note compares the three algorithms
that solve that problem and records which one zisp uses.

## The candidates

### Steele & White (Dragon4)

The 1990 paper *How to print floating-point numbers accurately* gives the
first algorithm that is both correct and shortest. It works by exact
rational arithmetic: the value and the two half-way points to its
neighbors are held as big-integer fractions, and digits are generated one
at a time until the emitted prefix can only read back as the original
value.

- Correct and shortest by construction, and easy to argue about.
- Needs arbitrary-precision integers, which zisp already has.
- Slowest of the three by a wide margin. Every digit costs several
  big-integer operations.

### Grisu

Loitsch's 2010 algorithm replaces the big integers with a 64-bit
fixed-point representation and a table of cached powers of ten. It is far
faster than Dragon4, but Grisu2 is not always shortest and Grisu3 detects
the cases it cannot settle and gives up on them, leaving roughly half a
percent of inputs to a Dragon4 fallback.

- Fast for the common case.
- Requires implementing *two* algorithms, since the fallback is mandatory.
- The uncertainty is the point of failure: a bug in the fallback path shows
  up only on rare inputs, which is exactly the hard-case corpus.

### Ryu

Adams' 2018 algorithm is always shortest and always exact, using only
fixed-width integer arithmetic against a table of precomputed powers of
five. It is comparable to Grisu in speed with none of the fallback.

- Shortest and correct for every input, with no second algorithm behind it.
- Larger tables and more intricate code than Dragon4.
- The tables are a compile-time constant, not runtime state.

## The choice

zisp uses Ryu, by way of Zig's `std.fmt.float`, which is a Ryu
implementation of exactly this algorithm and produces the shortest
round-trippable digits for `f16` through `f128` in both scientific and
decimal form.

The digits are the shortest that read back as the same bits:

```lisp
(list 0.1 0.1d0 (+ 0.1d0 0.2d0) (/ 1.0 3))
; => (0.1 0.1d0 0.30000000000000004d0 0.33333334)
(list most-positive-double-float least-positive-double-float
      most-positive-single-float least-positive-normalized-single-float)
; => (1.7976931348623157d308 5.0d-324 3.4028235e38 1.1754944e-38)
(loop repeat 100000
      for x = (random 1d300)
      always (= x (read-from-string (prin1-to-string x))))
; => T
```

This is not the `printf("%g")` shortcut that milestone 4.5.5d rules out.
`%g` is a fixed-significant-digit format: it neither guarantees a
round-trip nor produces the shortest text, and it fails on the hard-case
corpus. Zig's implementation performs the Ryu shortest-representation
search, and the corpus is what will demonstrate that.

What remains on zisp's side is the Common Lisp presentation layer, which
none of the three algorithms addresses:

- choosing the exponent marker from the float's type and
  `*read-default-float-format*`, so a double prints as `1.0d0` and a single
  as `1.0`,
- CLHS 22.1.3.1.3's rule for when to print in fixed-point form versus
  exponential form, based on the magnitude,
- always emitting a decimal point, so `1.0` does not print as `1`,
- and the `~E`, `~F`, `~G` and `~$` format directives, which round to a
  digit count when given one, and then from the float's exact value
  rather than from its shortest digits.

The printer does these in `printFloat`, in `src/runtime/printer.zig`.
The digits come from `std.fmt.float.render`, and the code around the call
adds the decimal point and the marker:

```zig
/// Fixed-point form covers the magnitudes CLHS 22.1.3.1.3 names, and
/// exponential form covers the rest.
fn usesFixedForm(magnitude: f64) bool {
    return magnitude == 0 or (magnitude >= 1e-3 and magnitude < 1e7);
}
```

```zig
    var buf: [std.fmt.float.bufferSize(.decimal, f64)]u8 = undefined;
    const magnitude = @abs(@as(f64, x));
    if (usesFixedForm(magnitude)) {
        const digits = std.fmt.float.render(&buf, x, .{ .mode = .decimal }) catch
            return error.WriteFailed;
        try ctx.writer.writeAll(digits);
        if (std.mem.indexOfScalar(u8, digits, '.') == null) try ctx.writer.writeAll(".0");
        // A fixed-form float of a non-default type still needs its marker.
        if (marker != ctx.settings.default_float) try ctx.writer.print("{c}0", .{marker});
        return;
    }
```

What each rule prints:

```lisp
(mapcar #'prin1-to-string (list 1.0 1.0d0 1.5f0 2.5d0 100.0))
; => ("1.0" "1.0d0" "1.5" "2.5d0" "100.0")
(mapcar #'prin1-to-string
        (list 1234567.0 1.0e7 0.001 0.000999 1.5d-5 123456789.0d0))
; => ("1234567.0" "1.0e7" "0.001" "9.99e-4" "1.5d-5" "1.23456789d8")
(let ((*read-default-float-format* 'double-float))
  (mapcar #'prin1-to-string (list 1.0 1.0d0 1.0d10)))
; => ("1.0f0" "1.0" "1.0e10")
(format nil "~,1F | ~A" 0.15d0 0.15d0)   ; => "0.1 | 0.15d0"
(format nil "~,20F" 0.1d0)               ; => "0.10000000000000000555"
```

Those rules are where the round-trip requirement in 4.5.5c can be broken
even with a correct digit generator, so the corpus checks the printed text
end to end rather than the digit string alone.

## Consequences

The digit generation is a dependency on the Zig standard library rather
than zisp code. If it ever needs replacing, the surface is one function
that turns a float and a mode into digits, and Dragon4 on top of the
existing bignums is the fallback that needs no new tables.
