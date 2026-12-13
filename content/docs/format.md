---
title: "format"
slug: format
order: 12
description: "The format directives: output, numbers, layout, control, and parameters."
toc: true
---
`format` reads a control string and writes what it says to a
destination: `t` for the console, `nil` for a fresh string, or a stream.
The directives below are what the control language covers.

## Output

`~A` prints an object as `princ` would and `~S` as `prin1`. Both take
`mincol,colinc,minpad,padchar` and pad on the right, or on the left with
`@`. `:` prints an empty list as `()`. `~W` prints as `prin1` does and
takes no parameters.

```lisp
(format nil "[~A] [~S]" "bolts" "bolts")          ; => "[bolts] [\"bolts\"]"
(format nil "[~8A] [~8@A] [~:A] [~A]" "nuts" "nuts" nil nil)
; => "[nuts    ] [    nuts] [()] [NIL]"
(format nil "[~10,,,'.A]" "washers")              ; => "[washers...]"
(format nil "~W" "screws")                        ; => "\"screws\""
```

`~C` writes one character. `~:C` writes its name instead where it has
one, `~@C` writes the `#\` form the reader takes back.

```lisp
(format nil "~C ~:C ~@C" #\a #\Space #\Space)     ; => "a Space #\\ "
(format nil "~:C ~@C" #\Newline #\a)              ; => "Newline #\\a"
```

`~%` writes a newline, `~&` one only where the line has something on it,
`~|` a page separator, and `~~` a tilde. Each takes a repeat count.
A tilde before a literal newline drops that newline, and the indentation
after it as well unless `:` keeps it.

```lisp
(format nil "line one~%line two~&~&line three~2%end ~~")
; => "line one
;     line two
;     line three
;
;     end ~"
(format nil "first, ~
             second, ~:
             third")
; => "first, second,              third"
```

## Numbers

`~D` prints an integer in decimal, `~B` in binary, `~O` in octal, `~X` in
hexadecimal. Each takes `mincol,padchar,commachar,comma-interval`, prints
a leading `+` with `@`, and groups digits with `:`. An argument that is
not an integer prints as if by `~A` in that radix.

```lisp
(format nil "~D ~B ~O ~X" 255 255 255 255)        ; => "255 11111111 377 FF"
(format nil "~8,'0D|~@D|~:D|~,,'.,4:B" 42 42 1234567 255)
; => "00000042|+42|1,234,567|1111.1111"
(format nil "~D" 1.5)                             ; => "1.5"
```

`~R` takes the radix as its first parameter and the four above after it.
With no parameters it spells the number out: `~R` in words, `~:R` as an
ordinal, `~@R` in Roman numerals, and `~:@R` in the older Roman form that
has no subtractive pairs.

```lisp
(format nil "~3R ~16,8,'0R" 10 255)               ; => "101 000000FF"
(format nil "~R" 1234)        ; => "one thousand two hundred thirty-four"
(format nil "~:R" 22)         ; => "twenty-second"
(format nil "~@R ~:@R" 1994 1994)                 ; => "MCMXCIV MDCCCCLXXXXIIII"
```

`~F` prints a float in fixed format, taking `w,d,k,overflowchar,padchar`.
`d` is how many places follow the point and `k` a power of ten to scale
by. Without `d` the value keeps as many digits as `w` leaves it, with no
trailing zeros, and always shows a digit after the point. The zero before
the point shows only where `w` has room for it.

```lisp
(format nil "~F" 3.14159)        ; => "3.14159"
(format nil "~,2F" 3.14159)      ; => "3.14"
(format nil "~8,3F|" 3.14159)    ; => "   3.142|"
(format nil "~,2,2F" 3.14159)    ; => "314.16"
(format nil "~6F|" 123.456)      ; => "123.46|"
(format nil "~2F" 0.5)           ; => ".5"
(format nil "~3F" 0.5)           ; => "0.5"
(format nil "~2F" 1.5)           ; => "2.0"
(format nil "~4F" 1.5)           ; => " 1.5"
(format nil "~3,,,'*F" 12345.6)  ; => "***"
```

`~E` prints a float in exponential format, taking
`w,d,e,k,overflowchar,padchar,exponentchar`. `e` is how many digits the
exponent takes and `k` how many digits stand before the point, one by
default. Without `d` or `w` the mantissa has the digits `prin1` would
print. A count of places in `~F` or `~E` rounds the float's exact binary
value, ties to even. `~G` picks between the two by the size of the value, and `~$`
prints a fixed two places after the point, taking `d,n,w,padchar`.

```lisp
(format nil "~E" 1234.5)          ; => "1.2345e+3"
(format nil "~,3E" 1234.5)        ; => "1.234e+3"
(format nil "~10,2,2E|" 1234.5)   ; => "  1.23e+03|"
(format nil "~,2,,2E" 1234.5)     ; => "12.3e+2"
(format nil "~G|~G" 12.5 1.5e10)  ; => "12.5    |1.5e+10"
(format nil "~$ ~$ ~2,6$" 19.5 1234.567 3.1)
; => "19.50 1234.57 000003.10"
```

Rounding works on the value the float holds, not on its shortest
digits. The single float read from `0.35` is a little under 0.35, and
`0.25` is an exact tie that goes to the even digit:

```lisp
(format nil "~,1F ~,1F ~,1F" 0.25 0.35 0.45)   ; => "0.2 0.3 0.4"
(format nil "~,2F" 2.675d0)                    ; => "2.67"
```

`~P` writes the plural suffix for its argument: `s` unless the argument
is 1, or the `y`/`ies` pair with `@`. `:` re-reads the previous argument.

```lisp
(format nil "~D item~:P" 0)                       ; => "0 items"
(format nil "~D file~:P" 1)                       ; => "1 file"
(format nil "~D entr~:@P, ~D entr~:@P" 1 2)       ; => "1 entry, 2 entries"
```

## Layout

`~T` moves to a column: `~colnum,colincT` to `colnum`, or past it by a
multiple of `colinc`, and not at all with a `colinc` of zero, and
`~colrel,colinc@T` on by `colrel` and then to a multiple of `colinc`.
`~<...~>` lays segments out across a line, with the padding that does not
divide evenly going to the rightmost gaps and `minpad` applying only
between segments. A first segment ended by `~n,m:;` is written ahead of
the rest only when the rest, with `n` spare columns, would run past
column `m`, which is `*print-right-margin*` or 72 when not given.

```lisp
(format nil "name~10Tqty~20Tprice")      ; => "name      qty       price"
(format nil "abcdefghijkl~10,4Tx")       ; => "abcdefghijkl  x"
(format nil "ab~10,0Tx")                 ; => "ab        x"
(format nil "ab~3,4@Tx")                 ; => "ab      x"
(format nil "~30<left~;middle~;right~>") ; => "left       middle        right"
(format nil "~20<~A~>|~20@<~A~>|~20:@<~A~>|" "left" "right" "center")
; => "                left|right               |       center       |"
```

A `~:;` segment starts a new line when the next item would pass the
column given:

```lisp
(format nil "~%;; ~{~<~%;; ~1,30:;~A~>~^, ~}.~%"
        '("bolts" "nuts" "washers" "screws" "rivets" "anchors" "brackets"))
; => "
;     ;; bolts, nuts, washers, 
;     ;; screws, rivets, anchors, 
;     ;; brackets.
;     "
```

`~_`, `~I` and `~<...~:>` are the pretty printer's conditional newline,
indentation and logical block, and `~:T` and `~:@T` its section tabs.
Inside a logical block `~T` is a pretty printer tab too. `~<...~:@>` puts
a fill newline after each run of blanks in its body's text. A
justification `~<...~>` may hold none of these, and a control string with
a `~:;` justification may use none of them anywhere.

With `*print-pretty*` on, these lay out by the margin:

```lisp
(let ((*print-pretty* t) (*print-right-margin* 25))
  (format nil "~<(~;~@{~A~^ ~_~}~;)~:>" '(alpha beta gamma delta epsilon zeta)))
; => "(ALPHA
;      BETA
;      GAMMA
;      DELTA
;      EPSILON
;      ZETA)"
(let ((*print-pretty* t) (*print-right-margin* 25))
  (format nil "~<(~;~@{~A~^ ~:_~}~;)~:>" '(alpha beta gamma delta epsilon zeta)))
; => "(ALPHA BETA GAMMA DELTA
;      EPSILON ZETA)"
(let ((*print-pretty* t) (*print-right-margin* 25))
  (format nil "~@<~A ~A ~A ~A ~A ~A ~A ~A~:@>"
          'alpha 'beta 'gamma 'delta 'epsilon 'zeta 'eta 'theta))
; => "ALPHA BETA GAMMA DELTA
;     EPSILON ZETA ETA THETA"
(let ((*print-pretty* t) (*print-right-margin* 20))
  (format nil "~<(~;~A ~2I~_~A ~_~A~;)~:>" '(defun total-stock-level (items))))
; => "(DEFUN
;        TOTAL-STOCK-LEVEL
;        (ITEMS))"
(handler-case (format nil "~<a~:;b~>~_")
  (error (c) (type-of c)))                       ; => PROGRAM-ERROR
```

A logical block reads the elements of its list argument in turn. It
stops at `*print-length*` and writes `...`, and at a tail that is not a
list and writes it after a dot. Under `*print-circle*` a tail that is
shared structure is written after a dot as `#n#`, and the elements the
block prints share its labels.

```lisp
(let ((*print-length* 3))
  (format nil "~<~@{~A~^ ~}~:>" '(1 2 3 4 5)))   ; => "1 2 3 ..."
(format nil "~<~@{~A~^ ~}~:>" '(1 2 . 3))       ; => "1 2 . 3"
```

## Control

`~[...~]` picks one clause by an index, by truth with `:`, or runs its
one clause only for a true argument with `@`. `~{...~}` repeats its body
over a list, drawing from the remaining arguments with `@` and treating
each element as its own argument list with `:`. Closing it with `~:}`
runs the body once even when there are no arguments. An empty body takes
its control from the next argument, which may be a string or a function
such as `formatter` returns. `~^` leaves the enclosing clause when the
arguments run out, and `~:^` the whole iteration.

```lisp
(format nil "~[none~;one~;two~:;many~]" 1)     ; => "one"
(format nil "~[none~;one~;two~:;many~]" 7)     ; => "many"
(format nil "~:[off~;on~]" t)                  ; => "on"
(format nil "~@[stock: ~D~]" 12)               ; => "stock: 12"
(format nil "~@[stock: ~D~]" nil)              ; => ""
(format nil "~{~A=~D~^, ~}" '(bolts 40 nuts 75))
; => "BOLTS=40, NUTS=75"
(format nil "~@{~A~^ / ~}" "a.txt" "b.txt" "c.txt")
; => "a.txt / b.txt / c.txt"
(format nil "~:{~A:~D ~}" '((bolts 40) (nuts 75)))
; => "BOLTS:40 NUTS:75 "
(format nil "[~{x~}]" nil)                     ; => "[]"
(format nil "[~{x~:}]" nil)                    ; => "[x]"
(format nil "~{~}" "~A-~A " '(1 2 3 4))        ; => "1-2 3-4 "
(format nil "~{~}" (formatter "<~A>") '(1 2 3))
; => "<1><2><3>"
(format nil "~:{~@{~A~^ ~}~:^; ~}" '((a 1) (b 2) (c 3)))
; => "A 1; B 2; C 3"
```

`~*` skips an argument, `~:*` backs up, `~@*` jumps to an index. `~?`
takes a control string or function and an argument list and runs them
here.

```lisp
(format nil "~A ~* ~A" 1 2 3)                  ; => "1  3"
(format nil "~A ~:* ~A" 1)                     ; => "1  1"
(format nil "~A ~A ~@* ~A" 1 2)                ; => "1 2  1"
(format nil "~? and ~A" "<~A ~A>" '(1 2) 3)    ; => "<1 2> and 3"
```
`~(...~)` converts the case of what its body wrote. `~/name/` calls a
function with the stream, the argument, whether `:` and `@` were given,
and the parameters, which are read ahead of the argument. A `v`
parameter whose argument is NIL is passed as not given, and a character
parameter as the character.

```lisp
(format nil "~(~A~) ~:@(~A~) ~:(~A~) ~@(~A~)"
        "Mixed Case" "loud words" "title case words" "first word only")
; => "mixed case LOUD WORDS Title Case Words First word only"

(defun degrees (stream arg colon at &rest params)
  (format stream "~A deg~:[~;rees~] ~S ~S" arg colon at params))
(format nil "~/degrees/ | ~3,'x:@/degrees/" 21 18)
; => "21 deg NIL NIL | 18 degrees T (3 #\\x)"
```

## Parameters

A parameter is written before the directive character, separated by
commas: `~10,'0D`. `v` takes the parameter from the next argument and `#`
from how many arguments are left. Giving a directive more parameters than
it takes is an error.

```lisp
(format nil "~10,'0D" 42)                      ; => "0000000042"
(format nil "~v,'0D" 6 42)                     ; => "000042"
(format nil "~vD" nil 42)                      ; => "42"
(format nil "~#[none~;one~;two~:;many~]" 1 2)  ; => "two"
(handler-case (format nil "~1,2,3,4,5D" 42)
  (error (c) (type-of c)))                     ; => PROGRAM-ERROR
```
