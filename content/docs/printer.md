---
title: "The printer"
slug: printer
order: 11
description: "The printer variables, the pretty printer, character names, and printing conditions."
toc: true
---
`prin1`, `princ`, `print`, `write-to-string` and the `format` directives
that print an object all go through one driver. What that driver does is
settled by the printer variables, which are read out of the dynamic
environment at each call, so binding one covers everything printed inside
the binding.

    (let ((*print-base* 16)) (prin1-to-string 255))   ; => "FF"

## What each variable does

`*print-escape*` decides whether what comes out can be read back:
strings are quoted, symbols that need it are wrapped in `|...|`, and a
symbol outside the current package carries its package prefix. `prin1`
prints with it on and `princ` with it off, whatever the variable holds.

```lisp
(list (prin1-to-string "a.txt") (princ-to-string "a.txt"))
; => ("\"a.txt\"" "a.txt")
(list (prin1-to-string '|Mixed Case|)
      (prin1-to-string 'cl::%structure-p)
      (prin1-to-string :ready))
; => ("|Mixed Case|" "COMMON-LISP::%STRUCTURE-P" ":READY")
(let ((*print-escape* nil)) (prin1-to-string "a.txt"))   ; => "\"a.txt\""
```

`*print-readably*` says the output must read back as the same object. It
escapes whatever `*print-escape*` would have left bare, prints the whole
object whatever `*print-level*`, `*print-length*` and `*print-lines*`
hold, and prints symbols for the standard readtable. An object that
cannot be read back signals `print-not-readable`: a function, a stream,
a package, a readtable, an array whose element type is not T other than
a string or a bit vector, an array with a dimension of zero ahead of a
nonzero one, a logical pathname, and a pathname whose namestring parses
back differently, such as one with a type and no name or one with a
version. A random state
prints as `#.` and a call that makes it again. `princ` and `~A` print
with `*print-readably*` off, whatever it holds.

```lisp
(handler-case (let ((*print-readably* t)) (prin1-to-string #'car))
  (print-not-readable (c) (type-of c)))
; => PRINT-NOT-READABLE
(handler-case (let ((*print-readably* t))
                (prin1-to-string (make-array 2 :element-type '(unsigned-byte 8))))
  (print-not-readable (c) (type-of c)))
; => PRINT-NOT-READABLE
(let ((*print-readably* t) (*print-length* 2))
  (prin1-to-string '(1 2 3 4)))                           ; => "(1 2 3 4)"
```

`*print-base*` is the radix integers and ratios print in, between 2 and
36. `*print-radix*` adds the marker that says which radix it was: `#b`,
`#o`, `#x`, or `#nnR` for anything else. An integer in base ten takes a
trailing `.`, and a ratio in base ten takes `#10r`.

```lisp
(let ((*print-base* 2)) (prin1-to-string 10))                       ; => "1010"
(let ((*print-base* 16)) (prin1-to-string 3/10))                    ; => "3/A"
(let ((*print-radix* t)) (prin1-to-string 10))                      ; => "10."
(let ((*print-radix* t) (*print-base* 16)) (prin1-to-string 255))   ; => "#xFF"
(let ((*print-radix* t) (*print-base* 2)) (prin1-to-string 5))      ; => "#b101"
(let ((*print-radix* t) (*print-base* 3)) (prin1-to-string 5))      ; => "#3r12"
(let ((*print-radix* t)) (prin1-to-string 1/3))                     ; => "#10r1/3"
```

`*print-case*` is how a symbol's name is cased, together with the case of
`*readtable*` (CLHS 22.1.3.3.2). Under a readtable that upcases,
`*print-case*` applies to the name's upper case letters: `:upcase`
leaves them, `:downcase` lowers them, `:capitalize` leaves the first of
each run of letters and digits and lowers the rest. Under one that
downcases it applies the same way to the lower case letters. `:preserve`
prints the name as it is, and `:invert` inverts a name whose letters are
all one case. A letter the readtable would fold to the other case is
escaped where the output must read back, and so is a name that would
read as a number in `*print-base*`.

```lisp
(loop for print-case in '(:upcase :downcase :capitalize)
      collect (let ((*print-case* print-case))
                (prin1-to-string 'stock-level-2b)))
; => ("STOCK-LEVEL-2B" "stock-level-2b" "Stock-Level-2b")
(let ((*print-case* :downcase)) (prin1-to-string '|Mixed|))   ; => "|Mixed|"
(let ((*print-base* 16)) (prin1-to-string '|FF|))             ; => "|FF|"
(let ((*readtable* (copy-readtable nil)))
  (setf (readtable-case *readtable*) :invert)
  (list (prin1-to-string 'abc) (prin1-to-string '|abc|) (prin1-to-string '|Abc|)))
; => ("abc" "ABC" "Abc")
```

`*print-level*` is how many levels down to print before an object stands
in as `#`, and `*print-length*` how many elements of a list, vector or
structure to print before the rest stands in as `...`. Both are null by
default, which prints everything. Only an object with parts is
abbreviated: a number at any depth prints as itself, and so do a string
and a bit vector. Each list of a multidimensional array's contents is a
level, and holds as many elements as `*print-length*` allows.

```lisp
(let ((*print-level* 2) (*print-length* 3))
  (prin1-to-string '(1 (2 (3 (4))) 5 6 7)))     ; => "(1 (2 #) 5 ...)"
(let ((*print-level* 1))
  (prin1-to-string '(1 "two" #*101 (3))))       ; => "(1 \"two\" #*101 #)"
(let ((*print-length* 2))
  (prin1-to-string #2a((1 2 3) (4 5 6) (7 8 9))))
; => "#2A((1 2 ...) (4 5 ...) ...)"
```

`*print-gensym*` marks an uninterned symbol with `#:`.

```lisp
(list (prin1-to-string (make-symbol "TEMP"))
      (let ((*print-gensym* nil)) (prin1-to-string (make-symbol "TEMP"))))
; => ("#:TEMP" "TEMP")
```

`*print-circle*` labels shared structure as `#n=` and `#n#`, counting
only the parts `*print-length*` and `*print-level*` let print. It
follows the slots of a structure, and what a `print-object` method
writes shares the labels of the write it runs inside.

```lisp
(let ((*print-circle* t) (x (list 1 2)))
  (prin1-to-string (list x x)))                 ; => "(#1=(1 2) #1#)"
(let ((*print-circle* t) (x (list 1 2 3)))
  (setf (cdr (last x)) x)
  (prin1-to-string x))                          ; => "#1=(1 2 3 . #1#)"
(defstruct node value next)
(let ((*print-circle* t) (n (make-node :value 1)))
  (setf (node-next n) n)
  (prin1-to-string n))                          ; => "#1=#S(NODE :VALUE 1 :NEXT #1#)"
```

`*print-array*` off prints an array other than a string as `#<...>`.

```lisp
(let ((*print-array* nil))
  (list (prin1-to-string (vector 1 2)) (prin1-to-string "ab")))
; => ("#<VECTOR 2>" "\"ab\"")
```

`*print-pretty*`, `*print-right-margin*`, `*print-miser-width*`,
`*print-lines*` and `*print-pprint-dispatch*` belong to the pretty
printer. `*print-pretty*` is off by default.

## The pretty printer

With `*print-pretty*` on, a list is printed as a logical block, and so is
what `pprint-logical-block` and `~<...~:>` print. A block's output is
laid out once its outermost block ends, following CLHS 22.2.1.1: a
linear newline breaks when the section containing it does not fit on one
line, a fill newline when the section after it does not fit on the rest
of the line or the section before it did not go out on one line, a miser
newline as a linear one does but only in miser style, and a mandatory
newline always. A block is in miser style when its text starts within
`*print-miser-width*` columns of the right margin, and in it
`pprint-indent` is ignored. A broken line starts with the per-line
prefixes of the blocks it is in, then blanks out to the block's
indentation, and the blanks that were about to end the line before the
break are dropped. A newline written as text starts a line with the
per-line prefixes and no indentation. Once `*print-lines*` lines are out
the output ends with ` ..` and the suffixes of the open blocks.

One block printed with fill newlines breaks only where the next item does
not fit on the line. Printed with linear newlines, it breaks at every one
of them, since the block does not fit on one line:

```lisp
(defun print-fruit (kind)
  (let ((*print-pretty* t) (*print-right-margin* 30))
    (with-output-to-string (s)
      (pprint-logical-block (s '(apples pears plums cherries grapes lemons limes)
                               :prefix "(" :suffix ")")
        (loop (write (pprint-pop) :stream s)
              (pprint-exit-if-list-exhausted)
              (write-char #\space s)
              (pprint-newline kind s))))))
(print-fruit :fill)
; => "(APPLES PEARS PLUMS CHERRIES
;      GRAPES LEMONS LIMES)"
(print-fruit :linear)
; => "(APPLES
;      PEARS
;      PLUMS
;      CHERRIES
;      GRAPES
;      LEMONS
;      LIMES)"
```

A per-line prefix starts every line of the block:

```lisp
(let ((*print-pretty* t) (*print-right-margin* 20))
  (with-output-to-string (s)
    (pprint-logical-block (s '(a b c d e f g h i j k) :per-line-prefix ";; ")
      (loop (write (pprint-pop) :stream s)
            (pprint-exit-if-list-exhausted)
            (write-char #\space s)
            (pprint-newline :fill s)))))
; => ";; A B C D E F G H
;     ;; I J K"
```

`pprint-newline`, `pprint-indent` and `pprint-tab` do nothing with
`*print-pretty*` off or on a stream that is not a pretty stream.
`pprint-pop` writes `...` past `*print-length*`, and `. ` and the rest of
the list where it is not a list or is shared structure under
`*print-circle*`.

```lisp
(let ((*print-pretty* nil))
  (with-output-to-string (s)
    (write-string "a" s)
    (pprint-newline :mandatory s)
    (write-string "b" s)))                      ; => "ab"
(let ((*print-pretty* t) (*print-length* 2))
  (with-output-to-string (s)
    (pprint-logical-block (s '(1 2 3 4) :prefix "[" :suffix "]")
      (loop (write (pprint-pop) :stream s)
            (pprint-exit-if-list-exhausted)
            (write-char #\space s)))))          ; => "[1 2 ...]"
(let ((*print-pretty* t))
  (with-output-to-string (s)
    (pprint-logical-block (s '(1 2 . 3) :prefix "[" :suffix "]")
      (loop (write (pprint-pop) :stream s)
            (pprint-exit-if-list-exhausted)
            (write-char #\space s)))))          ; => "[1 2 . 3]"
```

An object whose type has an entry in `*print-pprint-dispatch*` is printed
by that entry's function, a symbol or number as well as a list. Of the
entries that match, the one with the highest priority is used, and a
second entry for a type replaces the first. `(copy-pprint-dispatch nil)`
is a table with none of the program's entries in it, and
`set-pprint-dispatch` changes the table it is given,
`*print-pprint-dispatch*` when it is given none.

```lisp
(let ((*print-pprint-dispatch* (copy-pprint-dispatch)))
  (set-pprint-dispatch 'float (lambda (s f) (format s "~,2F" f)))
  (let ((*print-pretty* t))
    (write-to-string '(21.456 18.0 3))))        ; => "(21.46 18.00 3)"
(let ((*print-pprint-dispatch* (copy-pprint-dispatch)))
  (set-pprint-dispatch '(cons (member celsius))
                       (lambda (s form) (format s "~A°C" (second form)))
                       1)
  (let ((*print-pretty* t))
    (write-to-string '(readings (celsius 21) (celsius 18)))))
; => "(READINGS 21°C 18°C)"
```

## Character names

A graphic character prints as `#\` and the character, a space included:
`#\a`, `#\ `. One that is not graphic prints as `#\` and its name:
`#\Newline`, `#\Rubout`. One that has no name of its own is spelled
`#\U+` and its code in hexadecimal, which `char-name` gives back and the
reader takes.

    (char-name (code-char 1))   ; => "U+0001"

`char-name` gives every other character its Unicode name, with spaces
written as underscores. `name-char` and the reader take the name in any
case. The CLHS names come first, so `Space` names U+0020, and U+1F5CF,
which Unicode names PAGE, goes by `U+1F5CF` because `Page` names the
form feed character.

```lisp
(char-name (code-char 955))                 ; => "GREEK_SMALL_LETTER_LAMDA"
(name-char "greek_small_letter_lamda")      ; => #\λ
(char-code #\GREEK_SMALL_LETTER_LAMDA)      ; => 955
(char-name (code-char #x4E00))              ; => "CJK_UNIFIED_IDEOGRAPH-4E00"
(char-name (code-char #xAC00))              ; => "HANGUL_SYLLABLE_GA"
```

```lisp
(mapcar #'prin1-to-string
        (list #\a #\Space #\Newline #\Rubout (code-char 1)))
; => ("#\\a" "#\\ " "#\\Newline" "#\\Rubout" "#\\U+0001")
(eql (read-from-string "#\\U+0001") (code-char 1))   ; => T
```

## Conditions

A condition prints as its report where nothing asked for output that
reads back, and as `#<TYPE>` where something did. `princ` and `~A` give
the report, `prin1` and `~S` the type.

```lisp
(let ((c (make-condition 'simple-error
                         :format-control "~D items missing"
                         :format-arguments '(3))))
  (list (princ-to-string c) (prin1-to-string c) (format nil "~A | ~S" c c)))
; => ("3 items missing" "#<SIMPLE-ERROR>" "3 items missing | #<SIMPLE-ERROR>")
```

## Standard syntax

`with-standard-io-syntax` binds every variable above, and `*package*` and
`*readtable*` with them, to what the standard says it holds. A form that
has to print the same whatever the program had set goes inside it.

    (with-standard-io-syntax (prin1-to-string 255))   ; => "255"

```lisp
(let ((*print-base* 16) (*print-case* :downcase))
  (list (prin1-to-string 255)
        (with-standard-io-syntax (prin1-to-string 255))
        (with-standard-io-syntax (prin1-to-string 'x))))
; => ("FF" "255" "X")
```
