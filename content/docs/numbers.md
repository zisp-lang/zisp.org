---
title: "Numbers"
slug: numbers
order: 13
description: "The numeric tower in zisp: fixnums, bignums, ratios, floats and complexes, division, bit operations, random numbers, and the arithmetic conditions."
toc: true
---
zisp has the standard numeric tower: integers (fixnums and bignums),
ratios, single and double floats, and complexes. This page shows how each
behaves, with the results the zisp binary gives. Every result below was
printed by `zisp`.

## The numeric tower

### Fixnums and bignums

A fixnum is a 61-bit signed integer stored in the value itself, as
[Value tagging](/docs/tagging) describes. One past the fixnum range, an
integer becomes a bignum, and the result moves back to a fixnum when it
fits again:

```lisp
most-positive-fixnum                          ; => 1152921504606846975
most-negative-fixnum                          ; => -1152921504606846976
(integer-length most-positive-fixnum)         ; => 60
(typep (1+ most-positive-fixnum) 'fixnum)     ; => NIL
(typep (1+ most-positive-fixnum) 'bignum)     ; => T
(typep (- (1+ most-positive-fixnum) 1) 'fixnum) ; => T
```

`type-of` on an integer returns a range type rather than the symbol
`fixnum` or `bignum`:

```lisp
(type-of most-positive-fixnum)        ; => (INTEGER 0 1152921504606846975)
(type-of (1+ most-positive-fixnum))   ; => (INTEGER (1152921504606846975))
```

Bignums have no size limit beyond memory. [Bignums](/docs/bignum-impl)
covers their representation.

```lisp
(expt 2 100)       ; => 1267650600228229401496703205376
(- (expt 2 64) 1)  ; => 18446744073709551615
(* 123456789012345678901234567890 987654321098765432109876543210)
; => 121932631137021795226185032733622923332237463801111263526900
(truncate (expt 10 30) 7)
; => 142857142857142857142857142857, 1
```

### Ratios

Dividing two integers that do not divide evenly gives a ratio in lowest
terms. A ratio whose denominator reduces to 1 is an integer:

```lisp
(/ 6 4)              ; => 3/2
(/ 6 3)              ; => 2
(+ 1/3 2/3)          ; => 1
(type-of 3/4)        ; => RATIO
(numerator 6/4)      ; => 3
(denominator 6/4)    ; => 2
(expt 2/3 3)         ; => 8/27
```

### Floats

zisp has two float formats. `single-float` is IEEE binary32 and
`double-float` is IEEE binary64. `short-float` names the single format and
`long-float` names the double format, so `1.5s0` reads as a single and
`1.5l0` as a double:

```lisp
(type-of 1.5)      ; => SINGLE-FLOAT
(type-of 1.5d0)    ; => DOUBLE-FLOAT
(type-of 1.5s0)    ; => SINGLE-FLOAT
(type-of 1.5l0)    ; => DOUBLE-FLOAT
(subtypep 'short-float 'single-float)   ; => T, T
(subtypep 'long-float 'double-float)    ; => T, T
*read-default-float-format*             ; => SINGLE-FLOAT
```

A single float is an immediate value. A double float is a heap object.
Both print in the fewest digits that read back as the same bits, which
[Printing floats](/docs/float-printing) explains:

```lisp
(+ 0.1 0.2)          ; => 0.3
(+ 0.1d0 0.2d0)      ; => 0.30000000000000004d0
(float 1/3)          ; => 0.33333334
(float 1/3 1d0)      ; => 0.3333333333333333d0
(- 0.0)              ; => -0.0
(= 0.0 -0.0)         ; => T
(eql 0.0 -0.0)       ; => NIL
```

### Complexes

`complex` builds a complex from two reals. A rational complex with a zero
imaginary part is the rational itself. A float complex keeps its zero
imaginary part:

```lisp
(complex 1 2)        ; => #C(1 2)
(complex 1/2 1/3)    ; => #C(1/2 1/3)
(complex 1.0 2)      ; => #C(1.0 2.0)
(complex 3 0)        ; => 3
(complex 3.0 0)      ; => #C(3.0 0.0)
(+ #c(1 2) #c(1 -2)) ; => 2
(* #c(1 2) #c(3 4))  ; => #C(-5 10)
(realpart #c(3 4))   ; => 3
(imagpart #c(3 4))   ; => 4
(conjugate #c(3 4))  ; => #C(3 -4)
(abs #c(3 4))        ; => 5.0
(phase #c(0 1))      ; => 1.5707964
```

`type-of` returns `COMPLEX` for every complex, whatever its parts:

```lisp
(type-of #c(1 2))       ; => COMPLEX
(type-of #c(1d0 2))     ; => COMPLEX
(realp #c(1 2))         ; => NIL
(numberp #c(1 2))       ; => T
```

## Contagion and exactness

Integers and ratios are exact. Floats are inexact. When an operation mixes
the two, the result is a float, and when it mixes a single and a double,
the result is a double:

```lisp
(+ 1 1.5)            ; => 2.5
(+ 1/2 0.5)          ; => 1.0
(+ 1.5 1.5d0)        ; => 3.0d0
(* 2 #c(1.5 2))      ; => #C(3.0 4.0)
(+ 1 #c(0 1))        ; => #C(1 1)
(+ 1.0 #c(0 1))      ; => #C(1.0 1.0)
```

`=` compares values across types. `eql` also compares the type, so an
integer and a float are never `eql`:

```lisp
(= 1 1.0)            ; => T
(= 1/2 0.5)          ; => T
(eql 1 1.0)          ; => NIL
(equalp 1 1.0)       ; => T
```

`max` and `min` return the argument they chose, without converting it:

```lisp
(max 1 2.0)          ; => 2.0
(min 1 1.0)          ; => 1
(max 3 1/2 2.5)      ; => 3
```

### Converting between rationals and floats

`float` converts to a single float, or to the format of its second
argument. `rational` gives the exact value of a float's bits.
`rationalize` gives the simplest ratio that reads back as the same float:

```lisp
(coerce 1/3 'double-float)  ; => 0.3333333333333333d0
(rational 0.5)              ; => 1/2
(rational 0.1)              ; => 13421773/134217728
(rationalize 0.1)           ; => 1/10
```

## Integer division

`floor`, `ceiling`, `truncate` and `round` each return a quotient and a
remainder. They differ in which way the quotient goes when the division is
not exact:

```lisp
(floor 7 2)          ; => 3, 1
(floor -7 2)         ; => -4, 1
(ceiling 7 2)        ; => 4, -1
(ceiling -7 2)       ; => -3, -1
(truncate 7 2)       ; => 3, 1
(truncate -7 2)      ; => -3, -1
(round 7 2)          ; => 4, -1
(round -7 2)         ; => -4, 1
```

`round` sends a value exactly halfway between two integers to the even
one:

```lisp
(round 5 2)          ; => 2, 1
(round 2.5)          ; => 2, 0.5
(round 3.5)          ; => 4, -0.5
```

With one argument they divide by 1, so they also split a float or a ratio
into an integer and a remainder. The `f` versions return the quotient as a
float:

```lisp
(floor 7.5)          ; => 7, 0.5
(floor 1/3)          ; => 0, 1/3
(truncate 10 3.0)    ; => 3, 1.0
(ffloor 7.5)         ; => 7.0, 0.5
(fceiling 7.2)       ; => 8.0, -0.8000002
(ftruncate -7.5)     ; => -7.0, -0.5
(fround 2.5)         ; => 2.0, 0.5
```

### mod and rem

`mod` is the remainder of `floor` and takes the sign of the divisor. `rem`
is the remainder of `truncate` and takes the sign of the dividend:

```lisp
(mod -7 2)           ; => 1
(rem -7 2)           ; => -1
(mod 7 -2)           ; => -1
(rem 7 -2)           ; => 1
(mod 7.5 2)          ; => 1.5
```

### gcd and lcm

Both take any number of integers. With no arguments, `gcd` returns 0 and
`lcm` returns 1. The result of `gcd` is never negative:

```lisp
(gcd 12 18)          ; => 6
(gcd 12 18 8)        ; => 2
(gcd -12 18)         ; => 6
(gcd)                ; => 0
(lcm 4 6)            ; => 12
(lcm 4 6 10)         ; => 60
(lcm)                ; => 1
```

## Powers, roots and logarithms

`expt` with an integer power stays exact. A fractional power gives a float,
and a negative base with a fractional power gives a complex:

```lisp
(expt 2 10)          ; => 1024
(expt 2 -2)          ; => 1/4
(expt 0 0)           ; => 1
(expt 0.0 0)         ; => 1.0
(expt 2.0 0.5)       ; => 1.4142135
(expt 4 1/2)         ; => 2.0
(expt -8 1/3)        ; => #C(1.0 1.7320508)
(expt #c(0 1) 2)     ; => -1
(expt #c(1 1) 3)     ; => #C(-2 2)
```

`sqrt` returns a float, even for a perfect square, and a complex for a
negative argument. `isqrt` is the exact integer square root, rounded down,
and works on bignums of any size:

```lisp
(sqrt 16)            ; => 4.0
(sqrt 2)             ; => 1.4142135
(sqrt 2d0)           ; => 1.4142135623730951d0
(sqrt 1/4)           ; => 0.5
(sqrt -4)            ; => #C(0.0 2.0)
(sqrt #c(3 4))       ; => #C(2.0 1.0)
(isqrt 17)           ; => 4
(isqrt (expt 10 40)) ; => 100000000000000000000
(isqrt -1)           ; signals TYPE-ERROR: -1 is not of type UNSIGNED-BYTE.
```

`exp` and `log` follow the same rules. `log` takes an optional base, and
the log of a negative number is a complex:

```lisp
(exp 1)              ; => 2.7182817
(exp 1d0)            ; => 2.718281828459045d0
(exp #c(0 1))        ; => #C(0.5403023 0.84147096)
(log 100 10)         ; => 2.0
(log 8 2)            ; => 3.0
(log 2.718281828d0)  ; => 0.9999999998311266d0
(log -1)             ; => #C(0.0 3.1415927)
(log #c(0 1))        ; => #C(0.0 1.5707964)
```

`(log 0)` signals `division-by-zero`. The log of a rational too large or
too small for a double float is still a float, but its square root
signals `floating-point-overflow`:

```lisp
(log 0)                ; signals DIVISION-BY-ZERO: Division by zero in (LOG 0).
(log (expt 10 400))    ; => 921.03406
(log (- (expt 10 400))) ; => #C(921.03406 3.1415927)
(log (/ 1 (expt 10 400))) ; => -921.03406
(sqrt (expt 10 400))   ; signals FLOATING-POINT-OVERFLOW
(isqrt (expt 10 400))  ; => 1 followed by 200 zeros
```

## Trigonometry

The trig functions take any number. A rational argument gives a single
float. `pi` is a double float, so expressions built on it are doubles:

```lisp
pi                   ; => 3.141592653589793d0
(type-of pi)         ; => DOUBLE-FLOAT
(sin 0)              ; => 0.0
(sin 1.0)            ; => 0.84147096
(sin 1d0)            ; => 0.8414709848078965d0
(cos pi)             ; => -1.0d0
(tan (/ pi 4))       ; => 0.9999999999999999d0
(atan 1)             ; => 0.7853982
(atan 1 1)           ; => 0.7853982
(sinh 1.0)           ; => 1.1752012
(cosh 0)             ; => 1.0
(atanh 0.5)          ; => 0.54930615
```

An argument outside the real domain gives a complex result, and a complex
argument works everywhere:

```lisp
(asin 2)             ; => #C(1.5707964 -1.316958)
(acos 2.0)           ; => #C(0.0 1.316958)
(sin #c(1.0 1.0))    ; => #C(1.2984576 0.6349639)
(atan #c(1 1))       ; => #C(1.0172219 0.4023595)
(cis 0.5)            ; => #C(0.87758255 0.47942555)
(signum #c(3 4))     ; => #C(0.6 0.8)
(signum -5)          ; => -1
(signum 2.5)         ; => 1.0
```

## Float limits and precision

The float constants give the limits of each format. The short and long
constants equal the single and double ones:

```lisp
most-positive-single-float              ; => 3.4028235e38
most-positive-double-float              ; => 1.7976931348623157d308
most-negative-double-float              ; => -1.7976931348623157d308
least-positive-single-float             ; => 1.0e-45
least-positive-normalized-single-float  ; => 1.1754944e-38
least-positive-double-float             ; => 5.0d-324
single-float-epsilon                    ; => 5.960465e-8
double-float-epsilon                    ; => 1.1102230246251568d-16
short-float-epsilon                     ; => 5.960465e-8
long-float-epsilon                      ; => 1.1102230246251568d-16
```

An epsilon is the smallest number that changes 1.0 when added to it:

```lisp
(= (+ 1.0 single-float-epsilon) 1.0)        ; => NIL
(= (+ 1.0 (/ single-float-epsilon 2)) 1.0)  ; => T
```

The decoding functions take a float apart:

```lisp
(float-digits 1.0)           ; => 24
(float-digits 1d0)           ; => 53
(float-precision 1d0)        ; => 53
(float-radix 1.0)            ; => 2
(decode-float 10.0)          ; => 0.625, 4, 1.0
(integer-decode-float 1.0)   ; => 8388608, -23, 1
(scale-float 1.0 3)          ; => 8.0
(float-sign -2.0)            ; => -1.0
```

## Reading and parsing numbers

### parse-integer

`parse-integer` returns the integer and the index where it stopped. It
skips surrounding whitespace, takes a `:radix` from 2 to 36, and signals
`parse-error` on anything else unless `:junk-allowed` is true:

```lisp
(parse-integer "42")                     ; => 42, 2
(parse-integer "  42  ")                 ; => 42, 6
(parse-integer "ff" :radix 16)           ; => 255, 2
(parse-integer "-1010" :radix 2)         ; => -10, 5
(parse-integer "zz" :radix 36)           ; => 1295, 2
(parse-integer "count: 17" :start 7)     ; => 17, 9
(parse-integer "12abc" :junk-allowed t)  ; => 12, 2
(parse-integer "  " :junk-allowed t)     ; => NIL, 2
(parse-integer "12abc")                  ; signals PARSE-ERROR
```

### Radix syntax in the reader

The reader takes `#x`, `#b`, `#o` and `#nR` prefixes. `*read-base*` sets
the radix for plain integers, and a trailing dot forces decimal:

```lisp
#xff                 ; => 255
#x-1F                ; => -31
#b1010               ; => 10
#o777                ; => 511
#3r12                ; => 5
#36rZZ               ; => 1295
(let ((*read-base* 16)) (read-from-string "ff"))   ; => 255, 2
(let ((*read-base* 16)) (read-from-string "10."))  ; => 10, 3
```

Ratios, exponents and complexes read as written. `*read-default-float-format*`
decides what a float with no exponent marker, or an `e` marker, becomes:

```lisp
(read-from-string "6/4")       ; => 3/2, 3
(read-from-string "1.0e3")     ; => 1000.0, 5
(read-from-string "1d300")     ; => 1.0d300, 5
(read-from-string "#c(1 2)")   ; => #C(1 2), 7
(let ((*read-default-float-format* 'double-float))
  (read-from-string "1.1"))    ; => 1.1d0, 3
```

### Printing in another radix

```lisp
(write-to-string 255 :base 16)           ; => "FF"
(write-to-string 255 :base 2 :radix t)   ; => "#b11111111"
(format nil "~X ~B ~O ~36R" 255 5 8 35)  ; => "FF 101 10 Z"
(format nil "~:D" 1234567)               ; => "1,234,567"
(format nil "~R" 1234)
; => "one thousand two hundred thirty-four"
```

[format](/docs/format) lists the other numeric directives.

## Bit operations

Integers act as two's complement bit strings of unbounded width, so a
negative integer has infinitely many leading ones. The logical operations
work the same on fixnums and bignums:

```lisp
(logand #b1100 #b1010)   ; => 8
(logior #b1100 #b1010)   ; => 14
(logxor #b1100 #b1010)   ; => 6
(lognot 0)               ; => -1
(logand -1 255)          ; => 255
(logior -8 3)            ; => -5
(logeqv 5 3)             ; => -7
(lognand 5 3)            ; => -2
(logandc2 #xff #x0f)     ; => 240
(boole boole-xor 12 10)  ; => 6
(logxor (expt 2 64) -1)  ; => -18446744073709551617
```

`ash` shifts left for a positive count and right for a negative one. A
right shift rounds toward negative infinity:

```lisp
(ash 1 10)       ; => 1024
(ash 1024 -3)    ; => 128
(ash -5 -1)      ; => -3
(ash -1 -1)      ; => -1
(ash 1 100)      ; => 1267650600228229401496703205376
```

`logcount` counts the one bits of a positive integer and the zero bits of
a negative one:

```lisp
(logcount 255)               ; => 8
(logcount -1)                ; => 0
(logcount -8)                ; => 3
(logbitp 3 8)                ; => T
(logtest 6 1)                ; => NIL
(integer-length 255)         ; => 8
(integer-length -256)        ; => 8
(integer-length (expt 2 100)) ; => 101
```

### Byte specifiers

`byte` makes a byte specifier from a size and a position. In zisp it is a
cons of the two. `ldb` reads the field and `dpb` returns the integer with
the field replaced:

```lisp
(byte 4 8)                       ; => (4 . 8)
(byte-size (byte 4 8))           ; => 4
(byte-position (byte 4 8))       ; => 8
(ldb (byte 4 8) #xabcd)          ; => 11
(dpb #x5 (byte 4 8) #xabcd)      ; => 42445
(ldb-test (byte 4 8) #x0f0)      ; => NIL
(mask-field (byte 4 4) #xff)     ; => 240
(deposit-field #xf0 (byte 4 4) 0) ; => 240
```

Splitting a 24-bit color into its channels, and setting a flag bit with
`setf` of `ldb`:

```lisp
(let ((rgb #x336699))
  (list (ldb (byte 8 16) rgb) (ldb (byte 8 8) rgb) (ldb (byte 8 0) rgb)))
; => (51 102 153)
(let ((flags 0))
  (setf (ldb (byte 1 3) flags) 1)
  flags)
; => 8
```

## Random numbers

`random` takes a positive integer or float limit and an optional random
state. The result has the type of the limit. Bignum limits work:

```lisp
(random 10 (make-random-state nil))          ; => 6
(random 2.5 (make-random-state nil))         ; => 1.3908386
(random (expt 10 30) (make-random-state nil))
; => 16347502511523850897387213863
(random 0)        ; signals TYPE-ERROR: 0 is not of type (REAL (0)).
(random -1)       ; signals TYPE-ERROR: -1 is not of type (REAL (0)).
(random 10 'x)    ; signals TYPE-ERROR: X is not of type RANDOM-STATE.
```

The generator is xoshiro256. `*random-state*` starts from a fixed seed, so
a fresh zisp process draws the same sequence every run:

```sh
$ zisp -q --batch --eval '(loop repeat 5 collect (random 100))'
(67 93 14 55 64)
$ zisp -q --batch --eval '(loop repeat 5 collect (random 100))'
(67 93 14 55 64)
```

`(make-random-state nil)` copies `*random-state*`, and passing a state
copies that state. Two copies draw the same numbers:

```lisp
(let ((a (make-random-state nil))
      (b (make-random-state nil)))
  (list (random 1000000 a) (random 1000000 b)))
; => (674343 674343)
```

`(make-random-state t)` seeds a new state from the operating system's
entropy source, so it draws different numbers in every run:

```sh
$ zisp -q --batch --eval '(random 1000000 (make-random-state t))'
439619
$ zisp -q --batch --eval '(random 1000000 (make-random-state t))'
110618
```

In the browser build, which has no entropy source, it seeds the new state
from the next draw of `*random-state*` instead.

### Saving a state

With `*print-readably*` true, a random state prints as a `#.` form that
reads back as the same state. Saving it and reading it back replays the
draws:

```lisp
(let ((*print-readably* t))
  (prin1-to-string (make-random-state nil)))
; => "#.(EXT:%RANDOM-STATE-FROM-WORDS 13427138726665231378. 10951416562768319906. 547884882614564774. 6105718208382522275.)"

(let* ((saved (let ((*print-readably* t))
                (prin1-to-string *random-state*)))
       (first (loop repeat 3 collect (random 100))))
  (setf *random-state* (read-from-string saved))
  (list first (loop repeat 3 collect (random 100))))
; => ((67 93 14) (67 93 14))
```

Reading the saved form needs `*read-eval*` true, which is the default.

## Arithmetic conditions

Arithmetic failures signal conditions of the standard types, all subtypes
of `arithmetic-error`. Floating-point traps are on: an overflow or
underflow signals rather than returning an infinity or a zero.

```lisp
(/ 1 0)                           ; signals DIVISION-BY-ZERO
(/ 1.0 0.0)                       ; signals DIVISION-BY-ZERO
(/ 0.0 0.0)                       ; signals FLOATING-POINT-INVALID-OPERATION
(mod 5 0)                         ; signals DIVISION-BY-ZERO
(floor 5 0)                       ; signals DIVISION-BY-ZERO
(* most-positive-double-float 10) ; signals FLOATING-POINT-OVERFLOW
(exp 1000)                        ; signals FLOATING-POINT-OVERFLOW
(expt 10.0 100)                   ; signals FLOATING-POINT-OVERFLOW
(float (expt 10 400) 1d0)         ; signals FLOATING-POINT-OVERFLOW
(* least-positive-double-float 0.5d0) ; signals FLOATING-POINT-UNDERFLOW
(/ least-positive-single-float 10)    ; signals FLOATING-POINT-UNDERFLOW
```

```lisp
(subtypep 'division-by-zero 'arithmetic-error)                 ; => T, T
(subtypep 'floating-point-overflow 'arithmetic-error)          ; => T, T
(subtypep 'floating-point-underflow 'arithmetic-error)         ; => T, T
(subtypep 'floating-point-inexact 'arithmetic-error)           ; => T, T
(subtypep 'floating-point-invalid-operation 'arithmetic-error) ; => T, T
```

A handler catches them as any other condition:

```lisp
(handler-case (/ 1 0)
  (division-by-zero (c)
    (list (type-of c) (typep c 'arithmetic-error))))
; => (DIVISION-BY-ZERO T)
```

An arithmetic error records the function and the arguments it failed
on, and its report names the call:

```lisp
(handler-case (/ 7 0)
  (division-by-zero (c)
    (list (arithmetic-error-operation c) (arithmetic-error-operands c))))
; => (/ (7 0))
(handler-case (/ 1 0)
  (arithmetic-error (c) (princ-to-string c)))
; => "Division by zero in (/ 1 0)."
```

A non-number passed to an arithmetic function signals `type-error`, with
the datum and the expected type filled in:

```lisp
(handler-case (+ 1 'two)
  (type-error (c)
    (list (type-error-datum c) (type-error-expected-type c))))
; => (TWO REAL)
(sqrt 'x)      ; signals TYPE-ERROR: X is not of type NUMBER.
(evenp 1.0)    ; signals TYPE-ERROR: 1.0 is not of type INTEGER.
```

[Conditions](/docs/conditions) covers handlers and restarts.
