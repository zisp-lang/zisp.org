---
title: "Structures"
slug: structures
order: 18
description: "defstruct in zisp: its options and slot options, typed list and vector structures, printing and reading #S, equalp, structures in CLOS, and load forms for compile-file."
toc: true
---
`defstruct` is a macro in `src/lisp/prelude.lisp`. A structure without
`:type` becomes a heap object of a `structure-class` whose name is the
structure's name, with a constructor, a predicate, a copier and one
accessor per slot. Each accessor of a slot that is not `:read-only` has
a `setf` expander.

## Defining a structure

```lisp
(defstruct bin label (qty 0 :type integer) (zone :a :read-only t))
; => BIN

(make-bin :label "A-12" :qty 40)
; => #S(BIN :LABEL "A-12" :QTY 40 :ZONE :A)

(let ((b (make-bin :label "A-12")))
  (list (bin-label b) (bin-qty b) (bin-zone b) (bin-p b) (bin-p 5)))
; => ("A-12" 0 :A T NIL)

(let ((b (make-bin)))
  (setf (bin-qty b) 5)
  (bin-qty b))
; => 5
```

The type of an instance is its structure name, and the class is a
`structure-class`:

```lisp
(type-of (make-bin))                     ; => BIN
(typep (make-bin) 'structure-object)     ; => T
(class-of (make-bin))                    ; => #<STRUCTURE-CLASS BIN>
(subtypep 'bin 'structure-object)        ; => T, T
```

An unknown keyword to the constructor signals a `program-error`. An
accessor given something other than its structure signals a
`type-error`:

```lisp
(make-bin :bogus 1)   ; program-error
(bin-label 5)
; type-error: 5 is not of type STRUCTURE-OBJECT.
```

### Slot options

The constructor checks each value against its slot's `:type`, and so
does `setf` on the accessor. A mismatch signals a `type-error`. A
`:read-only` slot has no `setf` function, so `setf` on its accessor
signals `undefined-function`:

```lisp
(make-bin :qty "many")
; type-error: "many" is not of type INTEGER.

(let ((b (make-bin :label "A-12")))
  (setf (bin-zone b) :b))
; undefined-function: The function (SETF BIN-ZONE) is undefined.
```

### Documentation

A string before the slots is the structure's documentation, under both
the `structure` and the `type` documentation types:

```lisp
(defstruct crate "A shipping crate." weight)
(documentation 'crate 'structure)   ; => "A shipping crate."
(documentation 'crate 'type)        ; => "A shipping crate."
```

## defstruct options

An option zisp does not know is an error at macroexpansion time:

```lisp
(defstruct (crate (:unknown-option 1)) id)
; simple-error: defstruct option :UNKNOWN-OPTION is not supported
```

### :conc-name

`:conc-name` sets the accessor prefix. `(:conc-name nil)` gives
accessors named after the slots:

```lisp
(defstruct (reading (:conc-name r-)) sensor value)
(r-value (make-reading :sensor "t1" :value 21.5))   ; => 21.5

(defstruct (cnt (:conc-name nil)) widgets)
(widgets (make-cnt :widgets 4))                     ; => 4
```

### :constructor and BOA lambda lists

A `:constructor` with a lambda list makes a "by order of arguments"
constructor. `&optional`, `&rest`, `&key` and `&aux` are accepted. A
slot not named in the lambda list gets its initform.

```lisp
(defstruct (point (:constructor make-point (x y &optional (z 0)))) x y z)
(make-point 1 2)     ; => #S(POINT :X 1 :Y 2 :Z 0)
(make-point 1 2 3)   ; => #S(POINT :X 1 :Y 2 :Z 3)

(defstruct (span (:constructor make-span (start end &aux (len (- end start)))))
  start end len)
(make-span 10 25)    ; => #S(SPAN :START 10 :END 25 :LEN 15)

(defstruct (row (:constructor row (id &rest cells))) id cells)
(row 7 "a" "b")      ; => #S(ROW :ID 7 :CELLS ("a" "b"))

(defstruct (boa2 (:constructor boa2 (a &optional b &key c))) a b c)
(boa2 1 2 :c 3)      ; => #S(BOA2 :A 1 :B 2 :C 3)

(defstruct (k (:constructor k-make (&key ((:alias a) 9)))) a)
(k-make :alias 3)    ; => #S(K :A 3)
```

Several `:constructor` options define several constructors. A keyword
constructor and a BOA constructor can sit side by side:

```lisp
(defstruct (multi (:constructor make-multi) (:constructor multi-of (a))) a (b 2))
(list (make-multi :a 1) (multi-of 5))
; => (#S(MULTI :A 1 :B 2) #S(MULTI :A 5 :B 2))
```

### :copier and :predicate

`(:constructor nil)`, `(:copier nil)` and `(:predicate nil)` suppress
the default function. A symbol names it instead.

```lisp
(defstruct (pair (:constructor nil) (:constructor pair (a b))
                 (:copier nil) (:predicate is-pair))
  a b)
(pair 1 2)                   ; => #S(PAIR :A 1 :B 2)
(is-pair (pair 1 2))         ; => T
(fboundp 'copy-pair)         ; => NIL
(fboundp 'make-pair)         ; => NIL
```

The copier makes a shallow copy. `copy-structure` does the same for any
structure:

```lisp
(let* ((b (make-bin :label "A-12"))
       (c (copy-bin b)))
  (list (eq b c) (equalp b c)))
; => (NIL T)
(copy-structure (make-bin :label "z"))
; => #S(BIN :LABEL "z" :QTY 0 :ZONE :A)
```

### :include

`:include` makes the new structure a subtype of the included one. The
included slots come first, its accessors work on the new type, and a
slot description in the option overrides the included initform:

```lisp
(defstruct (shipment (:include bin)) carrier)
(make-shipment :label "C-1" :carrier "ups")
; => #S(SHIPMENT :LABEL "C-1" :QTY 0 :ZONE :A :CARRIER "ups")

(let ((s (make-shipment :label "C-1")))
  (list (bin-label s) (shipment-label s) (bin-p s) (typep s 'bin)))
; => ("C-1" "C-1" T T)

(defstruct (rush (:include bin (qty 1))) deadline)
(rush-qty (make-rush))   ; => 1
```

Including a name that is not a structure is an error:

```lisp
(defstruct (crate (:include no-such-struct)) id)
; simple-error: NO-SUCH-STRUCT is not a structure type that can be included.
```

### :type, :named and :initial-offset

With `:type list` or `:type vector` the structure is a plain list or
vector. No class is defined, and without `:named` there is no
predicate. `:named` puts the structure name in the first element. Slot
types are not checked, and a `:read-only` slot has no `setf` expander.

```lisp
(defstruct (vpoint (:type vector)) x y)
(make-vpoint :x 1 :y 2)      ; => #(1 2)

(defstruct (lpoint (:type list) :named) x y)
(make-lpoint :x 1 :y 2)      ; => (LPOINT 1 2)
(lpoint-p (list 'lpoint 1 2))   ; => T

(defstruct (v2 (:type vector) :named) x)
(v2-p (vector 'v2 1))        ; => T
(v2-p (vector 'other 1))     ; => NIL
(copy-v2 (make-v2 :x 1))     ; => #(V2 1)
```

`:initial-offset` leaves that many unused elements at the front, before
the name when there is one:

```lisp
(defstruct (opoint (:type list) (:initial-offset 2)) x y)
(make-opoint :x 1 :y 2)      ; => (NIL NIL 1 2)

(defstruct (npoint (:type vector) :named (:initial-offset 1)) x)
(make-npoint :x 9)           ; => #(NIL NPOINT 9)
```

Asking for a predicate on an unnamed typed structure is an error:

```lisp
(defstruct (plain (:type list) (:predicate plain?)) x)
; simple-error: defstruct PLAIN asks for a predicate without being :named
```

## Printing and reading #S

A structure prints as `#S(name :slot value ...)`, and the reader reads
that syntax back through the structure's keyword constructor. Slot
names in `#S` may be any string designator. Slots left out get their
initforms.

```lisp
(prin1-to-string (make-bin :label "A-12"))
; => "#S(BIN :LABEL \"A-12\" :QTY 0 :ZONE :A)"

(read-from-string "#S(BIN :LABEL \"B-7\" :QTY 3)")
; => #S(BIN :LABEL "B-7" :QTY 3 :ZONE :A), 27
(bin-qty (read-from-string "#S(BIN :LABEL \"B-7\" :QTY 3)"))   ; => 3
(read-from-string "#s(bin \"LABEL\" \"A\")")
; => #S(BIN :LABEL "A" :QTY 0 :ZONE :A), 19
```

A name with no keyword constructor is a `reader-error`:

```lisp
(read-from-string "#S(NO-SUCH-STRUCT :A 1)")   ; reader-error
```

### :print-function and :print-object

`:print-object` takes a function of the object and the stream.
`:print-function` takes a function of the object, the stream and the
depth. zisp passes a depth of 0.

```lisp
(defstruct (sku (:print-object (lambda (o s) (format s "#<SKU ~A>" (sku-code o)))))
  code)
(format nil "~A" (make-sku :code "B-100"))   ; => "#<SKU B-100>"

(defstruct (pf (:print-function print-pf)) n)
(defun print-pf (o s d) (format s "#<PF ~A depth ~A>" (pf-n o) d))
(prin1-to-string (make-pf :n 1))   ; => "#<PF 1 depth 0>"
(list (make-pf :n 2))              ; => (#<PF 2 depth 0>)
```

A `print-object` method defined later with `defmethod` also applies,
and an included structure inherits it:

```lisp
(defmethod print-object ((b bin) stream)
  (print-unreadable-object (b stream :type t)
    (format stream "~A" (bin-label b))))
(prin1-to-string (make-bin :label "A-12"))       ; => "#<BIN A-12>"
(prin1-to-string (make-shipment :label "C-1"))   ; => "#<SHIPMENT C-1>"
```

### *print-circle* and structures

`*print-circle*` labels a structure that appears twice as an element of
a list, but does not follow references held in a structure's slots. A
structure shared through a slot is printed twice without a label, and a
structure that refers to itself prints nested copies until the printer's
depth limit cuts it off with `#<deep>`, instead of printing `#1#`:

```lisp
(defstruct node value next)
(let ((a (make-node :value 1)))
  (let ((*print-circle* t)) (prin1-to-string (list a a))))
; => "(#1=#S(NODE :VALUE 1 :NEXT NIL) #1#)"

(let* ((shared (make-node :value 2))
       (n (make-node :value 1 :next shared)))
  (let ((*print-circle* t)) (prin1-to-string (list n shared))))
; => "(#S(NODE :VALUE 1 :NEXT #S(NODE :VALUE 2 :NEXT NIL)) #1=#S(NODE :VALUE 2 :NEXT NIL))"
```

Lists and vectors with cycles print with labels as expected:

```lisp
(let ((v (vector 1 nil)))
  (setf (aref v 1) v)
  (let ((*print-circle* t)) (prin1-to-string v)))
; => "#1=#(1 #1#)"
```

## equalp on structures

`equal` compares structures by identity. `equalp` compares two
structures of the same type slot by slot with `equalp`, so string case
is ignored. Structures of different types are not `equalp`, even when
one includes the other:

```lisp
(let* ((b (make-bin :label "A-12"))
       (c (copy-bin b)))
  (list (eq b c) (equalp b c) (equal b c)))
; => (NIL T NIL)
(equalp (make-bin :label "a-12") (make-bin :label "A-12"))   ; => T
(equalp (make-bin :label "x") (make-shipment :label "x"))     ; => NIL
```

That makes structures usable as `equalp` hash table keys, shown in
[Hash tables](/docs/hash-tables).

## Structures and CLOS

A structure name is a class name, so `defmethod` specializes on it and
`call-next-method` reaches the method for an included structure.
`slot-value` reads and writes structure slots by name. [CLOS](/docs/clos)
covers the object system.

```lisp
(defgeneric weight (x))
(defmethod weight ((b bin)) (* 2 (bin-qty b)))
(defmethod weight ((s shipment)) (+ 10 (call-next-method)))
(list (weight (make-bin :qty 3)) (weight (make-shipment :qty 3)))
; => (6 16)

(slot-value (make-bin :label "A-1") 'label)   ; => "A-1"
(let ((b (make-bin)))
  (setf (slot-value b 'qty) 7)
  (bin-qty b))
; => 7

(mapcar #'class-name (mop:class-precedence-list (find-class 'shipment)))
; => (SHIPMENT BIN STRUCTURE-OBJECT T)
(subtypep 'shipment 'bin)   ; => T, T
```

## Literal structures in compiled files

A structure that appears as a literal in a file given to `compile-file`
needs a `make-load-form` method. The default method for a structure
signals an error, and `make-load-form-saving-slots` returns the two
forms that rebuild one slot by slot:

```lisp
(make-load-form (make-node :value 1))
; simple-error: #S(NODE :VALUE 1 :NEXT NIL) has no load form.

(nth-value 0 (make-load-form-saving-slots (make-bin :label "A-12" :qty 4)))
; => (ALLOCATE-INSTANCE (FIND-CLASS (QUOTE BIN)))
```

The second value is a `progn` of one `(setf (slot-value ...))` form per
slot.

`depot.lisp` defines a structure with a load form and returns a literal
instance:

```lisp
(eval-when (:compile-toplevel :load-toplevel :execute)
  (defstruct depot city (bays 0))
  (defmethod make-load-form ((d depot) &optional environment)
    (make-load-form-saving-slots d :environment environment)))

(defun home-depot () '#.(make-depot :city "Tulsa" :bays 12))
```

Compiling and loading it:

```lisp
(file-namestring (compile-file "depot.lisp"))   ; => "depot.zfasl"
(load "depot.zfasl")            ; => T
(home-depot)                    ; => #S(DEPOT :CITY "Tulsa" :BAYS 12)
(eq (home-depot) (home-depot))  ; => T
(depot-bays (home-depot))       ; => 12
```

The fasl holds readable forms, described in
[FASL format](/docs/fasl-format). The literal becomes a creation form
and an initialization form that store the object in a table, and the
function refers to it through a `#.` lookup:

```listing
(COMMON-LISP::%FASL-SET 0 (COMMON-LISP:ALLOCATE-INSTANCE (COMMON-LISP:FIND-CLASS (COMMON-LISP:QUOTE COMMON-LISP-USER::DEPOT))))
(COMMON-LISP:PROGN (COMMON-LISP:SETF (COMMON-LISP:SLOT-VALUE #1=#.(COMMON-LISP::%FASL-OBJECT 0) (COMMON-LISP:QUOTE COMMON-LISP-USER::CITY)) (COMMON-LISP:QUOTE "Tulsa")) (COMMON-LISP:SETF (COMMON-LISP:SLOT-VALUE #1# (COMMON-LISP:QUOTE COMMON-LISP-USER::BAYS)) (COMMON-LISP:QUOTE 12)))
(COMMON-LISP:DEFUN COMMON-LISP-USER::HOME-DEPOT COMMON-LISP:NIL (COMMON-LISP:QUOTE #.(COMMON-LISP::%FASL-OBJECT 0)))
```

Without the method, `compile-file` stops on the literal:

```lisp
(eval-when (:compile-toplevel :load-toplevel :execute)
  (defstruct crate id))
(defun crate-one () '#.(make-crate :id 1))
```

```lisp
(compile-file "crate.lisp")
; simple-error: #S(CRATE :ID 1) has no load form.
```
