---
title: "Strings"
slug: strings
order: 16
description: "Strings as character vectors: character range, case conversion, fill pointers, symbol names, and bytes at the boundary."
toc: true
---
A string is a contiguous block of characters, one character per byte. The
`HeapString` header stores the character count and the characters follow
inline, so `length`, `char`, `aref` and `(setf char)` are all constant time
and mutate in place.

```lisp
(let ((label (copy-seq "bolts")))
  (setf (char label 0) #\B)
  label)                       ; => "Bolts"
(let ((label (copy-seq "abc")))
  (setf (char label 1) #\本)
  label)                       ; => "a本c"
```

## Character range

A string element holds one codepoint, so any character fits and indexing
is constant time:

```lisp
(length "héllo")   ; => 5
(char "日本語" 1)   ; => #\本
```

## Case conversion

`char-upcase` and `char-downcase` are the one-to-one mappings CLHS
defines, covering the Latin, Greek and Cyrillic blocks. `string-upcase`
and its relatives are built on them, as the standard requires, so a
character with no single-character uppercase is left alone:

```lisp
(string-upcase "straße")   ; => "STRAßE"
```

`unicode-upcase`, `unicode-downcase` and `unicode-capitalize` apply the
full mappings instead, where one character can produce several and
context can matter:

```lisp
(unicode-upcase "straße")     ; => "STRASSE"
(unicode-upcase "ﬃ")          ; => "FFI"
(unicode-downcase "ΟΔΟΣ")     ; => "οδος", with a final sigma
```

These cannot replace the standard functions, because CLHS defines those
in terms of `char-upcase`, which cannot expand.

Each of these maps one character to one character:

```lisp
(list (char-upcase #\é) (char-upcase #\ω) (char-upcase #\ж) (char-downcase #\Ω))
; => (#\É #\Ω #\Ж #\ω)
(string-capitalize "warehouse a-12 RESTOCK")   ; => "Warehouse A-12 Restock"
```

## Fill pointers

A string carries the same optional fill pointer and adjustable flag as any
other vector, so `make-array` with `:element-type 'character` returns a
string and `vector-push-extend` works on it. Storage is held indirectly for
that reason: growing a string must not move the object other values already
point at. See [Arrays](/docs/arrays).

```lisp
(let* ((part-name (make-array 0 :element-type 'character
                                :adjustable t :fill-pointer 0))
       (before part-name))
  (loop for c across "washers" do (vector-push-extend c part-name))
  (list (eq before part-name) part-name))
; => (T "washers")
(let ((code (make-array 8 :element-type 'character
                          :initial-element #\- :fill-pointer 3)))
  (list code (length code) (char code 5)))
; => ("---" 3 #\-)
```

## Case conversion

`char-upcase` and `char-downcase` map the full Latin-1 range, so `#\ÿ`
uppercases to `#\Ÿ` at U+0178. A string element has only a byte, so
`string-upcase` leaves that one character alone rather than storing a code
it cannot hold. Every other Latin-1 letter maps within the byte range and
converts normally.

## Symbol names

`symbol-name` makes a symbol's name string the first time it is asked
for and returns that same string on every later call. `string` of a
symbol returns it too. CLHS leaves the consequences undefined when that
string is modified, so copy it before changing it.

```lisp
(eq (symbol-name 'car) (symbol-name 'car))   ; => T
(eq (string 'car) (symbol-name 'car))        ; => T
(string-downcase (symbol-name 'car))         ; => "car", a new string
```

## Bytes at the boundary

Source text, filesystem paths and symbol names are bytes, so a string is
decoded from UTF-8 on the way in and encoded back on the way out. The
conversion happens at those boundaries only; everything in between works
in codepoints.

Written to a file, `"café 日本"` takes 12 bytes. Read back, it is 7
characters again:

```lisp
(with-open-file (out "utf8.txt" :direction :output :if-exists :supersede)
  (write-string "café 日本" out))
(with-open-file (in "utf8.txt" :element-type '(unsigned-byte 8))
  (file-length in))                                   ; => 12
(with-open-file (in "utf8.txt")
  (let ((line (read-line in)))
    (list line (length line))))                       ; => ("café 日本" 7)
(length (symbol-name (intern "Größe")))               ; => 5
(namestring (make-pathname :name "größe" :type "txt")) ; => "größe.txt"
```

One codepoint per element costs four bytes a character where UTF-8 would
often use one. That is the price of constant-time `char` and `(setf char)`
at any character width, which the alternative cannot give without an index
or a rescan.
