---
title: "Sequences"
slug: sequences
order: 14
description: "Lists, vectors and strings as sequences, the generic sequence functions and their keyword arguments, destructive and non-destructive variants, and the list operations."
toc: true
---
A sequence in zisp is a list, a one-dimensional vector,
or a string. The generic functions (`find`, `remove`, `sort`, `map` and
the rest) are native functions in `src/builtins/sequences.zig`. Each one
reads its sequence argument into a buffer of elements, works on the
buffer, and builds or stores the result back, so the same code handles
all three kinds.

## Lists, vectors and strings

```lisp
(list (length '(1 2 3)) (length #(1 2)) (length "abcd"))   ; => (3 2 4)
(typep "abc" 'sequence)                ; => T
(typep #(1) 'sequence)                 ; => T
(typep 5 'sequence)                    ; => NIL
(subtypep 'list 'sequence)             ; => T, T
(elt '(a b c) 1)                       ; => B
(subseq "inventory" 2 5)               ; => "ven"
(subseq '(1 2 3 4) 1)                  ; => (2 3 4)
(reverse "stock")                      ; => "kcots"
(copy-seq #(1 2))                      ; => #(1 2)
```

A string's elements are characters, and a result of the same kind as the
input comes back as a string:

```lisp
(find #\b "abc")                          ; => #\b
(remove-if-not #'alpha-char-p "a1b2c3")   ; => "abc"
(substitute #\_ #\Space "bin label one")  ; => "bin_label_one"
(sort "zebra" #'char<)                    ; => "aberz"
```

A vector with a fill pointer is a sequence of its active elements only:

```lisp
(let ((v (make-array 5 :fill-pointer 2 :initial-contents '(a b c d e))))
  (list (length v) (find 'c v) (reverse v)))
; => (2 NIL #(B A))
```

`make-sequence` and `coerce` convert between the kinds:

```lisp
(make-sequence 'list 3 :initial-element 0)      ; => (0 0 0)
(make-sequence 'string 2 :initial-element #\x)  ; => "xx"
(coerce '(#\a #\b) 'string)                     ; => "ab"
(coerce "ab" 'list)                             ; => (#\a #\b)
(coerce #(1 2) 'list)                           ; => (1 2)
(make-sequence '(vector t 3) 2)
; type-error: #(NIL NIL) is not of type (VECTOR T 3).
```

[Arrays](/docs/arrays) and [Strings](/docs/strings) cover how vectors
and strings are stored.

### Errors

Something that is not a sequence signals a `type-error` naming the
value. A dotted list signals at its dotted end. An index or bound out of
range also signals a `type-error`, naming the value and the range it has
to be in:

```lisp
(find 1 5)
; type-error: 5 is not of type SEQUENCE.
(length '(1 2 . 3))
; type-error: 3 is not of type LIST.
(elt "abc" 5)
; type-error: 5 is not of type (INTEGER 0 (3)).
(elt '(a b c) -1)
; type-error: -1 is not of type (INTEGER 0 (3)).
(subseq "abc" 1 10)
; type-error: 10 is not of type (INTEGER 0 3).
(subseq #(1 2 3) 2 1)
; type-error: 2 is not of type (INTEGER 0 1).
(find 3 '(1 2 3) :start 5)
; type-error: 5 is not of type (INTEGER 0 3).
```

## The generic functions

### find, position and count

```lisp
(find 3 '(1 2 3 4))                       ; => 3
(find-if #'evenp '(1 3 4 6))              ; => 4
(find-if-not #'evenp #(2 4 5))            ; => 5
(position #\r "warehouse")                ; => 2
(position-if #'upper-case-p "invOice")    ; => 3
(count #\s "sensors")                     ; => 3
(count-if #'zerop '(0 1 0 2))             ; => 2
```

### remove and substitute

```lisp
(remove 3 '(1 3 2 3 4))                   ; => (1 2 4)
(remove-if #'oddp #(1 2 3 4 5))           ; => #(2 4)
(remove-duplicates '(a b a c b))          ; => (A C B)
(remove-duplicates '(a b a c b) :from-end t)   ; => (A B C)
(substitute 0 nil '(1 nil 2 nil))         ; => (1 0 2 0)
(substitute-if :neg #'minusp '(1 -2 3 -4) :count 1)   ; => (1 :NEG 3 -4)
```

### reduce

`reduce` with no elements and no `:initial-value` calls the function
with no arguments. `+` returns 0. `max` requires an argument, so zisp
signals a `program-error`:

```lisp
(reduce #'+ '(1 2 3 4))                         ; => 10
(reduce #'list '(1 2 3 4) :from-end t)          ; => (1 (2 (3 4)))
(reduce #'list '(1 2 3) :initial-value 0)       ; => (((0 1) 2) 3)
(reduce #'+ '((a . 1) (b . 2)) :key #'cdr)      ; => 3
(reduce #'+ #(1 2 3 4 5) :start 1 :end 3)       ; => 5
(reduce #'+ '())                                ; => 0
(reduce #'max '())                              ; program-error
```

### map and map-into

The result type of `map` may be `list`, `vector`, `string`, a sized
vector type, or `nil` for no result. Mapping stops at the shortest
sequence.

```lisp
(map 'list #'+ '(1 2 3) #(10 20 30))      ; => (11 22 33)
(map 'vector #'char-upcase "abc")         ; => #(#\A #\B #\C)
(map 'string #'char-upcase '(#\a #\b))    ; => "AB"
(map '(vector t 2) #'identity '(1 2))     ; => #(1 2)
(map 'list #'cons '(1 2 3) '(a b))        ; => ((1 . A) (2 . B))
(map nil #'print '(1 2))                  ; => NIL
(map-into (make-list 3) #'* '(1 2 3) '(4 5 6))   ; => (4 10 18)
```

`every`, `some`, `notany` and `notevery` take several sequences the same
way:

```lisp
(every #'plusp '(1 2 3))         ; => T
(some #'minusp '(1 -2 3))        ; => T
(notany #'zerop #(1 2))          ; => T
(notevery #'evenp '(2 3))        ; => T
(every #'< '(1 2) '(2 3 0))      ; => T
```

### sort and stable-sort

`sort` and `stable-sort` run the same merge sort, so both are stable in
zisp. The standard only requires `stable-sort` to be.

```lisp
(sort (list 3 1 2) #'<)                              ; => (1 2 3)
(sort (vector "pear" "apple" "fig") #'string<)       ; => #("apple" "fig" "pear")
(sort (list "Bolts" "nuts" "Anchors") #'string-lessp)
; => ("Anchors" "Bolts" "nuts")
(sort (list '(b 2) '(a 2) '(c 1)) #'< :key #'second)
; => ((C 1) (B 2) (A 2))
(stable-sort (list '(b 2) '(a 2) '(c 1)) #'< :key #'second)
; => ((C 1) (B 2) (A 2))
(stable-sort (vector 5 3 5 1) #'<)                   ; => #(1 3 5 5)
```

### search and mismatch

`search` returns the index in the second sequence where the first one
starts. `mismatch` returns the first index where two sequences differ,
or `NIL` when they match.

```lisp
(search "ware" "warehouse")                  ; => 0
(search '(2 3) '(1 2 3 4))                   ; => 1
(search "AB" "xxab" :test #'char-equal)      ; => 2
(search "ab" "xxabyyab" :from-end t)         ; => 6
(search "x" "abc")                           ; => NIL
(mismatch "warehouse" "warehome")            ; => 6
(mismatch '(1 2 3) '(1 2 3))                 ; => NIL
(mismatch "abc" "xbc" :from-end t)           ; => 1
```

### merge and concatenate

`merge` combines two sorted sequences into one of the given type.
`concatenate` takes any mix of sequence kinds:

```lisp
(merge 'list (list 1 3 5) (list 2 4 6) #'<)   ; => (1 2 3 4 5 6)
(merge 'vector #(1 4) #(2 3) #'<)             ; => #(1 2 3 4)
(concatenate 'string "bin-" "A" "12")         ; => "bin-A12"
(concatenate 'list '(1 2) #(3 4) "ab")        ; => (1 2 3 4 #\a #\b)
(concatenate 'vector '(1) '(2))               ; => #(1 2)
(concatenate 'integer '(1))
; type-error: INTEGER is not of type SEQUENCE.
```

### fill and replace

```lisp
(fill (list 1 2 3 4) 0 :start 1 :end 3)        ; => (1 0 0 4)
(replace (list 1 2 3 4 5) '(a b) :start1 2)    ; => (1 2 A B 5)
```

## Keyword arguments

`:key` is applied to each element before the test. `:test` replaces
`eql`, and `:test-not` keeps the elements the predicate rejects.

```lisp
(find "b" '("a" "b"))                          ; => NIL
(find "b" '("a" "b") :test #'string=)          ; => "b"
(find 2 '((a 1) (b 2)) :key #'second)          ; => (B 2)
(remove 'b '((a 1) (b 2)) :key #'car)          ; => ((A 1))
(remove-duplicates '("a" "A" "b") :test #'string-equal)   ; => ("A" "b")
(position 2 '(1 2 3) :test-not #'eql)          ; => 0
```

Passing both `:test` and `:test-not` signals a `program-error`:

```lisp
(remove 1 '(1 2) :test #'= :test-not #'=)      ; program-error
```

`:start` and `:end` bound the part of the sequence the function looks
at. Positions are still counted from the start of the whole sequence.

```lisp
(position 3 '(1 3 5 3) :start 2)               ; => 3
(position #\a "banana" :start 2 :end 4)        ; => 3
(count 1 '(1 1 1) :start 1 :end 2)             ; => 1
(find 3 '(1 2 3) :end 1)                       ; => NIL
```

`:from-end` searches from the right. With `:count`, it picks which
matches are removed or replaced:

```lisp
(find-if #'evenp '(1 3 4 6) :from-end t)               ; => 6
(position 3 '(1 3 5 3) :from-end t)                    ; => 3
(remove 3 '(1 3 2 3 4) :count 1)                       ; => (1 2 3 4)
(remove 3 '(1 3 2 3 4) :count 1 :from-end t)           ; => (1 3 2 4)
(remove-if #'evenp '(1 2 3 4) :count 1 :from-end t)    ; => (1 2 3)
(substitute 9 1 '(1 2 1 3 1) :count 2 :from-end t)     ; => (1 2 9 3 9)
```

## Destructive and non-destructive functions

`remove`, `substitute`, `reverse` and `append` return a new sequence
and leave the argument alone. zisp returns a fresh copy even when
nothing was removed:

```lisp
(let* ((orig (list 1 2 3 2))
       (new (remove 2 orig)))
  (list orig new))
; => ((1 2 3 2) (1 3))
(let* ((orig (list 1 2 3)))
  (eq orig (remove 9 orig)))
; => NIL
(let* ((a (list 1 2))
       (c (append a '(3))))
  (list (eq a c) a c))
; => (NIL (1 2) (1 2 3))
```

The destructive variants are allowed to reuse the argument, and the
caller uses the return value. In zisp, `delete`, `delete-if` and
`delete-if-not` take the deleted conses out of a list they are given and
return it from its first kept cons, so the original list's first cons
holds what is left after it. Given a vector or string, they return a new
one and leave the argument as it was. `nreverse` turns a list's own
conses around, so the list's first cons ends up last. `sort` and
`stable-sort` build a new list when given a list and leave the original
list as it was. Given a vector or string, all three store the result
into the argument and return it.

```lisp
(let* ((orig (list 1 2 3 2))
       (new (delete 2 orig)))
  (list new orig))
; => ((1 3) (1 3))
(let* ((orig (list 2 1 2 3))
       (new (delete 2 orig)))
  (list new orig))
; => ((1 3) (2 1 3))
(let ((v (vector 1 2 3)))
  (list (delete 1 v) v))
; => (#(2 3) #(1 2 3))
(let ((l (list 1 2 3)))
  (list (nreverse l) l))
; => ((3 2 1) (1))
(let ((v (vector 3 1 2)))
  (sort v #'<)
  v)
; => #(1 2 3)
(let ((l (list 3 1 2)))
  (setq l (sort l #'<))
  l)
; => (1 2 3)
```

Portable code does not rely on either behavior: it keeps the return
value and does not use the argument afterward.

`nconc`, `nsubstitute` and `nstring-upcase` modify the argument:

```lisp
(let* ((a (list 1 2))
       (c (nconc a (list 3))))
  (list (eq a c) a))
; => (T (1 2 3))
(nsubstitute 'x 'a (list 'a 'b 'a))   ; => (X B X)
(let* ((s (copy-seq "abc"))
       (r (nstring-upcase s)))
  (list (eq s r) s))
; => (T "ABC")
```

## List operations

### Association lists and property lists

```lisp
(assoc 'nuts '((bolts . 120) (nuts . 0)))                    ; => (NUTS . 0)
(assoc "nuts" '(("bolts" . 120) ("nuts" . 0)) :test #'string=)   ; => ("nuts" . 0)
(rassoc 0 '((bolts . 120) (nuts . 0)))                       ; => (NUTS . 0)
(assoc-if #'stringp '((1 . a) ("x" . b)))                    ; => ("x" . B)
(acons 'washers 50 '((bolts . 120)))     ; => ((WASHERS . 50) (BOLTS . 120))
(pairlis '(a b) '(1 2))                  ; => ((B . 2) (A . 1))
(getf '(:host "db1" :port 5432) :port)   ; => 5432
```

### member and the set functions

The set functions treat lists as sets. The order of their results is
not specified by the standard, and zisp's is shown here as it runs:

```lisp
(member 3 '(1 3 5))                      ; => (3 5)
(member "b" '("a" "b") :test #'equal)    ; => ("b")
(member-if #'zerop '(4 0 2))             ; => (0 2)
(adjoin 'a '(a b))                       ; => (A B)
(adjoin 'c '(a b))                       ; => (C A B)
(union '(a b c) '(b d))                  ; => (C A B D)
(intersection '(a b c) '(b c d))         ; => (C B)
(set-difference '(a b c) '(b))           ; => (C A)
(set-exclusive-or '(a b) '(b c))         ; => (C A)
(subsetp '(a b) '(c b a))                ; => T
(union '("a") '("A") :test #'string-equal)   ; => ("A")
```

### The mapcar family

`mapcar` and `mapcan` work on elements, `maplist` and `mapcon` on
tails. `mapc` and `mapl` run for effect and return their first list.
`mapcan` and `mapcon` join the results with `nconc`.

```lisp
(mapcar #'+ '(1 2 3) '(10 20))                            ; => (11 22)
(mapcar #'car '((a 1) (b 2)))                             ; => (A B)
(maplist #'identity '(1 2 3))                             ; => ((1 2 3) (2 3) (3))
(mapcan (lambda (x) (if (evenp x) (list x))) '(1 2 3 4))  ; => (2 4)
(mapcon (lambda (tail) (list (length tail))) '(a b c))    ; => (3 2 1)
(mapc #'print '(1 2))                                     ; => (1 2)
```

### Other list functions

```lisp
(last '(1 2 3) 2)                          ; => (2 3)
(butlast '(1 2 3))                         ; => (1 2)
(nthcdr 2 '(a b c d))                      ; => (C D)
(list-length '(1 2 3))                     ; => 3
(let ((l (list 1 2)))
  (setf (cdr (last l)) l)
  (list-length l))                         ; => NIL
(copy-tree '((1 2) (3)))                   ; => ((1 2) (3))
(subst 'x 'a '(a (b a)))                   ; => (X (B X))
(sublis '((a . 1) (b . 2)) '(a (b c)))     ; => (1 (2 C))
(tree-equal '(1 (2)) '(1 (2)))             ; => T
```

`list-length` returns `NIL` for a circular list instead of looping.
