---
title: "Hash tables"
slug: hash-tables
order: 17
description: "Creating hash tables with the four standard tests, reading and writing entries, iterating over them, and what zisp does with size, rehash, printing and sxhash."
toc: true
---
A hash table in zisp is one heap object holding an array of entries in
the order they were added and a map from each key's hash to the entries
that share it. The table's `:test` picks both the equality predicate and
the hash function that goes with it.

## Creating a table

`make-hash-table` accepts `:test`, `:size`, `:rehash-size` and
`:rehash-threshold`. The default test is `eql`.

```lisp
(defvar *stock* (make-hash-table))
(hash-table-p *stock*)                  ; => T
(hash-table-test *stock*)               ; => EQL
(hash-table-count *stock*)              ; => 0
(type-of *stock*)                       ; => HASH-TABLE
(class-of *stock*)                      ; => #<BUILT-IN-CLASS HASH-TABLE>
```

`:test` takes one of the four standard tests, named by a symbol or given
as the function. Any other test signals a `type-error`:

```lisp
(hash-table-test (make-hash-table :test 'equal))     ; => EQUAL
(hash-table-test (make-hash-table :test #'equalp))   ; => EQUALP
(make-hash-table :test 'string=)
; type-error: STRING= is not of type (MEMBER EQ EQL EQUAL EQUALP).
```

A keyword `make-hash-table` does not know, or a keyword with no value,
signals a `program-error`. zisp has no weak hash tables, so `:weakness`
is one of those keywords. The collector's weak references are
`ext:make-weak-pointer` objects, described in [GC](/docs/gc).

```lisp
(make-hash-table :weakness :key)   ; program-error
(make-hash-table :test)            ; program-error
```

## Reading and writing entries

`gethash` returns two values: the value, and `T` when the key is present
or `NIL` when it is not. The second value tells a stored `NIL` apart from
a missing key. The optional third argument is the default returned for a
missing key.

```lisp
(setf (gethash 'bolts *stock*) 120)   ; => 120
(setf (gethash 'nuts *stock*) 0)      ; => 0
(gethash 'bolts *stock*)              ; => 120, T
(gethash 'washers *stock*)            ; => NIL, NIL
(gethash 'washers *stock* 0)          ; => 0, NIL

(let ((flags (make-hash-table)))
  (setf (gethash 'enabled flags) nil)
  (multiple-value-list (gethash 'enabled flags)))
; => (NIL T)
```

`gethash` is a place, so `incf`, `push` and `rotatef` work on it. With a
default, `incf` counts from that default the first time a key is seen:

```lisp
(incf (gethash 'washers *stock* 0) 50)   ; => 50
(hash-table-count *stock*)               ; => 3

(let ((words (make-hash-table)))
  (loop for word in '(read write read seek read write)
        do (incf (gethash word words 0)))
  (loop for word being the hash-keys of words using (hash-value n)
        collect (list word n)))
; => ((READ 3) (WRITE 2) (SEEK 1))

(let ((log (make-hash-table)))
  (push "disk full" (gethash 'errors log))
  (push "fan stopped" (gethash 'errors log))
  (gethash 'errors log))
; => ("fan stopped" "disk full"), T
```

`remhash` returns `T` when it removed an entry and `NIL` when the key was
not there. `clrhash` empties the table and returns it.

```lisp
(remhash 'nuts *stock*)       ; => T
(remhash 'nuts *stock*)       ; => NIL
(hash-table-count *stock*)    ; => 2
(clrhash *stock*)
(hash-table-count *stock*)    ; => 0
```

Passing something other than a hash table signals a `type-error`, and a
wrong argument count signals a `program-error`:

```lisp
(gethash 'a 'not-a-table)
; type-error: NOT-A-TABLE is not of type HASH-TABLE.
(remhash 'a 5)
; type-error: 5 is not of type HASH-TABLE.
(gethash 'a (make-hash-table) 1 2)   ; program-error
```

## The four tests

`eq` compares identity, so two strings with the same characters are
different keys. Characters and fixnums are immediate values in zisp (see
[Tagging](/docs/tagging)), so `eq` finds them.

```lisp
(let ((h (make-hash-table :test 'eq)))
  (setf (gethash "a" h) 1)
  (gethash "a" h))
; => NIL, NIL
(let ((h (make-hash-table :test 'eq)))
  (setf (gethash #\a h) :c)
  (gethash #\a h))
; => :C, T
```

`eql` adds numbers and characters compared by value and type, bignums
included:

```lisp
(let ((h (make-hash-table)))
  (setf (gethash (expt 2 100) h) :big)
  (gethash (expt 2 100) h))
; => :BIG, T
(let ((h (make-hash-table)))
  (setf (gethash "a" h) 1)
  (gethash (copy-seq "a") h))
; => NIL, NIL
```

`equal` descends into conses and compares strings and pathnames by
content, case sensitive. It does not treat `1` and `1.0` as the same key.

```lisp
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash "a" h) 1)
  (list (gethash (copy-seq "a") h) (gethash "A" h)))
; => (1 NIL)
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash '(rack 1) h) :v)
  (gethash (list 'rack 1) h))
; => :V, T
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash #p"/tmp/a.txt" h) 1)
  (gethash #p"/tmp/a.txt" h))
; => 1, T
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash 1 h) :int)
  (list (gethash 1.0 h) (gethash 1 h)))
; => (NIL :INT)
```

### equalp keys

`equalp` ignores character case, compares numbers with `=`, and descends
into vectors and structures:

```lisp
(let ((h (make-hash-table :test 'equalp)))
  (setf (gethash "a" h) 1)
  (gethash "A" h))
; => 1, T
(let ((h (make-hash-table :test 'equalp)))
  (setf (gethash 1 h) :one)
  (gethash 1.0 h))
; => :ONE, T
(let ((h (make-hash-table :test 'equalp)))
  (setf (gethash #(1 2) h) :v)
  (gethash (vector 1 2) h))
; => :V, T
(let ((h (make-hash-table :test 'equalp)))
  (setf (gethash '("Bolts" 10) h) :row)
  (gethash '("BOLTS" 10.0) h))
; => :ROW, T
```

Two structure instances with `equalp` slots are the same `equalp` key.
Under `equal` they are compared by identity:

```lisp
(defstruct part name qty)
(let ((h (make-hash-table :test 'equalp)))
  (setf (gethash (make-part :name "bolt" :qty 1) h) :x)
  (gethash (make-part :name "BOLT" :qty 1) h))
; => :X, T
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash (make-part :name "bolt" :qty 1) h) :x)
  (gethash (make-part :name "bolt" :qty 1) h))
; => NIL, NIL
```

## Iterating

`maphash` calls a function with each key and value. The function may
change the value of the current entry or remove it:

```lisp
(let ((h (make-hash-table)) (out nil))
  (setf (gethash 'a h) 1 (gethash 'b h) 2 (gethash 'c h) 3)
  (maphash (lambda (k v) (push (cons k v) out)) h)
  (nreverse out))
; => ((A . 1) (B . 2) (C . 3))

(let ((h (make-hash-table)))
  (setf (gethash 'a h) 1 (gethash 'b h) 2)
  (maphash (lambda (k v) (setf (gethash k h) (* v 10))) h)
  (list (gethash 'a h) (gethash 'b h)))
; => (10 20)

(let ((h (make-hash-table)))
  (setf (gethash 'a h) 1 (gethash 'b h) 2)
  (maphash (lambda (k v) (declare (ignore v)) (remhash k h)) h)
  (hash-table-count h))
; => 0
```

`with-hash-table-iterator` defines a local macro that returns three
values per call, and a single `NIL` once the entries run out:

```lisp
(let ((h (make-hash-table)) (out nil))
  (setf (gethash 'a h) 1 (gethash 'b h) 2)
  (with-hash-table-iterator (next h)
    (loop (multiple-value-bind (more k v) (next)
            (unless more (return))
            (push (list k v) out))))
  (nreverse out))
; => ((A 1) (B 2))

(with-hash-table-iterator (next (make-hash-table))
  (multiple-value-list (next)))
; => (NIL)
```

### loop over hash keys and values

`loop` iterates with `being the hash-keys of` or `being the hash-values
of`, and `using` binds the other half of each entry. `each` and `in` are
accepted in place of `the` and `of`. [LOOP](/docs/loop) covers the rest
of the clause.

```lisp
(let ((cores (make-hash-table :test 'equal)))
  (loop for (k v) on '("db1" 4 "web1" 2 "web2" 16) by #'cddr
        do (setf (gethash k cores) v))
  (list (loop for k being the hash-keys of cores collect k)
        (loop for v being the hash-values of cores sum v)
        (loop for k being each hash-key in cores using (hash-value v)
              when (> v 3) collect k)))
; => (("db1" "web1" "web2") 22 ("db1" "web2"))
```

### Iteration order

The entries live in an array in the order they were added, and every
form above walks that array. zisp iterates in insertion order. A key
removed and added again goes to the end. The standard leaves the order
unspecified, so portable code does not rely on it.

```lisp
(let ((h (make-hash-table)))
  (dolist (k '(c a b)) (setf (gethash k h) t))
  (remhash 'a h)
  (setf (gethash 'a h) t)
  (loop for k being the hash-keys of h collect k))
; => (C B A)
```

## Size and rehash parameters

The table grows as entries are added whatever `:size` says. zisp stores
`:size`, `:rehash-size` and `:rehash-threshold` as given and reports
them back. `:size` must be a non-negative fixnum and the other two must
be numbers, or `make-hash-table` signals a `type-error`.
`hash-table-size` reports the larger of the requested size and the
current count.

```lisp
(let ((h (make-hash-table)))
  (list (hash-table-size h)
        (hash-table-rehash-size h)
        (hash-table-rehash-threshold h)))
; => (16 1.5 1.0)

(let ((h (make-hash-table :size 1000 :rehash-size 2.0 :rehash-threshold 0.5)))
  (list (hash-table-size h)
        (hash-table-rehash-size h)
        (hash-table-rehash-threshold h)))
; => (1000 2.0 0.5)

(let ((h (make-hash-table)))
  (dotimes (i 100) (setf (gethash i h) i))
  (list (hash-table-count h) (hash-table-size h)))
; => (100 100)

(make-hash-table :size -1)
; type-error: -1 is not of type (INTEGER 0 *).
```

## Printing

A hash table prints as an unreadable object naming its test, its count
and its address. The address differs from run to run. zisp has no
readable syntax for hash tables:

```lisp
(let ((h (make-hash-table :test 'equal)))
  (setf (gethash "k" h) 1)
  (prin1-to-string h))
; => "#<HASH-TABLE :TEST EQUAL :COUNT 1 {76514A8538}>"
```

## Comparing tables

`equal` compares tables by identity. `equalp` compares two tables with
the same test and count entry by entry, looking keys up with the
table's own test, so an `equal` table with key `"k"` and one with key
`"K"` are not `equalp`:

```lisp
(let ((a (make-hash-table)) (b (make-hash-table)))
  (setf (gethash 'k a) 1 (gethash 'k b) 1)
  (list (equal a b) (equalp a b)))
; => (NIL T)

(let ((a (make-hash-table :test 'equal)) (b (make-hash-table :test 'equal)))
  (setf (gethash "k" a) 1 (gethash "K" b) 1)
  (equalp a b))
; => NIL
```

## sxhash

`sxhash` returns a non-negative fixnum. Objects that are `equal` hash to
the same value, so it serves as the hash for an `equal` table:

```lisp
(sxhash 42)                                    ; => 336
(= (sxhash "abc") (sxhash (copy-seq "abc")))   ; => T
(= (sxhash '(1 2)) (sxhash (list 1 2)))        ; => T
(= (sxhash "abc") (sxhash "ABC"))              ; => NIL
(typep (sxhash 'bolts) 'fixnum)                ; => T
```
