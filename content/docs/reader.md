---
title: "The reader"
slug: reader
order: 10
description: "One reader for read, load and compile-file: readtables, reader macros written in Lisp, the reader variables, and the choices the standard leaves open."
toc: true
---
`read`, `read-preserving-whitespace`, `read-from-string`,
`read-delimited-list`, `load` and `compile-file` all read through one
reader. It takes the text one character at a time and does what the
current readtable says that character means, following CLHS 2.2:
whitespace is skipped, a macro character calls its function, and anything
else starts a token. A token is a number when it has number syntax in
`*read-base*`, and a symbol otherwise.

    (let ((*read-base* 16)) (read-from-string "ff"))   ; => 255, 2

## Readtables

`*readtable*` holds the readtable in effect, and `copy-readtable`,
`readtable-case`, `set-syntax-from-char`, `set-macro-character`,
`get-macro-character`, `make-dispatch-macro-character`,
`set-dispatch-macro-character` and `get-dispatch-macro-character` work on
one as the standard describes. A readtable argument of NIL names the
standard readtable where the standard allows it.

`:invert` inverts the case of a token only when its unescaped letters
are all one case, so `Foo` reads as the symbol named `Foo`.

```lisp
(let ((*readtable* (copy-readtable nil)))
  (setf (readtable-case *readtable*) :invert)
  (mapcar #'symbol-name
          (list (read-from-string "foo")
                (read-from-string "FOO")
                (read-from-string "Foo"))))
; => ("FOO" "foo" "Foo")
```

The function `get-macro-character` returns for a standard macro
character, `(`, `'` or `#` among them, reads from the stream it is called
with the way the reader would have.

The function for `(` is called once the reader has taken the open
parenthesis, so it reads the rest of the list:

```lisp
(with-input-from-string (s "(a b) c")
  (read-char s)
  (list (funcall (get-macro-character #\() s #\() (read s)))
; => ((A B) C)
```

## Macro functions written in Lisp

A function given to `set-macro-character` is called with the stream
being read and the character, and one given to
`set-dispatch-macro-character` with the stream, the sub-character and the
numeric argument or NIL. The reader carries on from wherever the function
leaves the stream. A function that returns no values reads nothing, the
way a comment does.

    (set-macro-character #\! (lambda (stream char)
                               (declare (ignore char))
                               (list 'not (read stream t nil t))))
    (read-from-string "!x")   ; => (NOT X), 2

A dispatch macro function receives the digits between `#` and the
sub-character as its numeric argument:

```lisp
(set-dispatch-macro-character #\# #\?
  (lambda (stream sub-char count)
    (declare (ignore sub-char))
    (list :count count (read stream t nil t))))
(read-from-string "#3?items")   ; => (:COUNT 3 ITEMS), 8
```

A macro function that returns no values reads nothing, so the reader
goes on to the next object:

```lisp
(set-macro-character #\% (lambda (stream char)
                           (declare (ignore char))
                           (read-line stream)
                           (values)))
(read-from-string "% skipped line
kept")   ; => KEPT, 19
```

`load` and `read-from-string` read text that no stream holds, so a macro
function they call is given a string stream over that text.

## The reader variables

`*read-base*`, `*read-eval*`, `*read-suppress*` and
`*read-default-float-format*` hold their standard values. A float with no
exponent marker, or with `e`, reads as the type
`*read-default-float-format*` names. `load` and `compile-file` look at it
again before each top-level form, so a form that sets it at compile time
changes how the forms after it read.

```lisp
(let ((*read-default-float-format* 'double-float))
  (list (read-from-string "1.5")
        (type-of (read-from-string "1.5"))
        (read-from-string "1.5f0")))
; => (1.5d0 DOUBLE-FLOAT 1.5)
```

A file loaded with `zisp --load` that sets the variable in its second
form reads its third form with the new value:

```lisp
(print (type-of 2.5))
(setf *read-default-float-format* 'double-float)
(print (type-of 2.5))
;; prints: SINGLE-FLOAT
;; prints: DOUBLE-FLOAT
```

With `*read-suppress*` on, every token reads as NIL and so does every
object a standard macro character reads, which is how the branch `#+`
leaves out can name a package this image does not have.

```lisp
(let ((*read-suppress* t))
  (read-from-string "(nosuchpkg:thing 1 2)"))      ; => NIL, 21
(read-from-string "(#+nosuchfeature nosuchpkg:thing kept)")
; => (KEPT), 38
```

## Where the standard leaves a choice

- The text is UTF-8. A byte that does not start a well-formed sequence
  reads as the Latin-1 character it encodes.
- `,.` reads as `,@`.
- `#S(name slot value ...)` makes the structure with NAME's keyword
  constructor. Each slot is named by a string designator, so `:a`, `a`
  and `"A"` all name the slot `a`.
- A feature expression is read with `*package*` as `KEYWORD`, and a
  symbol in it is true when it is `eq` to a member of `*features*`.
- A package prefix naming no package, a single colon before a symbol that
  is not external, and a float too large for its format are each a
  `reader-error`.

```lisp
(equal (read-from-string "`(a ,.b)")
       (read-from-string "`(a ,@b)"))             ; => T

(defstruct reading a b)
(read-from-string "#S(reading :a 1 \"B\" 2)")    ; => #S(READING :A 1 :B 2), 22
(read-from-string "#S(reading a 3 b 4)")          ; => #S(READING :A 3 :B 4), 19

(read-from-string "(#+zisp native #-zisp portable)")
; => (NATIVE), 31

(handler-case (read-from-string "nosuchpkg:thing")
  (reader-error (c) (type-of c)))                 ; => READER-ERROR
(handler-case (read-from-string "cl:%structure-p")
  (reader-error (c) (type-of c)))                 ; => READER-ERROR
(handler-case (read-from-string "1d999")
  (reader-error (c) (type-of c)))                 ; => READER-ERROR
```
