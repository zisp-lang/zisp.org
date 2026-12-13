---
title: "CLOS"
slug: clos
order: 23
description: "The object system: instances, metaobjects, class precedence, slots, redefinition, generic functions, and method combinations."
toc: true
---
The object system is written in Lisp, in `src/lisp/clos.lisp`, over a
few objects and natives the runtime provides in
`src/builtins/instances.zig`. It is loaded at boot after the sequence
functions and before the condition system, which is built on it.

## Instances

A standard instance is a heap structure whose name field holds its class
where a `defstruct` instance holds a symbol. It has two fields: a simple
vector of slot values and the wrapper its class had when that vector was
laid out. An unbound slot holds `*%slot-unbound*`.

A funcallable instance, which is what a generic function is, is a
function object of its own kind carrying the same class, slot vector and
wrapper, along with the function a call to it runs.

`class-of` is native. For an instance it is the class the instance
holds. For anything else it is the class kept on a symbol's property list
under `%class`: the structure's name for a structure, and otherwise the
name of the most specific built-in class the object belongs to, such as
`fixnum`, `null` or `string`.

```lisp
(defclass point () ((x :initarg :x) (y :initarg :y)))
(class-of (make-instance 'point :x 1 :y 2))   ; => #<STANDARD-CLASS POINT>
(class-of 42)                                 ; => #<BUILT-IN-CLASS FIXNUM>
(class-of nil)                                ; => #<BUILT-IN-CLASS NULL>
(class-of "bin-14")                           ; => #<BUILT-IN-CLASS STRING>
(typep #'print-object 'generic-function)      ; => T
```

## Metaobjects

Classes, generic functions, methods, slot definitions, method
combinations and eql specializers are instances too. Each kind keeps its
slots at fixed positions in the slot vector, listed in `*%class-layout*`,
`*%gf-layout*`, `*%method-layout*`, `*%slotd-layout*`,
`*%combination-layout*` and `*%eql-layout*`, and the code reaches them
with `%class-ref` and the macros beside it rather than through
`slot-value`. A class lists its first superclass's slots ahead of its own,
so a subclass of a metaobject class keeps those positions. The natives
read a few of them by number, and a check at boot fails if the layouts
move.

The classes the protocol is made of are built by hand at boot: a shell
for each, then superclasses, direct slots, and finalization, with the
wrappers filled in last. Until `*%clos-booted*` is set, the code calls the
standard behavior directly instead of going through generic functions.

The metaobject protocol's names are exported from the package `ZISP-MOP`,
whose nickname is `MOP`. `COMMON-LISP` exports only the names the
standard gives it.

```lisp
(package-nicknames "ZISP-MOP")                ; => ("MOP")
(mapcar #'class-name
        (mop:class-precedence-list (find-class 'point)))
;; => (POINT STANDARD-OBJECT T)
```

## Class precedence lists

A class precedence list is the topological sort CLHS 4.3.5 specifies:
each class precedes its superclasses, the superclasses keep the order the
definition lists them in, and where several classes could come next the
one with a direct subclass furthest right in the list so far is taken. A
hierarchy with no such order is an error when the class is defined. The
sort is native, `%topological-cpl`.

```lisp
(defclass a () ())
(defclass b () ())
(defclass c (a b) ())
(defclass d (b a) ())
(mapcar #'class-name (mop:class-precedence-list (find-class 'c)))
;; => (C A B STANDARD-OBJECT T)

(handler-case (defclass e (c d) ())
  (error (condition) (princ-to-string condition)))
;; => "The superclasses of E have no consistent precedence order: (E C A STANDARD-OBJECT T B D)."
```

## Slots

`slot-value`, `(setf slot-value)` and `slot-boundp` try a native fast
path first. It applies to an instance whose metaclass is
`standard-class`, `funcallable-standard-class` or `condition-class` and
whose layout is current, and for a write, to a slot with no `:type`.
Everything else goes through the Lisp below it: an instance whose class
was redefined is brought up to date first, a missing slot calls
`slot-missing`, an unbound one `slot-unbound`, a typed slot has its new
value checked, and an instance of another metaclass goes through
`slot-value-using-class`.

```lisp
(defparameter *partial* (make-instance 'point :x 1))
(slot-boundp *partial* 'y)                    ; => NIL
(handler-case (slot-value *partial* 'y)
  (unbound-slot (c) (list (type-of c) (cell-error-name c))))
;; => (UNBOUND-SLOT Y)
```

A shared slot, one with `:allocation :class`, keeps its value in a cell
owned by the class that defines it, and a subclass that inherits the slot
shares the cell.

```lisp
(defclass counter ()
  ((total :allocation :class :initform 0 :accessor total)))
(defclass sub-counter (counter) ())

(let ((one (make-instance 'counter))
      (two (make-instance 'sub-counter)))
  (setf (total one) 5)
  (total two))                                ; => 5
```

## Redefinition

Redefining a class finalizes it again, and the classes below it. Where
the list of local slots changed, the class gets a new wrapper, which makes
every existing instance obsolete without touching it. The next slot
access on one moves it to the new layout and calls
`update-instance-for-redefined-class` with the slots added, the slots
discarded, and the values the discarded ones had. `make-instances-obsolete`
gives a class a new wrapper with the same slots.

Here a class that stored Celsius is redefined to store Fahrenheit, and
an `:after` method converts the old value the first time the instance
is touched:

```lisp
(defclass reading () ((celsius :initarg :celsius)))
(defparameter *noon* (make-instance 'reading :celsius 21))

(defmethod update-instance-for-redefined-class :after
    ((r reading) added discarded plist &rest initargs)
  (declare (ignore initargs))
  (format t "added ~s, discarded ~s, values ~s~%" added discarded plist)
  (setf (slot-value r 'fahrenheit) (+ 32 (* 9/5 (getf plist 'celsius)))))

(defclass reading () ((fahrenheit :accessor fahrenheit)))
(fahrenheit *noon*)                           ; => 349/5
;; prints: added (FAHRENHEIT), discarded (CELSIUS), values (CELSIUS 21)
```

`change-class` gives an instance a new class and storage in place, so it
keeps its identity.

```lisp
(defclass sensor () ((id :initarg :id :reader sensor-id)))
(defclass thermometer (sensor) ((unit :initform :celsius :reader unit)))

(defparameter *probe* (make-instance 'sensor :id "t-07"))
(defparameter *same* *probe*)
(change-class *probe* 'thermometer)
(list (eq *probe* *same*) (sensor-id *probe*) (unit *probe*))
;; => (T "t-07" :CELSIUS)
```

## Generic functions

Calling a generic function runs `%gf-dispatch`, which is native. It
looks up the effective method in the generic function's cache: a tree of
`eq` hash tables, one level for each argument position some method
specializes, keyed by the argument's class or by the eql specializer it
matches. A miss calls `%gf-dispatch-miss` in Lisp, which checks the
argument count, works out the applicable methods and the effective
method, and stores it.

A cache is dropped when a method is added or removed and when a class
already in use gets a different precedence list, which `*%dispatch-epoch*`
counts. A class defined for the first time has no entries to drop.

A method function takes the list of arguments and the list of next
methods. Its body binds the method's lambda list with
`destructuring-bind`, and reaches `call-next-method` and `next-method-p`
through global macros of those names, which read the method function's
own variables. A body that takes either as a function object, with
`#'call-next-method`, gets them as local functions instead.
`call-next-method` with arguments checks that they have the same
applicable methods as the original ones.

```lisp
(defgeneric describe-sensor (sensor))
(defmethod describe-sensor ((s sensor)) (list :sensor (sensor-id s)))
(defmethod describe-sensor ((s thermometer))
  (list* :thermometer (unit s) (call-next-method)))
(defmethod describe-sensor ((s (eql :none))) :no-sensor)

(describe-sensor *probe*)   ; => (:THERMOMETER :CELSIUS :SENSOR "t-07")
(describe-sensor :none)     ; => :NO-SENSOR
```

## Method combinations

The standard method combination on a `standard-generic-function` builds
its effective method as a closure directly. Every other combination, and
any generic function of another class, builds an effective method form
through `compute-effective-method`, which is turned into a function with
`call-method` and `make-method` as local macros.

```lisp
(defmethod describe-sensor :before ((s thermometer))
  (format t "reading ~a~%" (sensor-id s)))
(describe-sensor *probe*)   ; => (:THERMOMETER :CELSIUS :SENSOR "t-07")
;; prints: reading t-07
```

The operator combinations `+`, `and`, `or`, `list`, `append`, `nconc`,
`min`, `max` and `progn` are defined with the short form of
`define-method-combination`. The long form sorts the applicable methods
into its method groups, most specific first, each going to the first
group whose qualifier patterns or predicate accept it. Its `:arguments`
variables are lined up with the generic function's own parameters
position by position.

```lisp
(defgeneric total-weight (item) (:method-combination +))
(defclass crate () ())
(defclass pallet-crate (crate) ())
(defmethod total-weight + ((c crate)) 12)
(defmethod total-weight + ((c pallet-crate)) 25)
(total-weight (make-instance 'pallet-crate))   ; => 37
```

A long-form combination with a group of `:guard` methods that must all
return true before the primary method runs:

```lisp
(define-method-combination checks ()
  ((guards (:guard)) (primary () :required t))
  `(if (and ,@(mapcar (lambda (m) `(call-method ,m)) guards))
       (call-method ,(first primary) ,(rest primary))
       :refused))

(defgeneric ship (weight) (:method-combination checks))
(defmethod ship :guard ((w integer)) (< w 100))
(defmethod ship ((w integer)) (list :shipped w))
(list (ship 40) (ship 400))                    ; => ((:SHIPPED 40) :REFUSED)
```

## Initialization

`make-instance` defaults the initargs, checks them against the slots'
initargs and the keywords the applicable methods of `make-instance`,
`allocate-instance`, `initialize-instance` and `shared-initialize`
accept, and then allocates and initializes. Where only the standard
methods of those apply to the class, which is worked out once for each
set of methods those generic functions have, it does the same work
without calling them.

```lisp
(defclass shelf () ((bin :initarg :bin)))
(handler-case (make-instance 'shelf :bin 4 :aisle 9)
  (error (c) (princ-to-string c)))
;; => ":AISLE is not a valid initialization argument for SHELF."

(defmethod initialize-instance :after ((s shelf) &key aisle)
  (setf (slot-value s 'bin) (list aisle (slot-value s 'bin))))
(slot-value (make-instance 'shelf :bin 4 :aisle 9) 'bin)   ; => (9 4)
```

## Printing

The printer has a hook for objects it does not print itself. Every
instance goes to `print-object`, called with a fresh string stream and
with `*print-escape*` and `*print-readably*` bound to what the printer
was asked for, so a method runs for an instance anywhere the printer
meets one: at the top level, inside a list or a vector, inside another
instance's method, or under `format`. A structure goes to `print-object`
once some `print-object` method is defined for a structure type. The
method on `t` hands the object back to the printer. An error inside a
method reaches the caller of the printing function as the error it was.

```lisp
(defmethod print-object ((s shelf) stream)
  (print-unreadable-object (s stream :type t)
    (format stream "bin ~a" (slot-value s 'bin))))

(list (make-instance 'shelf :bin 1 :aisle 2))   ; => (#<SHELF bin (2 1)>)
(format nil "~a" (make-instance 'shelf :bin 1 :aisle 2))
;; => "#<SHELF bin (2 1)>"
```

## Structures

`defstruct` defines a `structure-class` for the structure type, below the
type named by `:include` or below `structure-object`, with a slot for
each slot of the structure at the position the structure keeps it.
`class-of`, `typep`, `subtypep` and `slot-value` work on structures
through that class.

```lisp
(defstruct part name count)
(defstruct (bolt (:include part)) thread)

(mapcar #'class-name (mop:class-precedence-list (class-of (make-bolt))))
;; => (BOLT PART STRUCTURE-OBJECT T)
(slot-value (make-bolt :name "M6" :count 120) 'count)   ; => 120

(defmethod print-object ((p part) stream)
  (format stream "<part ~a x~a>" (part-name p) (part-count p)))
(make-bolt :name "M6" :count 120)                         ; => <part M6 x120>
```

## Compiled files

A fasl holds its forms as source. An object of a class that defines
`make-load-form` is written as a `#.` reference into a table the fasl
fills as it loads: its creation form is written ahead of the first form
that refers to it, once the objects that form refers to have been, and
its initialization form follows as early as what it refers to allows.

With `labels.lisp` loaded:

```lisp
(defclass bin-label ()
  ((aisle :initarg :aisle :reader aisle) (shelf :initarg :shelf :reader shelf)))
(defmethod make-load-form ((label bin-label) &optional environment)
  (make-load-form-saving-slots label :environment environment))
```

compiling `receiving.lisp`, which holds a literal instance,

```lisp
(defun receiving-bin () '#.(make-instance 'bin-label :aisle 4 :shelf 2))
```

writes this `receiving.zfasl`:

```
;; zisp fasl (readable load-time forms)
(COMMON-LISP::%FASL-BEGIN)
(COMMON-LISP::%FASL-SET 0 (COMMON-LISP:ALLOCATE-INSTANCE (COMMON-LISP:FIND-CLASS (COMMON-LISP:QUOTE COMMON-LISP-USER::BIN-LABEL))))
(COMMON-LISP:PROGN (COMMON-LISP:SETF (COMMON-LISP:SLOT-VALUE #1=#.(COMMON-LISP::%FASL-OBJECT 0) (COMMON-LISP:QUOTE COMMON-LISP-USER::AISLE)) (COMMON-LISP:QUOTE 4)) (COMMON-LISP:SETF (COMMON-LISP:SLOT-VALUE #1# (COMMON-LISP:QUOTE COMMON-LISP-USER::SHELF)) (COMMON-LISP:QUOTE 2)))
(COMMON-LISP:DEFUN COMMON-LISP-USER::RECEIVING-BIN COMMON-LISP:NIL (COMMON-LISP:QUOTE #.(COMMON-LISP::%FASL-OBJECT 0)))
```

```lisp
(load "receiving.zfasl")
(let ((label (receiving-bin))) (list (aisle label) (shelf label)))   ; => (4 2)
```
