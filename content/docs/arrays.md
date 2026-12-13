---
title: "Arrays"
slug: arrays
order: 15
description: "One heap object for every array: displacement, fill pointers, and adjustable arrays."
toc: true
---
One heap object covers every array, vectors included. It holds the rank,
the dimensions, the element type, an optional fill pointer, the adjustable
flag, and either its own storage or a displacement to another array.
Dimensions and storage are held indirectly, so `adjust-array` and
`vector-push-extend` can resize an array without moving the object other
values already point at.

```lisp
(let* ((counts (make-array 3 :adjustable t :fill-pointer 0))
       (before counts))
  (dotimes (i 10) (vector-push-extend i counts))
  (list (eq before counts) counts (array-dimension counts 0)))
; => (T #(0 1 2 3 4 5 6 7 8 9) 14)
(let ((grid (make-array '(2 2) :initial-contents '((1 2) (3 4)) :adjustable t)))
  (adjust-array grid '(3 3) :initial-element 0))
; => #2A((1 2 0) (3 4 0) (0 0 0))
```

Elements are stored one `Value` slot each whatever the element type. The
element type restricts what may be written and is what
`array-element-type` reports:

```lisp
(setf (aref (make-array 2 :element-type 'bit) 0) 2)   ; type error
(array-element-type (make-array 2 :element-type '(unsigned-byte 8)))
; => (unsigned-byte 8)
```

A `bit` array therefore behaves as a bit vector without packing eight bits
to the byte. Packing is a space optimization, not a semantic one, and it
is not done yet.

```lisp
(array-element-type (make-array 2 :element-type 'bit))   ; => BIT
(make-array 4 :element-type 'bit :initial-element 1)     ; => #*1111
```

## Strings are character vectors

A one-dimensional array of characters is a string, so `make-array` with
`:element-type 'character` returns one and it has the string
representation described in [Strings](/docs/strings) rather than a slot
per character:

```lisp
(stringp (make-array 3 :element-type 'character))     ; => T
(stringp (make-array '(2 2) :element-type 'character)) ; => NIL
```

Strings carry the same fill pointer and adjustable flag as any other
vector, so `vector-push-extend` works on them. They cannot be displaced;
`:displaced-to` with a character element type is an error.

```lisp
(let ((bin-label (make-array 0 :element-type 'character
                               :adjustable t :fill-pointer 0)))
  (dolist (c '(#\A #\- #\1 #\2)) (vector-push-extend c bin-label))
  (list bin-label (stringp bin-label) (length bin-label)))
; => ("A-12" T 4)
```

## Displacement

A displaced array has no storage of its own and indexes into its target at
an offset. The target may itself be displaced, and the chain is followed
to whichever array owns the storage, so a write through the outermost
array lands in the innermost one.

```lisp
(let* ((base (vector 1 2 3 4 5 6))
       (middle (make-array 4 :displaced-to base :displaced-index-offset 1))
       (inner (make-array 2 :displaced-to middle :displaced-index-offset 2)))
  (setf (aref inner 0) :x)
  (list base middle inner (multiple-value-list (array-displacement inner))))
; => (#(1 2 3 :X 5 6) #(2 3 :X 5) #(:X 5) (#(2 3 :X 5) 2))
```

`adjust-array` on a displaced array without a new `:displaced-to` detaches
it and gives it storage of its own.

```lisp
(let* ((base (vector 1 2 3 4))
       (view (make-array 2 :displaced-to base :adjustable t)))
  (adjust-array view 3)
  (setf (aref view 0) :changed)
  (list base view (multiple-value-list (array-displacement view))))
; => (#(1 2 3 4) #(:CHANGED 2 NIL) (NIL 0))
```

## Fill pointers

`length` stops at the fill pointer; `aref` and `row-major-aref` do not, and
reach the whole array. `vector-push` returns NIL rather than growing when
the array is full, while `vector-push-extend` extends it.

```lisp
(let ((shelf (make-array 5 :fill-pointer 2 :initial-contents '(a b c d e))))
  (list (length shelf) (aref shelf 4) (row-major-aref shelf 3) shelf))
; => (2 E D #(A B))
(let ((shelf (make-array 2 :fill-pointer 0)))
  (list (vector-push 'a shelf) (vector-push 'b shelf) (vector-push 'c shelf) shelf))
; => (0 1 NIL #(A B))
(let ((shelf (make-array 2 :fill-pointer 0 :adjustable t)))
  (vector-push 'a shelf)
  (vector-push 'b shelf)
  (list (vector-push-extend 'c shelf) shelf (array-dimension shelf 0)))
; => (2 #(A B C) 6)
```
